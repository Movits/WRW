import { MutationObserver, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liberarTodas, ocupar } from "@/lib/sessao-ocupada";
import { ehPaginaDaSala } from "@shared/rotas";

/**
 * A guarda da página da sala (V2): recarrega na troca de tela que muda os
 * cabeçalhos, nunca com a sessão ocupada, e nunca depois, com a pessoa já
 * trabalhando na tela seguinte.
 */

const duble = vi.hoisted(() => ({ carregadaComoSala: false, recarregar: vi.fn() }));
vi.mock("@/lib/pagina-da-sala", async original => ({
  ...(await original<typeof import("@/lib/pagina-da-sala")>()),
  get CARREGADA_COMO_SALA() { return duble.carregadaComoSala; },
  recarregarPagina: () => duble.recarregar(),
}));
vi.mock("@/lib/partes-no-aparelho", () => ({ apagarTodasAsPartes: async () => undefined }));

const { GuardaDaPaginaDaSala, LIVRE_ANTES_DE_RECARREGAR_MS } = await import("./GuardaDaPaginaDaSala");
let consultas = new QueryClient();

const SALA = "/sala/8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const ir = (caminho: string) => act(() => { window.history.pushState(null, "", caminho); });

function abrir(caminho: string, carregadaComoSala: boolean) {
  duble.carregadaComoSala = carregadaComoSala;
  window.history.replaceState(null, "", caminho);
  return render(
    <QueryClientProvider client={consultas}>
      <GuardaDaPaginaDaSala carregando={<p>carregando</p>}><p>tela</p></GuardaDaPaginaDaSala>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  duble.recarregar.mockReset();
  consultas = new QueryClient();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { liberarTodas(); });
  window.history.replaceState(null, "", "/");
});

describe("a guarda da página da sala", () => {
  it("entrar na sala por dentro do app recarrega uma vez e não mostra a tela com os cabeçalhos errados", () => {
    abrir("/meetings", false);
    expect(screen.getByText("tela")).toBeInTheDocument();
    ir(SALA);
    expect(screen.queryByText("tela")).not.toBeInTheDocument();
    expect(screen.getByText("carregando")).toBeInTheDocument();
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("aberta direto no endereço da sala (o que a recarga faz), mostra a tela e não recarrega: não há laço", () => {
    abrir(SALA, true);
    expect(screen.getByText("tela")).toBeInTheDocument();
    expect(duble.recarregar).not.toHaveBeenCalled();
  });

  it.each(["/%73ala/x", "/s%61la/x/", "/sala/%E0%A4%A", "/%2573ala/x", "/sala%2Fx", "/%73ala/%E0%A4%A"])(
    "o endereço codificado não vira laço: depois da carga em %s, nada recarrega", caminho => {
      window.history.replaceState(null, "", caminho);
      // O que lib/pagina-da-sala.ts calcula ao carregar a página.
      abrir(caminho, ehPaginaDaSala(window.location.pathname));
      expect(screen.getByText("tela")).toBeInTheDocument();
      expect(duble.recarregar).not.toHaveBeenCalled();
    });

  it("entrar na sala espera a mutação em andamento (o envio de uma foto) e só então recarrega", async () => {
    abrir("/meetings", false);
    let responder: () => void = () => undefined;
    const envio = new MutationObserver(consultas, { mutationFn: () => new Promise<void>(pronto => { responder = pronto; }) });
    const enviando = envio.mutate();
    ir(SALA);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByText("carregando")).toBeInTheDocument();
    expect(duble.recarregar).not.toHaveBeenCalled();
    await act(async () => { responder(); await enviando; await vi.advanceTimersByTimeAsync(10); });
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("a sala que esperava o envio também espera a mutação que veio depois dele", async () => {
    abrir("/meetings", false);
    let liberar: () => void = () => undefined;
    act(() => { liberar = ocupar("enviando"); });
    ir(SALA);
    let responder: () => void = () => undefined;
    const fim = new MutationObserver(consultas, { mutationFn: () => new Promise<void>(pronto => { responder = pronto; }) });
    const fechando = fim.mutate();
    await act(async () => { liberar(); await vi.advanceTimersByTimeAsync(LIVRE_ANTES_DE_RECARREGAR_MS * 3); });
    expect(duble.recarregar).not.toHaveBeenCalled();
    await act(async () => { responder(); await fechando; await vi.advanceTimersByTimeAsync(LIVRE_ANTES_DE_RECARREGAR_MS + 10); });
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("sair da sala pelo menu recarrega; outra sala, não", () => {
    abrir(SALA, true);
    ir("/sala/outra");
    expect(duble.recarregar).not.toHaveBeenCalled();
    ir("/dashboard");
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("com um envio em curso, a sala espera (a página dela explica) e recarrega sozinha quando ele acaba", () => {
    abrir("/meetings", false);
    let liberar: () => void = () => undefined;
    act(() => { liberar = ocupar("enviando"); });
    ir(SALA);
    expect(screen.getByText("tela")).toBeInTheDocument();
    expect(duble.recarregar).not.toHaveBeenCalled();
    act(() => { liberar(); });
    expect(duble.recarregar).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(LIVRE_ANTES_DE_RECARREGAR_MS); });
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("sair do gravador para a sala: o intervalo entre gravar e enviar não recarrega, e o fim do áudio não se perde", () => {
    abrir("/gravar", false);
    let pararDeGravar: () => void = () => undefined;
    act(() => { pararDeGravar = ocupar("gravando"); });
    ir(SALA);
    act(() => { pararDeGravar(); });
    act(() => { vi.advanceTimersByTime(LIVRE_ANTES_DE_RECARREGAR_MS - 1); });
    // O MediaRecorder entrega a última parte, e o envio dela começa.
    let enviada: () => void = () => undefined;
    act(() => { enviada = ocupar("enviando"); });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(duble.recarregar).not.toHaveBeenCalled();
    act(() => { enviada(); });
    act(() => { vi.advanceTimersByTime(LIVRE_ANTES_DE_RECARREGAR_MS); });
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("o Sair da conta dentro da sala não recarrega antes de o logout limpar o aparelho; a troca de tela seguinte recarrega", async () => {
    abrir(SALA, true);
    let responder: () => void = () => undefined;
    const limpou = vi.fn();
    const logout = new MutationObserver(consultas, { mutationFn: () => new Promise<void>(pronto => { responder = pronto; }) });
    // Como o menu (AppHeader): chama o logout sem esperar e navega.
    const saindo = logout.mutate().finally(limpou);
    ir("/");
    expect(duble.recarregar).not.toHaveBeenCalled();
    expect(screen.getByText("tela")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); responder(); await saindo; });
    expect(limpou).toHaveBeenCalledTimes(1);
    expect(duble.recarregar).not.toHaveBeenCalled();
    ir("/login");
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("quem saiu da sala com um envio em curso não é recarregado depois, no meio do que estiver fazendo", () => {
    abrir(SALA, true);
    let liberar: () => void = () => undefined;
    act(() => { liberar = ocupar("enviando"); });
    ir("/meetings");
    act(() => { liberar(); });
    expect(screen.getByText("tela")).toBeInTheDocument();
    expect(duble.recarregar).not.toHaveBeenCalled();
    // Na troca de tela seguinte, já com a sessão livre, recarrega.
    ir("/agenda");
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("no resto do site, navegar não recarrega nada", () => {
    abrir("/meetings", false);
    for (const caminho of ["/agenda", "/meetings/abc", "/profile", "/"]) ir(caminho);
    expect(duble.recarregar).not.toHaveBeenCalled();
    expect(screen.getByText("tela")).toBeInTheDocument();
  });
});
