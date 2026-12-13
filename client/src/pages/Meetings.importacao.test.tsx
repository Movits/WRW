import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "@/_core/hooks/useAuth";
import i18n from "@/i18n";
import { MENSAGEM_BANCO_INDISPONIVEL } from "@shared/const";
import { _reiniciarParaTestes } from "@/hooks/useImportacaoEmPartes";
import { lerBlob, type CorteDoArquivo } from "@/lib/corte-comum";
import { cortarArquivo } from "@/lib/corte-do-arquivo";
import type { OpcoesDoCorteNoWorker } from "@/lib/corte-do-arquivo-no-worker";
import { liberarTodas, sessaoOcupada } from "@/lib/sessao-ocupada";
import { id3v2, juntar, MPEG1_128K, quadroDeEtiqueta, quadros } from "@/test/mp3-sintetico";
import Meetings from "./Meetings";

/**
 * O arquivo enviado em partes no gravador (H9a, H9b e H9c): no /gravar, todo
 * arquivo vai ao corte (o Worker é um dublê que corta de verdade, na página),
 * que reconhece o formato pelos bytes, e sobe parte a parte pelo caminho da
 * gravação em partes, com o andamento e o Cancelar na tela. Desde a G14 não há
 * outro caminho: o ?envioUnico=1 saiu, e, desde a parte 2 (25/11/2026), também
 * o recuo do corte (o arquivo curto de um formato que o corte reconhece mas não
 * lê) vai pela rota das partes, inteiro, como uma parte só (o último bloco
 * deste arquivo). O envio único (meetings.submitRecording) saiu do servidor.
 *
 * O tRPC é o dublê de Meetings.agenda.test.tsx.
 */

type Opcoes = {
  onSuccess?: (data: unknown, vars: unknown) => unknown;
  onError?: (erro: unknown, vars: unknown) => void;
  onSettled?: (data: unknown, erro: unknown, vars: unknown) => void;
};

const duble = vi.hoisted(() => {
  const mutacoes: Record<string, { opcoes: Opcoes; mutate: ReturnType<typeof vi.fn>; mutateAsync: ReturnType<typeof vi.fn> }> = {};
  const mutacao = (nome: string) => (mutacoes[nome] ??= { opcoes: {}, mutate: vi.fn(), mutateAsync: vi.fn() });
  const registrar = (nome: string) => ({
    useMutation: (opcoes: Opcoes = {}) => {
      const m = mutacao(nome);
      m.opcoes = opcoes;
      return { mutate: m.mutate, mutateAsync: m.mutateAsync, isPending: false };
    },
  });
  return {
    mutacoes,
    mutacao,
    registrar,
    list: vi.fn(),
    get: vi.fn(),
    pendencias: vi.fn(),
    duracao: vi.fn(),
    resumoGuardado: vi.fn(),
    obterDaAgenda: vi.fn(),
    cortar: vi.fn(),
    utils: {
      meetings: { avisoDeGravacao: { invalidate: async () => undefined }, list: { invalidate: vi.fn(async () => undefined) }, pastas: { invalidate: vi.fn() }, lixeira: { invalidate: vi.fn() }, get: { invalidate: vi.fn(), setData: vi.fn() }, resumoGuardado: { invalidate: vi.fn() } },
      reuniaoAberta: { resumoGuardado: { invalidate: vi.fn() } },
      networkInteligente: { pendencias: { reset: vi.fn() } },
      agenda: { listar: { invalidate: vi.fn(async () => undefined) } },
      auth: { me: { getData: vi.fn(), fetch: vi.fn() } },
      client: {
        meetings: { aceitarAvisoDeGravacao: { mutate: async () => ({ versao: "2026-11-26", aceitoEm: 1 }) }, iniciarGravacao: { mutate: vi.fn() }, definirPedidoDoResumo: { mutate: vi.fn() }, encerrarGravacao: { mutate: vi.fn() }, delete: { mutate: vi.fn() }, // G15a: a transcrição durante a gravação, sem nenhuma parte pronta (função comum: o mockReset do projeto client zeraria um vi.fn).
        transcricaoDaGravacao: { query: async () => ({ status: "recording", emPartes: true, agora: Date.now(), partes: [], falas: [], nomes: {} }) } },
        agenda: { ligarGravacao: { mutate: vi.fn() } },
      },
    },
    enviarParte: vi.fn(),
    guardarParte: vi.fn(),
  };
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/lib/corte-do-arquivo-no-worker", () => ({ cortarArquivoNoWorker: (...a: unknown[]) => duble.cortar(...a) }));
vi.mock("@/lib/envio-das-partes", () => ({
  enviarParte: (...a: unknown[]) => duble.enviarParte(...a),
  enviarPendentes: async () => ({ restantes: 0, semSessao: false }),
  travaDoNavegador: async (_nome: string, trabalho: () => Promise<unknown>) => trabalho(),
}));
vi.mock("@/lib/partes-no-aparelho", () => ({
  guardarParte: (...a: unknown[]) => duble.guardarParte(...a),
  apagarParte: async () => undefined,
  apagarPartesDaReuniao: async () => undefined,
  apagarTodasAsPartes: async () => undefined,
}));
vi.mock("@/lib/duracao-no-navegador", () => ({ lerDuracaoNoNavegador: (arquivo: Blob) => duble.duracao(arquivo) }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    // As equipes da conta e os convites (R2): nenhuma, nesta tela.
    equipes: { minhas: { useQuery: () => ({ data: { equipes: [], convites: [] } }) }, responderConvite: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
    useUtils: () => duble.utils,
    auth: { logout: duble.registrar("logout") },
    meetings: {
      // Gravar com um toque: o aviso de gravação ainda não aceito na conta (a caixa aparece).
      avisoDeGravacao: { useQuery: () => ({ data: { versaoVigente: "2026-11-26", aceitoEm: null } }) }, atualizarDetalhes: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
      // H4e: os modelos da dona (vazio) e a pergunta do tamanho.
      modelosDeResumo: { useQuery: () => ({ data: undefined, isError: false, error: null }) },
      responderTamanhoDoResumo: { useMutation: () => ({ mutate: () => undefined, isPending: false, isError: false, error: null }) },
      list: { useQuery: (...args: unknown[]) => duble.list(...args) },
      get: { useQuery: (...args: unknown[]) => duble.get(...args) },
      decideEntity: duble.registrar("decideEntity"),
      decideContactSuggestion: duble.registrar("decideContactSuggestion"),
      translateTranscript: duble.registrar("translateTranscript"),
      delete: duble.registrar("delete"),
      // As pastas e a lixeira (H7d): a lista lê as pastas, e o "Excluir" do detalhe manda para a lixeira.
      pastas: { useQuery: () => ({ data: [], isLoading: false, isSuccess: true, isError: false, error: null, refetch: () => undefined }) },
      // As reuniões compartilhadas com a conta e os convites (R1b): nenhum, nesta tela.
      compartilhadasComigo: { useQuery: () => ({ data: { reunioes: [], convites: [] } }) },
      responderConviteDeConexao: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      mandarParaALixeira: duble.registrar("mandarParaALixeira"),
      reprocess: duble.registrar("reprocess"),
      // O vídeo do YouTube (H13): o botão da lista e o "Tentar de novo" do detalhe.
      resumirVideoDoYoutube: duble.registrar("resumirVideoDoYoutube"),
      refazerVideoDoYoutube: duble.registrar("refazerVideoDoYoutube"),
      resumoGuardado: { useQuery: (...args: unknown[]) => duble.resumoGuardado(...args) },
      // R1a: as datas das consultas da administração (nenhuma).
      consultasDaAdministracao: { useQuery: () => ({ data: [], isError: false, error: null, refetch: () => undefined }) },
      pedirResumo: duble.registrar("pedirResumo"),
      decidirItemDoResumo: duble.registrar("decidirItemDoResumo"),
      // O grupo voz: baixar o áudio do resumo (H19b) e o complemento pela busca (H4i).
      audioDoResumo: duble.registrar("audioDoResumo"),
      pedirComplemento: duble.registrar("pedirComplemento"),
      decidirComplemento: duble.registrar("decidirComplemento"),
      confirmarItensDoResumo: duble.registrar("confirmarItensDoResumo"),
      marcarAcaoFeita: duble.registrar("marcarAcaoFeita"),
      traduzirResumo: duble.registrar("traduzirResumo"),
      perguntar: duble.registrar("perguntar"),
      perguntarDuranteAGravacao: duble.registrar("perguntarDuranteAGravacao"),
      rascunharEmailDeRetorno: duble.registrar("rascunharEmailDeRetorno"),
    },
    reuniaoAberta: { pedirResumo: duble.registrar("pedirResumoPeloLink"), perguntar: duble.registrar("perguntarPeloLink"), traduzirResumo: duble.registrar("traduzirResumoPeloLink") },
    proximasAcoes: { tirarDaGoogle: duble.registrar("tirarDaGoogleAAcao") },
    networkInteligente: { pendencias: { useQuery: (...args: unknown[]) => duble.pendencias(...args) } },
    agenda: { obter: { useQuery: (...args: unknown[]) => duble.obterDaAgenda(...args) } },
  },
}));

const VINICOLA = "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const AGENDADA = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const DA_AGENDA = {
  id: AGENDADA, titulo: "Conversa com a Bia", inicioEm: Date.UTC(2026, 10, 20, 17, 0), duracaoMinutos: 60, fuso: "America/Sao_Paulo",
  local: null, participantes: [], lembreteMinutos: 15, google: null, googleConvites: false, createdAt: 1, updatedAt: 2, gravacao: null,
};
const PLACEHOLDER_DO_TITULO = "Ex.: Conversa com investidor";
/** Um MP3 de verdade, com ID3 e Xing: 90 quadros de 26 ms, cortados em partes de 1 s (3 partes). */
const MP3 = juntar(id3v2(500), quadroDeEtiqueta(MPEG1_128K, "Xing"), quadros(MPEG1_128K, 90));
const arquivoMp3 = (nome = "reuniao-da-glenda.mp3") => new File([MP3], nome, { type: "audio/mpeg" });

