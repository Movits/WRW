import { act, fireEvent, render, screen } from "@testing-library/react";
import { Route } from "wouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EstadoDaChamada, FimDaChamada } from "@/lib/sala-do-daily";
import { RECUSAS_DA_SALA } from "@shared/sala-de-video";

/**
 * A página da sala de vídeo (V2 e V3), com o servidor, os aparelhos e a chamada
 * dublados: o que cada resposta do servidor mostra, quem entra e com que
 * aceite, o que vai ao entrar, o que só a dona tem na chamada, e que nada do
 * servidor derruba uma chamada em curso.
 */

class FalhaAoEntrarDuble extends Error {
  constructor(readonly fim: FimDaChamada | "cancelada") { super(fim); }
}

type Consulta = { data?: unknown; error?: unknown; isError?: boolean; isFetching?: boolean; refetch?: ReturnType<typeof vi.fn> };
const duble = vi.hoisted(() => ({
  consulta: {} as Record<string, unknown>,
  opcoesDaConsulta: [] as { entrada: unknown; opcoes: { enabled: boolean } }[],
  mutateAsync: vi.fn(),
  opcoesDaFicha: undefined as unknown,
  situacao: {} as Record<string, unknown>,
  chamada: { aviso: null, dispensarAviso: vi.fn(), entrar: vi.fn(), voltarAAntessala: vi.fn(), sair: vi.fn(), ligarCamera: vi.fn(), ligarMicrofone: vi.fn(), compartilharTela: vi.fn(), pararDeCompartilhar: vi.fn() },
  aparelhos: {} as Record<string, unknown>,
  aparelhosAtivos: [] as boolean[],
  telaAcesa: [] as boolean[],
  carregadaComoSala: true,
  fazChamada: true,
  recarregar: vi.fn(),
  textos: {} as Record<string, string>,
}));
vi.mock("@/lib/texto-do-aviso-da-sala", () => ({
  textoDoAvisoDaSala: (versao: string | null) => (versao === null ? null : duble.textos[versao] ?? null),
}));
vi.mock("@/components/sala/GestaoDaSala", () => ({
  GestaoDaSala: ({ meetingId, aoEncerrar }: { meetingId: string; aoEncerrar: () => void }) => (
    <button type="button" data-testid="gestao" data-reuniao={meetingId} onClick={aoEncerrar}>encerrar</button>
  ),
  ConfirmarTirar: ({ salaId, pessoa, aoFechar }: { salaId: string; pessoa: { presenca: string; nome: string }; aoFechar: () => void }) => (
    <button type="button" data-testid="confirmar-tirar" data-sala={salaId} data-presenca={pessoa.presenca} onClick={aoFechar}>{pessoa.nome}</button>
  ),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    salaDeVideo: {
      estado: { useQuery: (entrada: unknown, opcoes: { enabled: boolean }) => { duble.opcoesDaConsulta.push({ entrada, opcoes }); return duble.consulta; } },
      entrar: { useMutation: (opcoes: unknown) => { duble.opcoesDaFicha = opcoes; return { mutateAsync: duble.mutateAsync }; } },
    },
  },
}));
vi.mock("@/hooks/useChamadaDaSala", () => ({ useChamadaDaSala: () => ({ ...duble.chamada, situacao: duble.situacao }) }));
vi.mock("@/hooks/useAparelhosDaSala", () => ({
  useAparelhosDaSala: (ativo: boolean) => {
    duble.aparelhosAtivos.push(ativo);
    return { aparelhos: duble.aparelhos, listas: { camera: [], microfone: [] }, alternar: vi.fn(), escolher: vi.fn(), tentarDeNovo: vi.fn() };
  },
}));
vi.mock("@/hooks/useTelaAcesa", () => ({ useTelaAcesa: (ativa: boolean) => { duble.telaAcesa.push(ativa); return { recusada: false }; } }));
vi.mock("@/lib/pagina-da-sala", () => ({
  get CARREGADA_COMO_SALA() { return duble.carregadaComoSala; },
  recarregarPagina: () => duble.recarregar(),
}));
vi.mock("@/lib/sala-do-daily", () => ({
  navegadorFazChamada: () => duble.fazChamada,
  get FalhaAoEntrar() { return FalhaAoEntrarDuble; },
}));
const { default: SalaDeVideo } = await import("./SalaDeVideo");
const { fraseDaFalha } = await import("@/components/sala/PartesDaSala");

