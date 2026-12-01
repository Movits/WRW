import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECUSAS_DA_SALA } from "@shared/sala-de-video";

/**
 * O cartão da sala na página da reunião e o painel da dona (V3), com o servidor
 * dublado: quem vê o quê, o abrir, o link que só aparece uma vez, tirar alguém e
 * encerrar, sempre com confirmação.
 */

type Opcoes = { onSuccess?: (dados: never) => unknown; onError?: (erro: unknown) => void; onSettled?: () => unknown };
const duble = vi.hoisted(() => ({
  consulta: {} as Record<string, unknown>,
  opcoesDaConsulta: [] as { refetchInterval?: unknown }[],
  invalidar: vi.fn(async () => undefined),
  mutacoes: {} as Record<string, { mutate: ReturnType<typeof vi.fn>; opcoes: Opcoes; isPending: boolean }>,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: duble.toast }));
vi.mock("@/lib/trpc", () => {
  const mutacao = (nome: string) => ({
    useMutation: (opcoes: Opcoes) => {
      duble.mutacoes[nome] ??= { mutate: vi.fn(), opcoes, isPending: false };
      duble.mutacoes[nome].opcoes = opcoes;
      return duble.mutacoes[nome];
    },
  });
  return {
    trpc: {
      useUtils: () => ({ salaDeVideo: { estado: { invalidate: duble.invalidar } } }),
      salaDeVideo: {
        estado: { useQuery: (_entrada: unknown, opcoes: { refetchInterval?: unknown }) => { duble.opcoesDaConsulta.push(opcoes); return duble.consulta; } },
        abrir: mutacao("abrir"), encerrar: mutacao("encerrar"), tirar: mutacao("tirar"),
        linkDeVisitante: mutacao("linkDeVisitante"), desligarLinkDeVisitante: mutacao("desligarLinkDeVisitante"),
      },
    },
  };
});
const { SalaNaReuniao } = await import("./SalaNaReuniao");

const REUNIAO = "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const SALA = "0d1e2f3a-4b5c-4d6e-8f70-112233445566";
const pessoa = (id: string, parte: Record<string, unknown> = {}) => ({
  id, papel: "guest", nome: `Pessoa ${id}`, naSala: false, tirada: false, entrouEm: null, saiuEm: null, ...parte,
});
const aberta = (parte: Record<string, unknown> = {}) => ({ id: SALA, expiraEm: Date.now() + 3_600_000, linkLigado: false, pessoas: [], ...parte });
const daDona = (sala: unknown, parte: Record<string, unknown> = {}) => ({ disponivel: true, papel: "dona", podeAbrir: true, entradaLiberada: true, sala, ...parte });

function responder(consulta: Record<string, unknown>) {
  duble.consulta = { data: undefined, error: null, isError: false, refetch: vi.fn(), ...consulta };
}
const abrir = () => render(<SalaNaReuniao meetingId={REUNIAO}/>);
const mutacao = (nome: string) => duble.mutacoes[nome];

beforeEach(() => {
  Object.assign(duble, { mutacoes: {}, opcoesDaConsulta: [] });
  vi.clearAllMocks();
});