/** O Worker de mentira: corta de verdade, na página, em partes de 1 s. */
const corteDeVerdade = (arquivo: Blob, opcoes: OpcoesDoCorteNoWorker): Promise<CorteDoArquivo> =>
  cortarArquivo(lerBlob(arquivo), arquivo.size, { ...opcoes, segundosPorParte: 1 });

const iniciarGravacao = () => duble.utils.client.meetings.iniciarGravacao.mutate;
const encerrarGravacao = () => duble.utils.client.meetings.encerrarGravacao.mutate;
const excluir = () => duble.utils.client.meetings.delete.mutate;

beforeEach(() => {
  vi.clearAllMocks();
  // A importação em curso mora fora da tela (decisão 5 da H9a): a de um teste anterior não vale aqui.
  _reiniciarParaTestes();
  // O descarte que falhou num teste fica guardado (lib/descartes-pendentes.ts), e a retomada do seguinte o repetiria.
  localStorage.clear();
  for (const m of Object.values(duble.mutacoes)) { m.mutate.mockReset(); m.mutateAsync.mockReset(); }
  duble.list.mockReturnValue({ data: [], isLoading: false, isError: false, error: null, refetch: vi.fn() });
  duble.get.mockReturnValue({ data: undefined, isLoading: true, isError: false, error: null, refetch: vi.fn() });
  duble.pendencias.mockReturnValue({ data: [], isLoading: false, isError: false, error: null, refetch: vi.fn() });
  duble.resumoGuardado.mockReturnValue({ data: { estado: "sem_resumo", emoji: null, idioma: null, erro: null, itens: [] }, isLoading: false, isError: false, error: null, refetch: vi.fn() });
  duble.obterDaAgenda.mockReturnValue({ data: DA_AGENDA, isLoading: false, isError: false, error: null });
  duble.duracao.mockResolvedValue(30);
  duble.cortar.mockImplementation(corteDeVerdade);
  duble.utils.auth.me.getData.mockReturnValue({ openId: "dona-1" });
  duble.utils.client.agenda.ligarGravacao.mutate.mockResolvedValue({ ok: true });
  duble.utils.client.meetings.definirPedidoDoResumo.mutate.mockReset().mockResolvedValue({ pedido: null });
  iniciarGravacao().mockResolvedValue({ id: VINICOLA });
  encerrarGravacao().mockResolvedValue({ partes: 3 });
  excluir().mockResolvedValue({ success: true });
  duble.enviarParte.mockResolvedValue({ tipo: "recebida" });
  duble.guardarParte.mockResolvedValue(undefined);
  vi.mocked(useAuth).mockReturnValue({
    user: { id: 1, name: "Glenda", role: "silver" },
    loading: false, error: null, isAuthenticated: true, refresh: vi.fn(), logout: vi.fn(),
  } as unknown as ReturnType<typeof useAuth>);
});