const REUNIAO = "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const SALA = { id: "0d1e2f3a-4b5c-4d6e-8f70-112233445566", expiraEm: new Date(2026, 10, 30, 21, 30).getTime(), linkLigado: false, pessoas: [] };
const DA_DONA = { disponivel: true, papel: "dona", podeAbrir: true, entradaLiberada: false, sala: SALA };
const DA_PARTICIPANTE = {
  disponivel: true, papel: "participante", podeAbrir: false, versaoDoAviso: "sala-teste", sala: { id: SALA.id, expiraEm: SALA.expiraEm, tirada: false },
};
const CHAMADA: EstadoDaChamada = {
  pessoas: [{ id: "eu", presenca: null, nome: "Clara", local: true, camera: null, cameraLigada: false, microfoneLigado: true, voz: null, tela: null, somDaTela: null }],
  quemFala: null, reconectando: false, podeCompartilhar: true,
};
const PRONTO = { ligado: true, id: "padrao", situacao: "pronto", trilha: null };

function responder(consulta: Consulta) {
  duble.consulta = { data: undefined, error: null, isError: false, isFetching: false, refetch: vi.fn(async () => undefined), ...consulta };
}
function abrir(id = REUNIAO) {
  window.history.replaceState(null, "", `/sala/${id}`);
  return render(<Route path="/sala/:id" component={SalaDeVideo}/>);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(2026, 10, 30, 20, 0) });
  responder({ data: DA_DONA });
  Object.assign(duble, {
    opcoesDaConsulta: [], aparelhosAtivos: [], telaAcesa: [], carregadaComoSala: true, fazChamada: true,
    textos: { "sala-teste": "Texto fictício do aviso, só do teste." },
    situacao: { fase: "antessala", erro: null },
    aparelhos: { camera: { ...PRONTO, id: "cam" }, microfone: { ...PRONTO, id: "mic" } },
  });
});
afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, "", "/"); });

describe("quem entra", () => {
  it("o dono da reunião, com a sala aberta, vê a antessala e até quando ela fica aberta", () => {
    abrir();
    expect(screen.getByRole("heading", { name: "Antes de entrar" })).toBeInTheDocument();
    expect(screen.getByText("A sala fica aberta até 21:30.")).toBeInTheDocument();
    expect(duble.telaAcesa).not.toContain(true);
    // Sem o "always", o "Entrar de novo" ficaria mudo com a internet fora.
    expect(duble.opcoesDaConsulta[0]).toMatchObject({ entrada: { meetingId: REUNIAO }, opcoes: { enabled: true, networkMode: "always" } });
    expect(duble.aparelhosAtivos.at(-1)).toBe(true);
  });

  it("entrar pede a ficha daquela sala, só na hora, com os aparelhos escolhidos", async () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(duble.mutateAsync).not.toHaveBeenCalled();
    const [pedirFicha, aparelhos] = duble.chamada.entrar.mock.calls[0];
    expect(aparelhos).toEqual({ camera: { ligada: true, id: "cam" }, microfone: { ligado: true, id: "mic" } });
    await pedirFicha();
    // A dona não aceita o aviso para entrar: ela confirma o de gravação ao gravar (V4).
    expect(duble.mutateAsync).toHaveBeenCalledWith({ salaId: SALA.id, aviso: null });
    // Pausada sem internet, a ficha cancelada seria pedida quando a rede voltasse.
    expect(duble.opcoesDaFicha).toEqual({ networkMode: "always" });
  });

  it("o aparelho desligado ou que falhou entra desligado; o que ainda está abrindo, ligado", () => {
    duble.aparelhos = { camera: { ...PRONTO, id: "cam", situacao: "em-uso" }, microfone: { ...PRONTO, id: null, situacao: "abrindo" } };
    const { unmount } = abrir();
    fireEvent.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(duble.chamada.entrar.mock.calls[0][1]).toEqual({ camera: { ligada: false, id: "cam" }, microfone: { ligado: true, id: null } });
    unmount();
    duble.aparelhos = { camera: { ...PRONTO, ligado: false, situacao: "desligado" }, microfone: { ...PRONTO, situacao: "bloqueado" } };
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(duble.chamada.entrar.mock.calls[1][1]).toMatchObject({ camera: { ligada: false }, microfone: { ligado: false } });
  });

});