describe("quem vê o cartão", () => {
  it("sem as variáveis do Daily, ou para quem não é da reunião, não há cartão, e a consulta não se repete", () => {
    responder({ data: { disponivel: false } });
    const { container, unmount } = abrir();
    expect(container).toBeEmptyDOMElement();
    const intervalo = duble.opcoesDaConsulta[0].refetchInterval as (consulta: unknown) => unknown;
    expect(intervalo({ state: { data: { disponivel: false } } })).toBe(false);
    expect(intervalo({ state: { data: daDona(null) } })).toBeGreaterThan(0);
    unmount();
    responder({ isError: true, error: { message: RECUSAS_DA_SALA.reuniaoNaoEncontrada, data: { code: "NOT_FOUND" } } });
    expect(abrir().container).toBeEmptyDOMElement();
  });

  it("o banco fora do ar aparece como erro, com o conferir de novo, e nunca some como 'sem sala'", () => {
    responder({ isError: true, error: { message: "Banco de dados indisponível", data: { code: "INTERNAL_SERVER_ERROR" } } });
    abrir();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir sala" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect(duble.consulta.refetch).toHaveBeenCalledTimes(1);
  });

  it("a dona Bronze lê quem pode abrir, sem botão; a Prata abre pela reunião", () => {
    responder({ data: daDona(null, { podeAbrir: false }) });
    const { unmount } = abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Só contas Prata ou acima abrem salas de vídeo.");
    expect(screen.queryByRole("button", { name: "Abrir sala" })).not.toBeInTheDocument();
    unmount();
    responder({ data: daDona(null) });
    abrir();
    expect(screen.getByText(/até 8 pessoas\. Ela fecha depois de 2 horas/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir sala" }));
    expect(mutacao("abrir").mutate).toHaveBeenCalledWith({ meetingId: REUNIAO });
    act(() => { mutacao("abrir").opcoes.onError?.({ message: RECUSAS_DA_SALA.orcamentoEsgotado, data: { code: "PRECONDITION_FAILED" } }); });
    expect(duble.toast.error).toHaveBeenCalledWith(expect.stringContaining("limite deste mês"));
  });

  it("a participante só vê a sala aberta, com o entrar, e nenhuma ação da dona", () => {
    const daParticipante = (sala: unknown, versaoDoAviso: string | null = "sala-teste") => ({ disponivel: true, papel: "participante", podeAbrir: false, versaoDoAviso, sala });
    responder({ data: daParticipante(null) });
    const vazia = abrir();
    expect(vazia.container).toBeEmptyDOMElement();
    vazia.unmount();

    const sala = { id: SALA, expiraEm: Date.now() + 3_600_000, tirada: false };
    responder({ data: daParticipante(sala) });
    const comSala = abrir();
    expect(screen.getByRole("link", { name: "Entrar na sala" })).toHaveAttribute("href", `/sala/${REUNIAO}`);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    comSala.unmount();

    for (const [dados, frase] of [
      [daParticipante(sala, null), "Por enquanto, só quem abriu a sala pode entrar."],
      [daParticipante({ ...sala, tirada: true }), "Quem abriu esta sala tirou o seu acesso a ela."],
    ] as const) {
      responder({ data: dados });
      const { unmount } = abrir();
      expect(screen.getByText(frase)).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe("o link de visitante", () => {
  const campo = () => screen.queryByRole("textbox", { name: "Link de visitante" }) as HTMLInputElement | null;

  it("sem o texto do aviso, não há como criar o link, mas a dona entra e encerra", () => {
    responder({ data: daDona(aberta(), { entradaLiberada: false }) });
    abrir();
    expect(screen.getByText("Por enquanto, só quem abriu a sala pode entrar.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criar link" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Entrar na sala" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Encerrar a sala" })).toBeInTheDocument();
  });

  it("criar mostra o link uma vez, com o segredo só depois do #; desligado em outro lugar, ele some", async () => {
    responder({ data: daDona(aberta()) });
    const { rerender } = abrir();
    expect(screen.queryByRole("button", { name: "Desligar o link" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar link" }));
    expect(mutacao("linkDeVisitante").mutate).toHaveBeenCalledWith({ salaId: SALA });
    // O estado ainda diz desligado, como quando a releitura falha: o link, que só vem uma vez, não pode se perder.
    await act(async () => { await mutacao("linkDeVisitante").opcoes.onSuccess?.({ segredo: "S".repeat(32) } as never); });
    expect(duble.invalidar).toHaveBeenCalled();
    const endereco = new URL(campo()!.value);
    expect([endereco.pathname, endereco.search, endereco.hash]).toEqual(["/visitante-da-sala", "", `#${"S".repeat(32)}`]);
    expect(screen.getByRole("button", { name: "Trocar o link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desligar o link" })).toBeInTheDocument();

    responder({ data: daDona(aberta({ linkLigado: true })) });
    rerender(<SalaNaReuniao meetingId={REUNIAO}/>);
    expect(campo()).toBeInTheDocument();
    responder({ data: daDona(aberta({ linkLigado: false })) });
    rerender(<SalaNaReuniao meetingId={REUNIAO}/>);
    expect(campo()).not.toBeInTheDocument();
  });

  it("em outra sala da mesma reunião, o link da sala anterior some, mesmo com a nova já de link ligado", async () => {
    responder({ data: daDona(aberta({ linkLigado: true })) });
    const { rerender } = abrir();
    await act(async () => { await mutacao("linkDeVisitante").opcoes.onSuccess?.({ segredo: "S".repeat(32) } as never); });
    expect(campo()).toBeInTheDocument();
    responder({ data: daDona(aberta({ id: "1d1e2f3a-4b5c-4d6e-8f70-112233445566", linkLigado: true })) });
    rerender(<SalaNaReuniao meetingId={REUNIAO}/>);
    expect(campo()).not.toBeInTheDocument();
  });

  it("com o link já ligado, avisa que trocar derruba o atual, e dá para trocar ou desligar", () => {
    responder({ data: daDona(aberta({ linkLigado: true })) });
    abrir();
    expect(campo()).not.toBeInTheDocument();
    expect(screen.getByText(/o atual deixa de funcionar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Trocar o link" }));
    expect(mutacao("linkDeVisitante").mutate).toHaveBeenCalledWith({ salaId: SALA });
    fireEvent.click(screen.getByRole("button", { name: "Desligar o link" }));
    expect(mutacao("desligarLinkDeVisitante").mutate).toHaveBeenCalledWith({ salaId: SALA });
  });

  it("copia o link; se o navegador não deixar, seleciona o texto", async () => {
    responder({ data: daDona(aberta({ linkLigado: true })) });
    abrir();
    await act(async () => { await mutacao("linkDeVisitante").opcoes.onSuccess?.({ segredo: "S".repeat(32) } as never); });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Copiar o link" }));
    await waitFor(() => expect(duble.toast.success).toHaveBeenCalledWith("Link copiado.", { position: "top-center" }));
    expect(writeText).toHaveBeenCalledWith(campo()!.value);

    const selecionar = vi.spyOn(campo()!, "select");
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("bloqueado"); }) } });
    fireEvent.click(screen.getByRole("button", { name: "Copiar o link" }));
    await waitFor(() => expect(selecionar).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });
});

describe("tirar alguém e encerrar", () => {
  const pessoas = [
    pessoa("dona", { papel: "owner", nome: "Clara" }),
    pessoa("p1", { papel: "participant", nome: "Ana", naSala: true }),
    pessoa("v1", { nome: "Ana", saiuEm: 1 }),
    pessoa("v2", { nome: "Beto", tirada: true }),
    pessoa("v3", { nome: "" }),
  ];
  const linhas = () => screen.getAllByRole("listitem");

  it("lista quem recebeu acesso, menos a própria dona, com o papel e a situação", () => {
    responder({ data: daDona(aberta({ pessoas })) });
    abrir();
    expect(linhas().map(linha => linha.querySelector("div")!.textContent)).toEqual([
      "AnaParticipante · na salaTirar", "AnaVisitante · saiuTirar", "BetoVisitante · sem acessoTirar", "ParticipanteVisitante · recebeu acessoTirar",
    ]);
    expect(screen.queryByText("Clara")).not.toBeInTheDocument();
  });

  it("com dois nomes iguais, tira a pessoa escolhida, só depois de confirmar, e avisa do link desligado", () => {
    responder({ data: daDona(aberta({ pessoas })) });
    abrir();
    fireEvent.click(within(linhas()[1]).getByRole("button", { name: "Tirar Ana da sala" }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent("o link de visitante também é desligado");
    // O foco começa no cancelar: um Enter sem querer não tira ninguém.
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    expect(mutacao("tirar").mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Tirar Ana da sala" }));
    expect(mutacao("tirar").mutate).toHaveBeenCalledWith({ salaId: SALA, presencaId: "v1" });

    // O Daily falhou: a confirmação fica para tentar de novo, e o estado é relido (a marca pode já valer).
    act(() => {
      mutacao("tirar").opcoes.onError?.({ message: RECUSAS_DA_SALA.fornecedorFalhou, data: { code: "SERVICE_UNAVAILABLE" } });
      mutacao("tirar").opcoes.onSettled?.();
    });
    expect(duble.toast.error).toHaveBeenCalledTimes(1);
    expect(duble.invalidar).toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    act(() => { mutacao("tirar").opcoes.onSuccess?.({ linkDesligado: true } as never); });
    expect(duble.toast.success).toHaveBeenCalledWith(expect.stringContaining("o link de visitante foi desligado"), { position: "top-center" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("a resposta de uma remoção não fecha a confirmação que a dona já abriu para outra pessoa", () => {
    responder({ data: daDona(aberta({ pessoas })) });
    abrir();
    fireEvent.click(within(linhas()[0]).getByRole("button", { name: "Tirar Ana da sala" }));
    const daPrimeira = mutacao("tirar").opcoes;
    fireEvent.click(within(linhas()[2]).getByRole("button", { name: "Tirar Beto da sala" }));
    act(() => { daPrimeira.onSuccess?.({ linkDesligado: false } as never); });
    expect(screen.getByRole("alertdialog", { name: "Tirar Beto da sala" })).toBeInTheDocument();
  });

  it("encerrar pede confirmação, e cancelar não encerra", async () => {
    responder({ data: daDona(aberta()) });
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar a sala" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Encerrar a sala para todo mundo?");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(mutacao("encerrar").mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar a sala" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Encerrar a sala" }));
    expect(mutacao("encerrar").mutate).toHaveBeenCalledWith({ salaId: SALA });
    await act(async () => { await mutacao("encerrar").opcoes.onSuccess?.({ encerrada: true } as never); });
    expect(duble.toast.success).toHaveBeenCalledWith("Sala encerrada.", { position: "top-center" });
    expect(duble.invalidar).toHaveBeenCalled();
  });
});