afterEach(() => {
  cleanup();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  // O teste que falha no meio de uma importação deixa a sessão ocupada (o
  // ocupar é do módulo): sem isto, o seguinte falharia junto, por tabela.
  liberarTodas();
});

function abrir(caminho = "/gravar") {
  window.history.replaceState(null, "", caminho);
  return render(<Meetings />);
}

// Gravar com um toque (26/11/2026): o título não é pedido antes; a reunião do
// arquivo nasce com o padrão de data e hora (ou o da reunião da agenda).
const TITULO_PADRAO = expect.stringMatching(/^Reunião de \d{2}\/\d{2}\/\d{4}/);

function enviar(arquivo: File) {
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(document.querySelector<HTMLInputElement>("input[type='file']")!, { target: { files: [arquivo] } });
}

/** O envio da parte fica no ar até o teste soltar. */
function partesPresas() {
  const soltar: Array<() => void> = [];
  duble.enviarParte.mockImplementation(() => new Promise(resolver => soltar.push(() => resolver({ tipo: "recebida" }))));
  return async () => {
    await waitFor(() => expect(soltar.length).toBeGreaterThan(0));
    await act(async () => { soltar.shift()!(); });
  };
}

describe("Reuniões — o MP3 enviado em partes (H9a)", () => {
  it("a dica do arquivo diz o teto e os formatos: áudio ou vídeo, até 12 h; o seletor oferece também o vídeo, o FLAC e o AAC", () => {
    abrir();
    expect(screen.getByText("Áudio ou vídeo (MP3, M4A, MP4, MOV, WAV, OGG, WebM, FLAC, AAC): até 12 horas.")).toBeInTheDocument();
    const aceitos = document.querySelector<HTMLInputElement>("input[type='file']")!.accept.split(",");
    expect(aceitos).toEqual(expect.arrayContaining(["audio/*", "video/mp4", "video/quicktime", ".mov", ".flac", ".aac", ".opus", ".mkv"]));
  });

  it("o MP3 vai em partes: a reunião nasce com a origem arquivo, cada parte sobe como audio/mpeg com o andamento na tela, e o fim leva ao detalhe", async () => {
    const subir = partesPresas();
    abrir();
    enviar(arquivoMp3());
    // A sessão fica ocupada do clique ao fim: fechar a aba no meio pergunta.
    expect(sessaoOcupada()).toBe(true);
    await waitFor(() => expect(iniciarGravacao()).toHaveBeenCalledWith({
      title: TITULO_PADRAO, language: "pt-BR", consentNoticeVersion: expect.any(String), consentGranted: true, origem: "arquivo",
    }));
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Andamento do envio do arquivo" })).toHaveAttribute("aria-valuenow", "0");
    // O jsdom não tem Wake Lock: a tela acesa não está garantida, e o aviso diz que o envio para se ela apagar.
    expect(screen.getByRole("note")).toHaveTextContent("Mantenha esta tela aberta e o aparelho desbloqueado até o envio terminar");
    // O formulário trava, e os botões do gravador dão lugar ao andamento.
    expect(screen.getByRole("checkbox")).toBeDisabled();
    // O título não é pedido antes de gravar (gravar com um toque).
    expect(screen.queryByPlaceholderText(PLACEHOLDER_DO_TITULO)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Iniciar gravação/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Enviar áudio ou vídeo/ })).not.toBeInTheDocument();
    await subir();
    expect(await screen.findByText("Enviando o arquivo: parte 2 de 3")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Andamento do envio do arquivo" })).toHaveAttribute("aria-valuenow", "33");
    await subir();
    await subir();
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 3 }));
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    expect(duble.enviarParte.mock.calls.map(c => [c[0], c[1], c[3]])).toEqual([[VINICOLA, 0, "audio/mpeg"], [VINICOLA, 1, "audio/mpeg"], [VINICOLA, 2, "audio/mpeg"]]);
    // As três partes juntas são o áudio do arquivo, sem o ID3 e o Xing.
    const enviado = new Uint8Array(await new Blob(duble.enviarParte.mock.calls.map(c => c[2] as Blob)).arrayBuffer());
    expect(enviado).toEqual(quadros(MPEG1_128K, 90));
    expect(duble.duracao).not.toHaveBeenCalled();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("o MP3 acima de 10 MB não é mais recusado: vai ao corte", async () => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "DANIFICADO", formato: "mp3" });
    abrir();
    enviar(new File([new Uint8Array(11 * 1024 * 1024)], "longa.mp3", { type: "audio/mpeg" }));
    await waitFor(() => expect(duble.cortar).toHaveBeenCalled());
    // O único aviso é o do corte (o arquivo danificado): nenhum fala dos 10 MB do envio único.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível ler este arquivo: ele parece incompleto ou danificado. Confira se ele abre no seu aparelho e envie de novo."));
    expect(vi.mocked(toast.error).mock.calls.flat().join(" ")).not.toMatch(/10 MB/);
  });

  it("Cancelar no meio: a reunião é excluída, nada mais sobe, o aviso diz que nada ficou, e o formulário volta", async () => {
    const subir = partesPresas();
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancelar envio/ }));
    expect(await screen.findByText("Cancelando o envio…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancelar envio/ })).toBeDisabled();
    // A parte que já subia termina; depois dela, a exclusão.
    await subir();
    await waitFor(() => expect(excluir()).toHaveBeenCalledWith({ meetingId: VINICOLA }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Envio cancelado. Nada deste arquivo ficou na Marquesa Global Match."));
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(encerrarGravacao()).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/gravar");
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
    expect(screen.getByRole("button", { name: /Enviar áudio ou vídeo/ })).toBeInTheDocument();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("o Cancelar cuja exclusão falha avisa até ser fechado (a retomada a repete)", async () => {
    const subir = partesPresas();
    excluir().mockRejectedValue(new TypeError("Failed to fetch"));
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancelar envio/ }));
    await subir();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "O envio parou, mas a reunião dele ainda não foi excluída. O app tenta de novo sozinho enquanto estiver aberto; se ela aparecer na lista, exclua-a por lá.",
      expect.objectContaining({ duration: Infinity, closeButton: true }),
    ));
  });

  it("lendo o arquivo: a porcentagem na tela, e o Cancelar para a leitura sem criar reunião", async () => {
    duble.cortar.mockImplementation((_arquivo: Blob, opcoes: OpcoesDoCorteNoWorker) => {
      opcoes.aoLer?.(50, 100);
      return new Promise((_resolver, rejeitar) => opcoes.sinal?.addEventListener("abort", () => rejeitar(new DOMException("x", "AbortError"))));
    });
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Lendo o arquivo… 50%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Andamento do envio do arquivo" })).toHaveAttribute("aria-valuenow", "50");
    fireEvent.click(screen.getByRole("button", { name: /Cancelar envio/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Envio cancelado. Nada deste arquivo ficou na Marquesa Global Match."));
    expect(iniciarGravacao()).not.toHaveBeenCalled();
    expect(excluir()).not.toHaveBeenCalled();
  });

  it.each([
    ["passa de 12 h", { ok: false, codigo: "LONGO_DEMAIS" }, "Este áudio passa de 12 horas, o limite de uma reunião."],
    ["está danificado", { ok: false, codigo: "DANIFICADO", formato: "mp4" }, "Não foi possível ler este arquivo: ele parece incompleto ou danificado. Confira se ele abre no seu aparelho e envie de novo."],
    ["não é áudio nem vídeo que se reconheça", { ok: false, codigo: "FORMATO_DESCONHECIDO" }, "Este arquivo não é um áudio ou vídeo que a Marquesa Global Match reconheça. Envie MP3, M4A, MP4, MOV, WAV, OGG, WebM, FLAC ou AAC."],
    ["é um vídeo sem áudio", { ok: false, codigo: "SEM_AUDIO", formato: "mp4" }, "Este vídeo não tem áudio para transcrever."],
    ["passaria de 200 partes", { ok: false, codigo: "MUITAS_PARTES", formato: "wav" }, "Este arquivo é grande demais para uma reunião. Converta-o para MP3 ou M4A, que ocupam menos, e envie de novo."],
  ] as const)("o arquivo que %s é recusado antes de a reunião nascer", async (_caso, corte, aviso) => {
    duble.cortar.mockResolvedValue(corte);
    abrir();
    enviar(arquivoMp3());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(aviso));
    expect(iniciarGravacao()).not.toHaveBeenCalled();
    expect(duble.enviarParte).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
    expect(sessaoOcupada()).toBe(false);
  });

  it("o arquivo que não pôde ser lido: o aviso da leitura, sem reunião; o motivo fica no console, para quem atende a dona", async () => {
    const falha = new Error("o arquivo sumiu");
    duble.cortar.mockRejectedValue(falha);
    const consoleDeErro = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      abrir();
      enviar(arquivoMp3());
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível ler o arquivo de áudio."));
      expect(iniciarGravacao()).not.toHaveBeenCalled();
      expect(consoleDeErro).toHaveBeenCalledWith(expect.stringContaining("[Importação]"), falha);
    } finally {
      consoleDeErro.mockRestore();
    }
  });

  it("o servidor que recusa criar a reunião: o aviso no idioma da tela, e o formulário volta", async () => {
    iniciarGravacao().mockRejectedValue(new Error(""));
    abrir();
    enviar(arquivoMp3());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível enviar o áudio."));
    expect(duble.enviarParte).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
  });

  it("sem a autorização, nada é lido; o aceite vai à conta antes de a reunião nascer", async () => {
    const aceitar = vi.spyOn(duble.utils.client.meetings.aceitarAvisoDeGravacao, "mutate");
    abrir();
    fireEvent.change(document.querySelector<HTMLInputElement>("input[type='file']")!, { target: { files: [arquivoMp3()] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Marque a caixa de autorização antes de enviar o arquivo."));
    expect(duble.cortar).not.toHaveBeenCalled();
    expect(aceitar).not.toHaveBeenCalled();
    enviar(arquivoMp3());
    await waitFor(() => expect(iniciarGravacao()).toHaveBeenCalled());
    expect(aceitar).toHaveBeenCalledWith({ versao: "2026-11-26", idioma: "pt-BR" });
    expect(aceitar.mock.invocationCallOrder[0]).toBeLessThan(iniciarGravacao().mock.invocationCallOrder[0]);
  });

  // Vindos do envio de arquivo do ?envioUnico=1 (Meetings.rotas.test.tsx), que
  // saiu na G14: as mesmas recusas valem antes do corte, sem travar o formulário.
  it("o arquivo sem a autorização marcada é recusado antes do corte, sem reunião nem formulário travado", async () => {
    abrir();
    fireEvent.change(document.querySelector<HTMLInputElement>("input[type='file']")!, { target: { files: [arquivoMp3()] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Marque a caixa de autorização antes de enviar o arquivo."));
    expect(duble.cortar).not.toHaveBeenCalled();
    expect(iniciarGravacao()).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox")).not.toBeDisabled();
    expect(sessaoOcupada()).toBe(false);
  });

  it("a reunião da agenda (Gravar agora) fica ligada à reunião que o MP3 criou", async () => {
    abrir(`/gravar?agendada=${AGENDADA}`);
    await act(async () => { await Promise.resolve(); });
    enviar(arquivoMp3());
    // O título da reunião da agenda vai com o arquivo (não é pedido antes).
    await waitFor(() => expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ title: "Conversa com a Bia" })));
    await waitFor(() => expect(duble.utils.client.agenda.ligarGravacao.mutate).toHaveBeenCalledWith({ id: AGENDADA, meetingId: VINICOLA }));
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalled());
  });

  it("o pedido do resumo escolhido antes de enviar (H4e) vai com a reunião que o arquivo cria; sem mexer, nada vai", async () => {
    abrir("/gravar");
    fireEvent.click(screen.getByText("Resumo desta reunião", { exact: false }));
    fireEvent.click(screen.getByRole("radio", { name: "Detalhado" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Instruções para a IA (opcional)" }), { target: { value: "Destaque os prazos" } });
    enviar(arquivoMp3());
    await waitFor(() => expect(duble.utils.client.meetings.definirPedidoDoResumo.mutate).toHaveBeenCalledWith({
      meetingId: VINICOLA, pedido: expect.objectContaining({ estilo: "detailed", instrucoes: "Destaque os prazos" }),
    }));
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalled());
  });

  it("sem mexer no pedido do resumo, o arquivo enviado não o manda", async () => {
    abrir("/gravar");
    enviar(arquivoMp3());
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalled());
    expect(duble.utils.client.meetings.definirPedidoDoResumo.mutate).not.toHaveBeenCalled();
  });

  // G14: o ?envioUnico=1, a saída de suporte da G13b, saiu. A URL antiga que
  // ainda o trouxer (um favorito, um link num e-mail) manda o arquivo em partes.
  it("o ?envioUnico=1 de antes não muda nada: o MP3 vai ao corte e sobe em partes, sem o envio único", async () => {
    abrir("/gravar?envioUnico=1");
    // O seletor oferece todos os formatos do corte, e não só os do envio único de antes.
    expect(document.querySelector<HTMLInputElement>("input[type='file']")!.accept.split(",")).toEqual(expect.arrayContaining(["audio/*", "video/mp4", ".flac"]));
    expect(screen.getByText("Áudio ou vídeo (MP3, M4A, MP4, MOV, WAV, OGG, WebM, FLAC, AAC): até 12 horas.")).toBeInTheDocument();
    enviar(arquivoMp3());
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 3 }));
    expect(duble.cortar).toHaveBeenCalled();
    expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ origem: "arquivo" }));
  });

  it("o M4A, o vídeo e os outros formatos também vão ao corte, e cada parte sobe no tipo que o corte diz (H9b e H9c)", async () => {
    // Um corte de duas partes em MP4 fragmentado: os bytes novos (o começo de cada parte) e os trechos do arquivo.
    const arquivo = new File([Uint8Array.from({ length: 64 }, (_v, i) => i)], "reuniao.mov", { type: "video/quicktime" });
    const corte: CorteDoArquivo = {
      ok: true, formato: "mp4", mimeType: "audio/mp4", duracaoMs: 1500,
      partes: [
        { novos: Uint8Array.from([0xa1, 0xa2]), ordem: Float64Array.from([0, 0, 2, 1, 10, 20]), bytes: 12, duracaoMs: 1000 },
        { novos: Uint8Array.from([0xb1]), ordem: Float64Array.from([0, 0, 1, 1, 20, 24]), bytes: 5, duracaoMs: 500 },
      ],
    };
    duble.cortar.mockResolvedValue(corte);
    encerrarGravacao().mockResolvedValue({ partes: 2 });
    abrir();
    enviar(arquivo);
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 2 }));
    expect(duble.cortar).toHaveBeenCalledWith(arquivo, expect.anything());
    expect(duble.enviarParte.mock.calls.map(c => [c[1], c[3]])).toEqual([[0, "audio/mp4"], [1, "audio/mp4"]]);
    const bytes = async (blob: Blob) => Array.from(new Uint8Array(await blob.arrayBuffer()));
    expect(await bytes(duble.enviarParte.mock.calls[0][2] as Blob)).toEqual([0xa1, 0xa2, ...Array.from({ length: 10 }, (_v, i) => 10 + i)]);
    expect(await bytes(duble.enviarParte.mock.calls[1][2] as Blob)).toEqual([0xb1, 20, 21, 22, 23]);
  });

  it("o arquivo curto de um formato que o corte não lê (o Vorbis no WebM) vai inteiro, como uma parte só, pela rota das partes (G14, parte 2)", async () => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", formato: "webm", detalhe: "Vorbis (WebM)" });
    duble.duracao.mockResolvedValue(301);
    encerrarGravacao().mockResolvedValue({ partes: 1 });
    const arquivo = new File(["som do webm"], "reuniao.webm", { type: "audio/webm" });
    abrir();
    enviar(arquivo);
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 1 }));
    // A reunião nasce com a origem do arquivo: sem ela, ficava fora do filtro "Importadas" (H7d).
    expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ origem: "arquivo" }));
    expect(duble.enviarParte.mock.calls.map(c => [c[0], c[1], c[3]])).toEqual([[VINICOLA, 0, "audio/webm"]]);
    expect(await (duble.enviarParte.mock.calls[0][2] as Blob).text()).toBe("som do webm");
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("o arquivo curto que o corte não lê e cuja duração o navegador não lê (o ALAC no Chrome) vai do mesmo jeito: o servidor mede nos bytes", async () => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", formato: "mp4", detalhe: "ALAC" });
    duble.duracao.mockResolvedValue(null);
    encerrarGravacao().mockResolvedValue({ partes: 1 });
    abrir();
    enviar(new File(["som"], "memo.m4a", { type: "audio/x-m4a" }));
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 1 }));
    expect(duble.enviarParte.mock.calls.map(c => [c[1], c[3]])).toEqual([[0, "audio/mp4"]]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  // Revisão do pacote 4b: o recuo trocava o motivo certo (o codec) pelo do
  // envio (o tempo), que a dica da tela não promete para esse formato.
  it("o arquivo de um formato que o corte não lê, com mais de 12 minutos: o aviso do formato, sem reunião", async () => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", formato: "webm", detalhe: "Vorbis (WebM)" });
    duble.duracao.mockResolvedValue(721);
    abrir();
    enviar(new File(["som"], "reuniao.webm", { type: "audio/webm" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Este arquivo usa Vorbis (WebM), que a Marquesa Global Match ainda não lê. Converta-o para MP3 ou M4A e envie de novo."));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(iniciarGravacao()).not.toHaveBeenCalled();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  // O Ogg encadeado (duas gravações emendadas) não tem um nome de formato: o aviso era "Este arquivo usa ?".
  it("o arquivo sem suporte e sem o nome do formato (o Ogg encadeado, acima dos 16 MB de uma parte): o aviso próprio, sem '?'", async () => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", formato: "ogg" });
    abrir();
    enviar(new File([new Uint8Array(17 * 1024 * 1024)], "conversa.ogg", { type: "audio/ogg" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Este arquivo junta mais de uma gravação ou traz um áudio que a Marquesa Global Match ainda não lê. Converta-o para MP3 ou M4A e envie de novo."));
    expect(vi.mocked(toast.error).mock.calls.flat().join(" ")).not.toContain("?");
    expect(iniciarGravacao()).not.toHaveBeenCalled();
  });

  it.each([
    ["acima dos 16 MB de uma parte (o ALAC do Gravador do iPhone)", new File([new Uint8Array(17 * 1024 * 1024)], "memo.m4a", { type: "audio/x-m4a" }), "mp4", "ALAC"],
    ["num contêiner que o corte não lê (o AVI)", new File(["x"], "reuniao.avi", { type: "video/x-msvideo" }), undefined, "AVI"],
  ] as const)("o arquivo sem suporte %s recebe o aviso com o formato, sem reunião", async (_caso, arquivo, conteiner, formato) => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", ...(conteiner ? { formato: conteiner } : {}), detalhe: formato });
    abrir();
    enviar(arquivo);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(`Este arquivo usa ${formato}, que a Marquesa Global Match ainda não lê. Converta-o para MP3 ou M4A e envie de novo.`));
    expect(iniciarGravacao()).not.toHaveBeenCalled();
  });
});

/**
 * A revisão do pacote 4a: a parte que não chega vai de novo antes da seguinte
 * (o arquivo é a cópia), o fim que falha não convida a mandar o arquivo de
 * novo, a sessão só acaba no Sair, a tela fica acesa durante o envio, e sair
 * de Reuniões no meio não para nem esconde o envio.
 */
describe("Reuniões — o MP3 em partes quando algo falha no meio (revisão do pacote 4a)", () => {
  const FINS = "wrw:fins-de-gravacao-pendentes";
  const SEM_COPIA = "Não foi possível guardar uma cópia da gravação neste aparelho. O envio continua e, se a internet cair, tenta de novo sozinho. Fique nesta tela até o envio terminar: sair dela ou da conta antes disso perde o trecho que ainda não subiu.";

  it("a parte que não sobe vai de novo, lida do arquivo, antes de a seguinte entrar, mesmo sem a cópia no aparelho; o fim vai com as 3 partes", async () => {
    duble.guardarParte.mockRejectedValue(new Error("QuotaExceededError"));
    duble.enviarParte.mockResolvedValueOnce({ tipo: "passageira" });
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("A conexão falhou. Tentando enviar de novo a parte 1 de 3…")).toBeInTheDocument();
    expect(toast.warning).toHaveBeenCalledWith(SEM_COPIA, expect.anything());
    // A parte 2 não entra enquanto a 1 não chegou: nada vai para o aparelho, nem para o servidor.
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(duble.enviarParte.mock.calls.map(c => c[1])).toEqual([0]);
    expect(screen.getByRole("button", { name: /Cancelar envio/ })).toBeEnabled();
    // A conexão voltou.
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 3 }));
    expect(duble.enviarParte.mock.calls.map(c => c[1])).toEqual([0, 0, 1, 2]);
    const bytes = async (indice: number) => new Uint8Array(await (duble.enviarParte.mock.calls[indice][2] as Blob).arrayBuffer());
    expect(await bytes(1)).toEqual(await bytes(0));
    // Sem a cópia no aparelho, o aviso dela sai uma vez; o arquivo inteiro chegou mesmo assim.
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
  });

  it("o fim que falha por rede depois de todas as partes: sem o aviso de envio que falhou; o aviso diz que o app termina sozinho, a tela vai ao detalhe e o formulário volta limpo", async () => {
    encerrarGravacao().mockRejectedValue(new TypeError("Failed to fetch"));
    abrir();
    enviar(arquivoMp3());
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(
      "O arquivo foi enviado, mas a confirmação do fim do envio ficou pendente. O app tenta de novo sozinho: não envie o arquivo outra vez.",
      expect.objectContaining({ duration: Infinity, closeButton: true }),
    ));
    expect(toast.error).not.toHaveBeenCalled();
    // O fim ficou guardado, com a conta, e a retomada o declara.
    expect(JSON.parse(localStorage.getItem(FINS)!)).toEqual({ [VINICOLA]: { partes: 3, dona: "dona-1" } });
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    expect(duble.utils.meetings.list.invalidate).toHaveBeenCalled();
    // De volta ao gravador: o formulário está limpo, e o arquivo não volta a parecer "por enviar".
    act(() => { window.history.pushState(null, "", "/gravar"); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(await screen.findByRole("checkbox")).not.toBeChecked();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("o cache da conta que sai da memória no meio (getData sem nada, e não o null do Sair) não para o envio", async () => {
    const subir = partesPresas();
    duble.utils.auth.me.fetch.mockResolvedValue({ openId: "dona-1" });
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    // Cinco minutos sem nenhuma tela observando o auth.me: o React Query o tira do cache.
    duble.utils.auth.me.getData.mockReturnValue(undefined);
    await subir();
    await subir();
    await subir();
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 3 }));
    expect(duble.enviarParte).toHaveBeenCalledTimes(3);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("o Sair (o cache da conta em null) para o envio sem mandar o resto", async () => {
    const subir = partesPresas();
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    duble.utils.auth.me.getData.mockReturnValue(null);
    await subir();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(encerrarGravacao()).not.toHaveBeenCalled();
  });

  it("o servidor que responde que a sessão venceu (401) para o envio, com o aviso", async () => {
    duble.enviarParte.mockResolvedValueOnce({ tipo: "sem-sessao" });
    abrir();
    enviar(arquivoMp3());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O envio do arquivo parou porque a sessão terminou. Entre de novo, exclua da lista a reunião que ficou incompleta e envie o arquivo outra vez."));
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(encerrarGravacao()).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
  });

  it("a reunião excluída em outro aparelho no meio do envio: o aviso da recusa, e o resto do arquivo não sobe", async () => {
    duble.enviarParte.mockResolvedValueOnce({ tipo: "recusada", codigo: "SEM_REUNIAO" });
    abrir();
    enviar(arquivoMp3());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Um trecho da gravação não foi guardado: a reunião foi excluída ou já não recebe áudio.", expect.anything()));
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(encerrarGravacao()).not.toHaveBeenCalled();
    expect(duble.utils.meetings.list.invalidate).toHaveBeenCalled();
  });

  it("a tela fica acesa enquanto o arquivo sobe (Wake Lock) e é solta no fim; com ela garantida, no computador, só a dica de manter o app aberto", async () => {
    const sentinela = { released: false, release: vi.fn(async () => { sentinela.released = true; }) };
    const pedir = vi.fn(async () => sentinela);
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: pedir } });
    const subir = partesPresas();
    abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    await waitFor(() => expect(pedir).toHaveBeenCalledWith("screen"));
    expect(screen.getByText("Mantenha o app aberto até o envio terminar.")).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(sentinela.release).not.toHaveBeenCalled();
    await subir();
    await subir();
    await subir();
    await waitFor(() => expect(sentinela.release).toHaveBeenCalled());
    expect(pedir).toHaveBeenCalledTimes(1);
  });

  it("no iPhone, mesmo com a tela acesa garantida, o aviso de manter a tela aberta durante o envio", async () => {
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => ({ released: false, release: async () => {} }) } });
    const agente = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    try {
      const subir = partesPresas();
      abrir();
      enviar(arquivoMp3());
      expect(await screen.findByRole("note")).toHaveTextContent("se a tela apagar ou você trocar de app, o envio para até você voltar");
      // O envio termina: a sessão não fica ocupada para o teste seguinte.
      await subir();
      await subir();
      await subir();
      await waitFor(() => expect(sessaoOcupada()).toBe(false));
    } finally {
      agente.mockRestore();
    }
  });

  it("sair de Reuniões no meio não para o envio: as partes seguintes sobem, o fim é declarado com o total, a URL não muda e a sessão fica ocupada até o fim", async () => {
    const subir = partesPresas();
    const pagina = abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    pagina.unmount();
    expect(sessaoOcupada()).toBe(true);
    await subir();
    await subir();
    expect(sessaoOcupada()).toBe(true);
    await subir();
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 3 }));
    expect(duble.enviarParte.mock.calls.map(c => c[1])).toEqual([0, 1, 2]);
    expect(excluir()).not.toHaveBeenCalled();
    // Quem saiu não é levada ao detalhe.
    expect(window.location.pathname).toBe("/gravar");
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("voltar a Reuniões no meio: a tela nova mostra o andamento e o Cancelar da mesma importação, sem deixar mandar o arquivo de novo, e o Cancelar exclui a reunião dela", async () => {
    const subir = partesPresas();
    const pagina = abrir();
    enviar(arquivoMp3());
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    pagina.unmount();
    abrir();
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Enviar áudio ou vídeo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Iniciar gravação/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Cancelar envio/ }));
    expect(await screen.findByText("Cancelando o envio…")).toBeInTheDocument();
    await subir();
    await waitFor(() => expect(excluir()).toHaveBeenCalledWith({ meetingId: VINICOLA }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Envio cancelado. Nada deste arquivo ficou na Marquesa Global Match."));
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(iniciarGravacao()).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: /Enviar áudio ou vídeo/ })).toBeInTheDocument());
  });
});