describe("a participante (V3)", () => {
  const entrarNaSala = () => screen.queryByRole("button", { name: "Entrar na sala" });

  it("lê e aceita o aviso antes de qualquer câmera ou microfone, e a versão aceita vai com o pedido da ficha", async () => {
    responder({ data: DA_PARTICIPANTE });
    abrir();
    expect(screen.getByText("Texto fictício do aviso, só do teste.")).toBeInTheDocument();
    expect(entrarNaSala()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Li e aceito este aviso" }));
    expect(duble.aparelhosAtivos).not.toContain(true);
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(duble.aparelhosAtivos.at(-1)).toBe(true);

    fireEvent.click(entrarNaSala()!);
    await duble.chamada.entrar.mock.calls.at(-1)![0]();
    expect(duble.mutateAsync).toHaveBeenLastCalledWith({ salaId: SALA.id, aviso: { aceito: true, versao: "sala-teste" } });
  });

  it("se a versão do aviso mudar, os aparelhos fecham e ela aceita de novo", () => {
    responder({ data: DA_PARTICIPANTE });
    const { rerender } = abrir();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(duble.aparelhosAtivos.at(-1)).toBe(true);
    duble.textos["sala-teste-2"] = "Outro texto fictício.";
    responder({ data: { ...DA_PARTICIPANTE, versaoDoAviso: "sala-teste-2" } });
    rerender(<Route path="/sala/:id" component={SalaDeVideo}/>);
    expect(screen.getByText("Outro texto fictício.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(duble.aparelhosAtivos.at(-1)).toBe(false);
    expect(entrarNaSala()).not.toBeInTheDocument();
  });

  it.each([
    ["sem texto aprovado", null],
    ["com uma versão que esta página não conhece", "sala-nova"],
  ])("%s, não entra nem abre aparelho, e volta para a reunião dela", (_caso, versaoDoAviso) => {
    responder({ data: { ...DA_PARTICIPANTE, versaoDoAviso } });
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Por enquanto, só quem abriu a sala pode entrar.");
    expect(entrarNaSala()).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(duble.aparelhosAtivos).not.toContain(true);
    expect(screen.getByRole("link", { name: "Voltar para a reunião" })).toHaveAttribute("href", `/reunioes-compartilhadas/${REUNIAO}`);
  });

  it("tirada da sala, lê isso, sem aviso nem câmera", () => {
    responder({ data: { ...DA_PARTICIPANTE, sala: { ...DA_PARTICIPANTE.sala, tirada: true } } });
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Quem abriu esta sala tirou o seu acesso a ela.");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(duble.aparelhosAtivos).not.toContain(true);
  });

  it("na chamada, não tem o painel da dona nem o Tirar, nem se a tela receber um id de presença", () => {
    responder({ data: DA_PARTICIPANTE });
    duble.situacao = { fase: "dentro", estado: { ...CHAMADA, pessoas: [...CHAMADA.pessoas, { ...CHAMADA.pessoas[0], id: "b", presenca: "presenca-b", nome: "Bia", local: false }] } };
    abrir();
    expect(screen.queryByTestId("gestao")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerenciar a sala" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tirar Bia da sala" })).not.toBeInTheDocument();
  });
});

describe("a dona na chamada (V3)", () => {
  const comBia = { ...CHAMADA, pessoas: [...CHAMADA.pessoas, { ...CHAMADA.pessoas[0], id: "b", presenca: "presenca-b", nome: "Bia", local: false }] };

  it("o Tirar do quadro pede a confirmação daquela presença, naquela sala, mesmo se a consulta sumir", () => {
    duble.situacao = { fase: "dentro", estado: comBia };
    const { rerender } = abrir();
    responder({ isError: true, error: { message: "x", data: { code: "INTERNAL_SERVER_ERROR" } } });
    rerender(<Route path="/sala/:id" component={SalaDeVideo}/>);
    expect(screen.queryByTestId("confirmar-tirar")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tirar Bia da sala" }));
    expect(screen.getByTestId("confirmar-tirar")).toHaveAttribute("data-presenca", "presenca-b");
    expect(screen.getByTestId("confirmar-tirar")).toHaveAttribute("data-sala", SALA.id);
    fireEvent.click(screen.getByTestId("confirmar-tirar"));
    expect(screen.queryByTestId("confirmar-tirar")).not.toBeInTheDocument();
  });

  it("sair da chamada com a confirmação aberta não a deixa esperando a volta", () => {
    duble.situacao = { fase: "dentro", estado: comBia };
    const { rerender } = abrir();
    const deNovo = () => rerender(<Route path="/sala/:id" component={SalaDeVideo}/>);
    fireEvent.click(screen.getByRole("button", { name: "Tirar Bia da sala" }));
    expect(screen.getByTestId("confirmar-tirar")).toBeInTheDocument();
    duble.situacao = { fase: "saiu", fim: null };
    deNovo();
    duble.situacao = { fase: "dentro", estado: comBia };
    deNovo();
    expect(screen.queryByTestId("confirmar-tirar")).not.toBeInTheDocument();
  });

  it("o painel abre e fecha sem sair da chamada, e encerrar por ele sai dela", () => {
    duble.situacao = { fase: "dentro", estado: CHAMADA };
    abrir();
    const botao = screen.getByRole("button", { name: "Gerenciar a sala" });
    expect(screen.getByTestId("gestao")).not.toBeVisible();
    fireEvent.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("gestao")).toBeVisible();
    expect(screen.getByTestId("gestao")).toHaveAttribute("data-reuniao", REUNIAO);
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.getByTestId("gestao")).not.toBeVisible();
    expect(duble.chamada.sair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("gestao"));
    expect(duble.chamada.sair).toHaveBeenCalledTimes(1);
  });
});

