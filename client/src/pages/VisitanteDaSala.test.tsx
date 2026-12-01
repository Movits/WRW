import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FimDaChamada } from "@/lib/sala-do-daily";
import { RECUSAS_DA_SALA } from "@shared/sala-de-video";

/**
 * A página pública do visitante (V3), com o servidor, os aparelhos e a chamada
 * dublados: o link conferido sem conta, o nome e o aceite antes de qualquer
 * aparelho, o que vai ao entrar, e que nada da reunião nem da dona aparece além
 * do nome dela.
 */

class FalhaAoEntrarDuble extends Error {
  constructor(readonly fim: FimDaChamada | "cancelada") { super(fim); }
}
const duble = vi.hoisted(() => ({
  segredo: "",
  link: {} as Record<string, unknown>,
  opcoes: {} as Record<string, unknown>,
  conferir: vi.fn(),
  entrarComoVisitante: vi.fn(),
  situacao: {} as Record<string, unknown>,
  chamada: { aviso: null, dispensarAviso: vi.fn(), entrar: vi.fn(), voltarAAntessala: vi.fn(), sair: vi.fn(), ligarCamera: vi.fn(), ligarMicrofone: vi.fn(), compartilharTela: vi.fn(), pararDeCompartilhar: vi.fn() },
  aparelhosAtivos: [] as boolean[],
  carregadaComoSala: true,
  fazChamada: true,
  recarregar: vi.fn(),
  textos: {} as Record<string, string>,
}));
// Só as duas públicas: qualquer outra chamada ao servidor quebraria o teste.
vi.mock("@/lib/trpc", () => ({
  trpc: {
    salaDeVideo: {
      verLinkDeVisitante: { useMutation: (opcoes: unknown) => { duble.opcoes.ver = opcoes; return { ...duble.link, mutate: duble.conferir }; } },
      entrarComoVisitante: { useMutation: (opcoes: unknown) => { duble.opcoes.entrar = opcoes; return { mutateAsync: duble.entrarComoVisitante }; } },
    },
  },
}));
vi.mock("@/lib/segredo-do-visitante", () => ({ useSegredoDoVisitante: () => duble.segredo }));
vi.mock("@/lib/texto-do-aviso-da-sala", () => ({
  textoDoAvisoDaSala: (versao: string | null) => (versao === null ? null : duble.textos[versao] ?? null),
}));
vi.mock("@/hooks/useChamadaDaSala", () => ({ useChamadaDaSala: () => ({ ...duble.chamada, situacao: duble.situacao }) }));
vi.mock("@/hooks/useAparelhosDaSala", () => ({
  useAparelhosDaSala: (ativo: boolean) => {
    duble.aparelhosAtivos.push(ativo);
    const pronto = { ligado: true, situacao: "pronto", trilha: null };
    return { aparelhos: { camera: { ...pronto, id: "cam" }, microfone: { ...pronto, id: "mic" } }, listas: { camera: [], microfone: [] }, alternar: vi.fn(), escolher: vi.fn(), tentarDeNovo: vi.fn() };
  },
}));
vi.mock("@/hooks/useTelaAcesa", () => ({ useTelaAcesa: () => ({ recusada: false }) }));
vi.mock("@/lib/pagina-da-sala", () => ({
  get CARREGADA_COMO_SALA() { return duble.carregadaComoSala; },
  recarregarPagina: () => duble.recarregar(),
}));
vi.mock("@/lib/sala-do-daily", () => ({
  navegadorFazChamada: () => duble.fazChamada,
  get FalhaAoEntrar() { return FalhaAoEntrarDuble; },
}));
const { default: VisitanteDaSala } = await import("./VisitanteDaSala");

const SEGREDO = "S".repeat(32);
const VALIDO = { valido: true, nomeDaDona: "Dona Clara", expiraEm: Date.now() + 3_600_000, versaoDoAviso: "sala-teste" };
const responder = (link: Record<string, unknown>) => { duble.link = { data: undefined, error: null, isError: false, isPending: false, ...link }; };
const campoDoNome = () => screen.getByRole("textbox", { name: "Seu nome" });
const continuar = () => screen.getByRole("button", { name: "Continuar" });