/**
 * O recuo do corte pela rota das partes (G14, parte 2): o arquivo curto (até 16
 * MB, e até 12 min quando o navegador lê a duração) de um formato que o corte
 * reconhece mas não lê vai inteiro, como uma parte só, pelo caminho da
 * importação em partes. O servidor converte em MP3 o codec que o Gemini não
 * lista; o que ele não lê volta como a recusa da parte, traduzida.
 */
describe("Reuniões — o recuo do corte pela rota das partes (G14, parte 2)", () => {
  /** O ALAC do Gravador do iPhone: o corte reconhece o M4A e não lê o áudio. */
  const alac = () => new File(["som do alac"], "memo.m4a", { type: "audio/x-m4a" });

  beforeEach(() => {
    duble.cortar.mockResolvedValue({ ok: false, codigo: "SEM_SUPORTE", formato: "mp4", detalhe: "ALAC" });
    encerrarGravacao().mockResolvedValue({ partes: 1 });
  });

  it("o arquivo inteiro é a parte 0, em audio/mp4, com os bytes do arquivo; a reunião nasce do arquivo e o fim leva ao detalhe", async () => {
    abrir();
    enviar(alac());
    await waitFor(() => expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ title: TITULO_PADRAO, consentGranted: true, origem: "arquivo" })));
    await waitFor(() => expect(encerrarGravacao()).toHaveBeenCalledWith({ meetingId: VINICOLA, partes: 1 }));
    expect(duble.enviarParte).toHaveBeenCalledTimes(1);
    expect(duble.enviarParte.mock.calls[0][3]).toBe("audio/mp4");
    expect(await (duble.enviarParte.mock.calls[0][2] as Blob).text()).toBe("som do alac");
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("o servidor não lê a parte (FORMATO): o aviso traduzido da recusa, e o envio termina", async () => {
    duble.enviarParte.mockResolvedValueOnce({ tipo: "recusada", codigo: "FORMATO" });
    abrir();
    enviar(alac());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t("meetings.partRejectedUnreadable"), expect.anything()));
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });

  it("com o banco fora do ar ao criar a reunião, o aviso sai no idioma da tela, e não na frase do servidor em português", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    try {
      iniciarGravacao().mockRejectedValue(new Error(MENSAGEM_BANCO_INDISPONIVEL));
      abrir();
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.change(document.querySelector<HTMLInputElement>("input[type='file']")!, { target: { files: [alac()] } });
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t("errors.databaseUnavailable")));
      expect(i18n.t("errors.databaseUnavailable")).not.toBe(MENSAGEM_BANCO_INDISPONIVEL);
      expect(duble.enviarParte).not.toHaveBeenCalled();
    } finally {
      cleanup();
      await act(async () => { await i18n.changeLanguage("pt-BR"); });
    }
  });
});