describe("antes da chamada", () => {
  it("sem as variáveis do Daily no servidor, a sala não está disponível", () => {
    responder({ data: { disponivel: false } });
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("A sala de vídeo ainda não está disponível.");
    expect(screen.getByRole("link", { name: "Voltar para a reunião" })).toHaveAttribute("href", `/meetings/${REUNIAO}`);
  });

  it("sem sala aberta, diz isso, não pede a câmera e confere de novo", () => {
    responder({ data: { ...DA_DONA, sala: null } });
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("A sala de vídeo desta reunião não está aberta.");
    expect(duble.aparelhosAtivos).not.toContain(true);
    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect((duble.consulta as Consulta).refetch).toHaveBeenCalledTimes(1);
  });

  it("a reunião que não existe ou é de outra conta, e o endereço inválido, dizem a mesma coisa; o inválido nem vai ao servidor", () => {
    responder({ isError: true, error: { message: RECUSAS_DA_SALA.reuniaoNaoEncontrada, data: { code: "NOT_FOUND" } } });
    const { unmount } = abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Reunião não encontrada.");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    unmount();
    duble.opcoesDaConsulta = [];
    responder({});
    abrir("nao-e-um-id");
    expect(screen.getByRole("status")).toHaveTextContent("Reunião não encontrada.");
    expect(duble.opcoesDaConsulta.every(({ opcoes }) => !opcoes.enabled)).toBe(true);
  });

  it("o banco fora do ar é erro, com o tentar de novo, e nunca 'sala não aberta'", () => {
    responder({ isError: true, error: { message: "Banco de dados indisponível", data: { code: "INTERNAL_SERVER_ERROR" } } });
    abrir();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/não está aberta/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("alert").querySelector("button")!);
    expect((duble.consulta as Consulta).refetch).toHaveBeenCalledTimes(1);
  });

  it("uma nova consulta que falha não tira a antessala da tela", () => {
    responder({ data: DA_DONA, isError: true, error: { message: "x", data: { code: "INTERNAL_SERVER_ERROR" } } });
    abrir();
    expect(screen.getByRole("button", { name: "Entrar na sala" })).toBeInTheDocument();
  });

  it("enquanto o servidor não responde, mostra que está carregando", () => {
    responder({});
    abrir();
    expect(screen.getByLabelText("Carregando a sala…")).toBeInTheDocument();
  });

  it("o navegador sem suporte lê onde abrir, e nada vai ao servidor", () => {
    duble.fazChamada = false;
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Este navegador não faz chamadas de vídeo.");
    expect(duble.opcoesDaConsulta.every(({ opcoes }) => !opcoes.enabled)).toBe(true);
  });

  it("com uma gravação ou um envio em curso (a página sem os cabeçalhos da sala), espera sem pedir câmera, mesmo com a resposta guardada, e dá para abrir na hora", () => {
    duble.carregadaComoSala = false;
    // O React Query devolve o que já tem mesmo com a consulta desligada.
    responder({ data: DA_DONA });
    abrir();
    expect(screen.getByRole("status")).toHaveTextContent("Há uma gravação ou um envio em andamento nesta aba.");
    // No iPhone, recarregar não pergunta nada: quem avisa é esta frase.
    expect(screen.getByRole("status")).toHaveTextContent("o que ainda não foi enviado pode se perder");
    expect(duble.aparelhosAtivos).not.toContain(true);
    expect(duble.opcoesDaConsulta.every(({ opcoes }) => !opcoes.enabled)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Abrir a sala agora" }));
    expect(duble.recarregar).toHaveBeenCalledTimes(1);
  });

  it("a entrada que falhou mostra a recusa do servidor ou o fim da chamada, traduzidos", () => {
    duble.situacao = { fase: "antessala", erro: { message: RECUSAS_DA_SALA.salaCheia, data: { code: "PRECONDITION_FAILED" } } };
    const { unmount } = abrir();
    expect(screen.getByRole("alert")).toHaveTextContent("A sala está cheia.");
    unmount();
    duble.situacao = { fase: "antessala", erro: new FalhaAoEntrarDuble("conexao") };
    abrir();
    expect(screen.getByRole("alert")).toHaveTextContent("A conexão com a sala falhou.");
  });

  it("cada fim tem a frase dele, e o cancelamento não vira erro", () => {
    const t = (chave: string) => chave;
    expect((["encerrada", "fora", "cheia", "conexao", "erro"] as const).map(fim => fraseDaFalha(new FalhaAoEntrarDuble(fim), t))).toEqual([
      "salaDeVideo.erros.salaEncerrada", "salaDeVideo.estados.fora", "salaDeVideo.erros.salaCheia",
      "salaDeVideo.estados.conexaoPerdida", "salaDeVideo.estados.chamadaFalhou",
    ]);
    expect(fraseDaFalha(new FalhaAoEntrarDuble("cancelada"), t)).toBe("");
  });

  it("entrando, os aparelhos já estão soltos (a chamada os abre de novo) e dá para cancelar", () => {
    duble.situacao = { fase: "entrando" };
    abrir();
    expect(duble.aparelhosAtivos).not.toContain(true);
    // Uma resposta nova não pode trocar o "Entrando…" por outra tela.
    expect(duble.opcoesDaConsulta.at(-1)!.opcoes.enabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(duble.chamada.voltarAAntessala).toHaveBeenCalledTimes(1);
  });
});

describe("a chamada e o depois", () => {
  it("dentro, a consulta para, e o servidor fora do ar ou a sala que sumiu da resposta não derrubam a conversa", () => {
    duble.situacao = { fase: "dentro", estado: CHAMADA };
    const { rerender } = abrir();
    expect(screen.getByRole("group", { name: "Controles da chamada" })).toBeInTheDocument();
    // No celular, a tela que apaga cortaria a conversa.
    expect(duble.telaAcesa.at(-1)).toBe(true);
    expect(duble.opcoesDaConsulta.at(-1)!.opcoes.enabled).toBe(false);
    responder({ isError: true, error: { message: "x", data: { code: "NOT_FOUND" } } });
    rerender(<Route path="/sala/:id" component={SalaDeVideo}/>);
    expect(screen.getByRole("group", { name: "Controles da chamada" })).toBeInTheDocument();
    expect(screen.getByText("A sala fica aberta até 21:30.")).toBeInTheDocument();
    expect(duble.aparelhosAtivos).not.toContain(true);
  });

  it("cinco minutos antes do fim, a tela avisa", () => {
    vi.setSystemTime(new Date(2026, 10, 30, 21, 20));
    duble.situacao = { fase: "dentro", estado: CHAMADA };
    abrir();
    expect(screen.getByText("A sala fica aberta até 21:30.")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    expect(screen.getByText("Falta pouco: a sala fica aberta só até 21:30.")).toHaveAttribute("role", "status");
    expect(screen.queryByText("A sala fica aberta até 21:30.")).not.toBeInTheDocument();
  });

  it("os botões da chamada chegam à chamada", () => {
    duble.situacao = { fase: "dentro", estado: CHAMADA };
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar a tela" }));
    fireEvent.click(screen.getByRole("button", { name: "Desligar o microfone" }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar a câmera" }));
    fireEvent.click(screen.getByRole("button", { name: "Sair da sala" }));
    expect(duble.chamada.compartilharTela).toHaveBeenCalledTimes(1);
    expect(duble.chamada.ligarMicrofone).toHaveBeenCalledWith(false);
    expect(duble.chamada.ligarCamera).toHaveBeenCalledWith(true);
    expect(duble.chamada.sair).toHaveBeenCalledTimes(1);
  });

  it("depois de sair, a frase tem o foco; entrar de novo confere a sala ANTES de voltar à antessala, que pede a câmera", async () => {
    duble.situacao = { fase: "saiu", fim: null };
    const ordem: string[] = [];
    responder({ data: DA_DONA, refetch: vi.fn(async () => { ordem.push("consulta"); }) });
    duble.chamada.voltarAAntessala.mockImplementation(() => { ordem.push("antessala"); });
    abrir();
    expect(screen.getByText("Você saiu da sala.")).toHaveFocus();
    expect(duble.aparelhosAtivos).not.toContain(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Entrar de novo" })); });
    expect(ordem).toEqual(["consulta", "antessala"]);
  });

  it("a sala que fechou diz isso", () => {
    duble.situacao = { fase: "saiu", fim: "encerrada" };
    abrir();
    expect(screen.getByText("Esta sala foi encerrada.")).toBeInTheDocument();
  });
});