function preencher(nome: string) {
  fireEvent.change(campoDoNome(), { target: { value: nome } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Li e aceito este aviso" }));
  fireEvent.click(continuar());
}

beforeEach(() => {
  vi.clearAllMocks();
  responder({ data: VALIDO });
  Object.assign(duble, {
    segredo: SEGREDO, opcoes: {}, aparelhosAtivos: [], carregadaComoSala: true, fazChamada: true,
    situacao: { fase: "antessala", erro: null }, textos: { "sala-teste": "Texto fictício do aviso, só do teste." },
  });
});

describe("o link", () => {
  it("é conferido uma vez, por mutação (POST: o segredo não vai no endereço), sem esperar a rede voltar", () => {
    responder({});
    render(<VisitanteDaSala/>);
    expect(duble.conferir.mock.calls).toEqual([[{ segredo: SEGREDO }]]);
    expect(duble.opcoes).toEqual({ ver: { networkMode: "always" }, entrar: { networkMode: "always" } });
    expect(screen.getByLabelText("Carregando a sala…")).toBeInTheDocument();
  });

  it("fora do formato nem vai ao servidor; desligado ou de sala fechada, diz a mesma coisa", () => {
    duble.segredo = "curto";
    const { unmount } = render(<VisitanteDaSala/>);
    expect(screen.getByRole("status")).toHaveTextContent("Este link não vale mais.");
    expect(duble.conferir).not.toHaveBeenCalled();
    unmount();
    duble.segredo = SEGREDO;
    responder({ data: { valido: false } });
    render(<VisitanteDaSala/>);
    expect(screen.getByRole("status")).toHaveTextContent("Este link não vale mais.");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("o banco fora do ar ou o teto de tentativas é erro, e nunca 'link inválido'", () => {
    responder({ isError: true, error: { message: RECUSAS_DA_SALA.muitosPedidos, data: { code: "TOO_MANY_REQUESTS" } } });
    render(<VisitanteDaSala/>);
    expect(screen.getByRole("alert")).toHaveTextContent("Foram muitas tentativas");
    expect(screen.queryByText(/não vale mais/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("alert").querySelector("button")!);
    expect(duble.conferir).toHaveBeenCalledTimes(2);
  });

  it("sem os cabeçalhos da sala ou sem suporte no navegador, não confere o link nem abre aparelho", () => {
    duble.carregadaComoSala = false;
    const { unmount } = render(<VisitanteDaSala/>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir a sala agora" }));
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
    unmount();
    Object.assign(duble, { carregadaComoSala: true, fazChamada: false });
    render(<VisitanteDaSala/>);
    expect(screen.getByRole("status")).toHaveTextContent("Este navegador não faz chamadas de vídeo.");
    expect(duble.conferir).not.toHaveBeenCalled();
    expect(duble.aparelhosAtivos).not.toContain(true);
  });
});

describe("o nome e o aceite", () => {
  it("pede só o nome e o aceite, com o nome de quem convidou e nada mais da reunião", () => {
    responder({ data: { ...VALIDO, titulo: "Reunião secreta", email: "dona@exemplo.com" } });
    const { container } = render(<VisitanteDaSala/>);
    expect(screen.getByText("Dona Clara convidou você para uma conversa por vídeo.")).toBeInTheDocument();
    expect(container.querySelectorAll("input")).toHaveLength(2);
    expect(container).not.toHaveTextContent("Reunião secreta");
    expect(container).not.toHaveTextContent("dona@exemplo.com");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(campoDoNome()).toHaveAttribute("maxlength", "60");
  });

  it("nenhum aparelho abre antes dos dois; com eles, a antessala abre e o pedido leva o nome limpo e a versão aceita", async () => {
    render(<VisitanteDaSala/>);
    expect(continuar()).toBeDisabled();
    fireEvent.change(campoDoNome(), { target: { value: "  Ana   Visitante " } });
    expect(continuar()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(duble.aparelhosAtivos).not.toContain(true);
    fireEvent.click(continuar());
    expect(duble.aparelhosAtivos.at(-1)).toBe(true);

    expect(duble.entrarComoVisitante).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Entrar na sala" }));
    const [pedirFicha, aparelhos] = duble.chamada.entrar.mock.calls[0];
    expect(aparelhos).toEqual({ camera: { ligada: true, id: "cam" }, microfone: { ligado: true, id: "mic" } });
    await pedirFicha();
    expect(duble.entrarComoVisitante).toHaveBeenCalledWith({ segredo: SEGREDO, nome: "Ana Visitante", aviso: { aceito: true, versao: "sala-teste" } });
  });

  it("e-mail ou telefone no nome é recusado antes de abrir os aparelhos (D3)", () => {
    render(<VisitanteDaSala/>);
    preencher("Ana ana@exemplo.com");
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva só o seu nome, sem e-mail nem telefone.");
    expect(duble.aparelhosAtivos).not.toContain(true);
    fireEvent.change(campoDoNome(), { target: { value: "Ana" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(continuar());
    expect(duble.aparelhosAtivos.at(-1)).toBe(true);
  });

  it("dá para mudar o nome, o que fecha os aparelhos; a recusa do servidor aparece na antessala", () => {
    const { rerender } = render(<VisitanteDaSala/>);
    preencher("Ana");
    duble.situacao = { fase: "antessala", erro: { message: RECUSAS_DA_SALA.salaCheia, data: { code: "PRECONDITION_FAILED" } } };
    rerender(<VisitanteDaSala/>);
    expect(screen.getByRole("alert")).toHaveTextContent("A sala está cheia.");
    fireEvent.click(screen.getByRole("button", { name: "Mudar o nome" }));
    expect(campoDoNome()).toHaveValue("Ana");
    expect(duble.aparelhosAtivos.at(-1)).toBe(false);
  });

  it("a versão do aviso que esta página não conhece fecha a entrada, sem formulário, e recarregar traz o texto", () => {
    responder({ data: { ...VALIDO, versaoDoAviso: "sala-nova" } });
    render(<VisitanteDaSala/>);
    expect(screen.getByRole("status")).toHaveTextContent("Por enquanto, só quem abriu a sala pode entrar.");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(duble.aparelhosAtivos).not.toContain(true);
    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });
});

describe("a chamada e o depois", () => {
  const outra = { id: "b", presenca: "presenca-b", nome: "Bia", local: false, camera: null, cameraLigada: false, microfoneLigado: true, voz: null, tela: null, somDaTela: null };

  it("na chamada, o visitante não tem o painel da dona nem o Tirar", () => {
    duble.situacao = { fase: "dentro", estado: { pessoas: [{ ...outra, id: "eu", presenca: null, nome: "Ana", local: true }, outra], quemFala: null, reconectando: false, podeCompartilhar: true } };
    render(<VisitanteDaSala/>);
    expect(screen.getByRole("group", { name: "Controles da chamada" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tirar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerenciar a sala" })).not.toBeInTheDocument();
    expect(duble.aparelhosAtivos).not.toContain(true);
  });

  it("quem foi tirado lê uma frase que serve para os dois casos; entrar de novo confere o link antes de voltar à antessala", () => {
    duble.situacao = { fase: "saiu", fim: "fora" };
    render(<VisitanteDaSala/>);
    expect(screen.getByText(/Ela foi encerrada, ou quem a abriu tirou você\./)).toHaveFocus();
    duble.conferir.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Entrar de novo" }));
    const [entrada, opcoes] = duble.conferir.mock.calls[0];
    expect(entrada).toEqual({ segredo: SEGREDO });
    expect(duble.chamada.voltarAAntessala).not.toHaveBeenCalled();
    act(() => { opcoes.onSettled(); });
    expect(duble.chamada.voltarAAntessala).toHaveBeenCalledTimes(1);
  });
});