/**
 * O "Enviar arquivo" da lista (27/11/2026): a janela está em
 * components/EnviarArquivo.test.tsx. Aqui, o que a página faz com o arquivo: o
 * mesmo envio em partes, no gravador, sem herdar nada de uma ida anterior a ele
 * (as três rotas de Reuniões são a mesma instância da página).
 */
describe("Reuniões — Enviar arquivo, a partir da lista", () => {
  function escolherNaLista(idioma?: string) {
    fireEvent.click(screen.getByRole("button", { name: "Enviar arquivo" }));
    if (idioma) fireEvent.change(screen.getByLabelText("Idioma falado no arquivo"), { target: { value: idioma } });
    fireEvent.change(screen.getByTestId("entrada-do-arquivo"), { target: { files: [arquivoMp3()] } });
    fireEvent.click(screen.getByRole("checkbox"));
  }
  const ir = (caminho: string) => act(async () => { window.history.pushState(null, "", caminho); });

  it("fica antes do vídeo do YouTube e da Nova reunião", () => {
    abrir("/meetings");
    const enviarArquivo = screen.getByRole("button", { name: "Enviar arquivo" });
    const youtube = screen.getByRole("button", { name: "Resumir vídeo do YouTube" });
    const nova = screen.getByRole("button", { name: "Nova reunião" });
    expect(enviarArquivo.compareDocumentPosition(youtube) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(youtube.compareDocumentPosition(nova) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("registra o aceite, vai ao gravador com o andamento e o Cancelar, usa o idioma escolhido, e o fim leva ao detalhe", async () => {
    const aceitar = vi.spyOn(duble.utils.client.meetings.aceitarAvisoDeGravacao, "mutate");
    const subir = partesPresas();
    abrir("/meetings");
    escolherNaLista("es");
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(window.location.pathname).toBe("/gravar");
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancelar envio/ })).toBeEnabled();
    expect(aceitar).toHaveBeenCalledTimes(1);
    expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ title: TITULO_PADRAO, language: "es", origem: "arquivo" }));
    expect(screen.getByLabelText("Idioma da reunião")).toHaveValue("es");
    await subir();
    await subir();
    await subir();
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    expect(iniciarGravacao()).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
    aceitar.mockRestore();
  });

  it("não herda da ida anterior ao gravador a reunião da agenda, o título dela nem o pedido do resumo", async () => {
    abrir(`/gravar?agendada=${AGENDADA}`);
    await act(async () => { await Promise.resolve(); });
    // A faixa da agenda carregou (o título dela já vale), e há um pedido do resumo escolhido.
    expect(screen.getByRole("note")).toHaveTextContent(/20/);
    fireEvent.click(screen.getByText("Resumo desta reunião", { exact: false }));
    fireEvent.click(screen.getByRole("radio", { name: "Detalhado" }));
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(window.location.pathname).toBe("/meetings");
    escolherNaLista();
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/meetings/${VINICOLA}`));
    expect(iniciarGravacao()).toHaveBeenCalledWith(expect.objectContaining({ title: TITULO_PADRAO }));
    expect(duble.utils.client.agenda.ligarGravacao.mutate).not.toHaveBeenCalled();
    expect(duble.utils.client.meetings.definirPedidoDoResumo.mutate).not.toHaveBeenCalled();
  });

  it("enquanto o aceite é registrado, o gravador fica travado: nem outro arquivo nem uma gravação começam", async () => {
    let responder = () => {};
    const aceitar = vi.spyOn(duble.utils.client.meetings.aceitarAvisoDeGravacao, "mutate")
      .mockImplementation(() => new Promise(resolver => { responder = () => resolver({ versao: "2026-11-26", aceitoEm: 1 }); }));
    const subir = partesPresas();
    abrir("/meetings");
    escolherNaLista();
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(screen.getByRole("button", { name: /Iniciar gravação/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Enviar áudio ou vídeo/ })).toBeDisabled();
    expect(screen.getByRole("checkbox")).toBeChecked();
    // O arquivo que chegar ao campo mesmo assim (o seletor já aberto) não entra.
    fireEvent.change(document.querySelector<HTMLInputElement>("input[type='file']")!, { target: { files: [arquivoMp3("outro.mp3")] } });
    await act(async () => { responder(); });
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    expect(aceitar).toHaveBeenCalledTimes(1);
    expect(iniciarGravacao()).toHaveBeenCalledTimes(1);
    await subir();
    await subir();
    await subir();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
    aceitar.mockRestore();
  });

  it("se o aceite não pôde ser registrado, nada é enviado, e o gravador volta livre para tentar de novo", async () => {
    const aceitar = vi.spyOn(duble.utils.client.meetings.aceitarAvisoDeGravacao, "mutate").mockRejectedValue(new TypeError("Failed to fetch"));
    abrir("/meetings");
    escolherNaLista();
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(duble.cortar).not.toHaveBeenCalled();
    expect(iniciarGravacao()).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: /Enviar áudio ou vídeo/ })).toBeEnabled());
    expect(sessaoOcupada()).toBe(false);
    aceitar.mockRestore();
  });

  it("com um arquivo em envio, o botão da lista leva de volta ao andamento, sem começar outro", async () => {
    const subir = partesPresas();
    abrir("/meetings");
    escolherNaLista();
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    await ir("/meetings");
    fireEvent.click(await screen.findByRole("button", { name: "Acompanhar envio" }));
    expect(window.location.pathname).toBe("/gravar");
    expect(screen.getByText("Enviando o arquivo: parte 1 de 3")).toBeInTheDocument();
    expect(iniciarGravacao()).toHaveBeenCalledTimes(1);
    await subir();
    await subir();
    await subir();
    await waitFor(() => expect(sessaoOcupada()).toBe(false));
  });
});
