import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O menu nos TRÊS ramos da tela de Reuniões (pedido do Rosber, 14/09: "o ideal é
 * que o menu fique sempre visível na página").
 *
 * A rota /meetings é isenta do cabeçalho global (App.tsx, `cabecalhoProprio`)
 * porque a página monta o seu — mas ela montava só no ramo da LISTA. Quem
 * clicava em "Nova reunião" ou abria uma reunião ficava sem menu nenhum, e o
 * único caminho de volta era o "voltar" de dentro do cartão.
 *
 * O invariante de rota (client/src/App.cabecalho-de-todas-as-telas.test.ts) lê o
 * arquivo; aqui a tela é renderizada de verdade e o cabeçalho é contado ramo a
 * ramo — uma vez, nunca zero, nunca dois.
 */

// vi.mock é içado para o topo do arquivo: o que a fábrica usa nasce em vi.hoisted.
const duble = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  pendencias: vi.fn(),
  resumoGuardado: vi.fn(),
  mutacao: () => ({ useMutation: () => ({ mutate: () => {}, mutateAsync: async () => {}, isPending: false }) }),
  // O MESMO objeto a cada render, como o useUtils do tRPC. A gravação em partes,
  // o padrão desde a G13b, retoma o que ficou no aparelho ao montar a página:
  // lê a conta e fala com o servidor por aqui.
  utils: {
    meetings: { avisoDeGravacao: { invalidate: async () => undefined }, list: { invalidate: vi.fn() }, pastas: { invalidate: vi.fn() }, lixeira: { invalidate: vi.fn() }, get: { invalidate: vi.fn(), setData: vi.fn() }, resumoGuardado: { invalidate: vi.fn() } },
    reuniaoAberta: { resumoGuardado: { invalidate: vi.fn() } },
    networkInteligente: { pendencias: { reset: vi.fn() } },
    auth: { me: { getData: () => ({ openId: "dona-1" }), fetch: vi.fn() } },
    client: { meetings: { aceitarAvisoDeGravacao: { mutate: async () => ({ versao: "2026-11-24", aceitoEm: 1 }) }, iniciarGravacao: { mutate: vi.fn() }, encerrarGravacao: { mutate: vi.fn() }, delete: { mutate: vi.fn() }, // G15a: a transcrição durante a gravação, sem nenhuma parte pronta (função comum: o mockReset do projeto client zeraria um vi.fn).
        transcricaoDaGravacao: { query: async () => ({ status: "recording", emPartes: true, agora: Date.now(), partes: [], falas: [], nomes: {} }) } } },
  },
}));

// O AppHeader de verdade lê sessão e notificações pelo tRPC; aqui ele vira uma
// marca, e o que se prova é que a página o MONTA em cada ramo.
vi.mock("@/components/sala/SalaNaReuniao", () => ({ SalaNaReuniao: ({ meetingId }: { meetingId: string }) => <div data-testid="sala-na-reuniao" data-reuniao={meetingId}/> }));
vi.mock("@/components/AppHeader", () => ({
  AppHeader: ({ title }: { title?: string }) => <nav data-testid="cabecalho">{title}</nav>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    // As equipes da conta e os convites (R2): nenhuma, nesta tela.
    equipes: { minhas: { useQuery: () => ({ data: { equipes: [], convites: [] } }) }, responderConvite: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
    useUtils: () => duble.utils,
    meetings: {
      // Gravar com um toque: o aviso de gravação ainda não aceito na conta (a caixa aparece).
      avisoDeGravacao: { useQuery: () => ({ data: { versaoVigente: "2026-11-24", aceitoEm: null } }) }, atualizarDetalhes: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
      // H4e: os modelos da dona (vazio) e a pergunta do tamanho.
      modelosDeResumo: { useQuery: () => ({ data: undefined, isError: false, error: null }) },
      responderTamanhoDoResumo: { useMutation: () => ({ mutate: () => undefined, isPending: false, isError: false, error: null }) },
      list: { useQuery: () => duble.list() },
      get: { useQuery: () => duble.get() },
      decideEntity: duble.mutacao(),
      decideContactSuggestion: duble.mutacao(),
      translateTranscript: duble.mutacao(),
      delete: duble.mutacao(),
      // As pastas e a lixeira (H7d): a lista lê as pastas, e o "Excluir" do detalhe manda para a lixeira.
      pastas: { useQuery: () => ({ data: [], isLoading: false, isSuccess: true, isError: false, error: null, refetch: () => undefined }) },
      // As reuniões compartilhadas com a conta e os convites (R1b): nenhum, nesta tela.
      compartilhadasComigo: { useQuery: () => ({ data: { reunioes: [], convites: [] } }) },
      responderConviteDeConexao: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      mandarParaALixeira: duble.mutacao(),
      reprocess: duble.mutacao(),
      // O vídeo do YouTube (H13): o botão da lista e o "Tentar de novo" do detalhe.
      resumirVideoDoYoutube: duble.mutacao(),
      refazerVideoDoYoutube: duble.mutacao(),
      resumoGuardado: { useQuery: () => duble.resumoGuardado() },
      // R1a: as datas das consultas da administração (nenhuma).
      consultasDaAdministracao: { useQuery: () => ({ data: [], isError: false, error: null, refetch: () => undefined }) },
      // N5: a linha "Conexões geradas por esta reunião" (sem conexões, não aparece).
      conexoes: { useQuery: () => ({ data: undefined }) },
      pedirResumo: duble.mutacao(),
      decidirItemDoResumo: duble.mutacao(),
      // O grupo voz: baixar o áudio do resumo (H19b) e o complemento pela busca (H4i).
      audioDoResumo: duble.mutacao(),
      pedirComplemento: duble.mutacao(),
      decidirComplemento: duble.mutacao(),
      confirmarItensDoResumo: duble.mutacao(),
      marcarAcaoFeita: duble.mutacao(),
      traduzirResumo: duble.mutacao(),
      perguntar: duble.mutacao(),
      perguntarDuranteAGravacao: duble.mutacao(),
      rascunharEmailDeRetorno: duble.mutacao(),
      ligarLinkAberto: duble.mutacao(),
      desligarLinkAberto: duble.mutacao(),
      // A senha e o áudio do link ligado (H23).
      novaSenhaDoLink: duble.mutacao(),
      tirarSenhaDoLink: duble.mutacao(),
      mudarAudioDoLink: duble.mutacao(),
    },
    reuniaoAberta: { pedirResumo: duble.mutacao(), perguntar: duble.mutacao(), traduzirResumo: duble.mutacao() },
    // O "Tentar de novo" do evento da próxima ação que ficou na Google Agenda (H5c): o resumo guardado o monta.
    proximasAcoes: { tirarDaGoogle: duble.mutacao() },
    networkInteligente: { pendencias: { useQuery: () => duble.pendencias() } },
  },
}));

import Meetings from "./Meetings";

const REUNIAO = { id: "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b", title: "Reunião com a vinícola", status: "ready", processingError: null, createdAt: Date.UTC(2026, 8, 4, 12), updatedAt: Date.UTC(2026, 8, 4, 12) };

const cabecalhos = () => screen.queryAllByTestId("cabecalho");

beforeEach(() => {
  duble.list.mockReturnValue({ data: [REUNIAO], isLoading: false, isError: false, error: null, refetch: vi.fn() });
  duble.get.mockReturnValue({
    data: { meeting: REUNIAO, transcript: null, entities: [], suggestions: [], recording: null, recordingExpired: false },
    isLoading: false, isError: false, error: null, refetch: vi.fn(),
  });
  duble.pendencias.mockReturnValue({ data: [], isLoading: false, isError: false, error: null, refetch: vi.fn() });
  // O resumo guardado da reunião (H4c): sem resumo, salvo o teste que diz outro.
  duble.resumoGuardado.mockReturnValue({ data: { estado: "sem_resumo", emoji: null, idioma: null, erro: null, itens: [] }, isLoading: false, isError: false, error: null, refetch: vi.fn() });
  // A URL escolhe o ramo; o setup limpa só o state do histórico.
  window.history.replaceState(null, "", "/meetings");
});

describe("Reuniões — o menu fica visível nos três ramos", () => {
  it("na lista", () => {
    render(<Meetings />);
    expect(screen.getByText("Assistente de Reuniões")).toBeInTheDocument();
    expect(cabecalhos()).toHaveLength(1);
    expect(cabecalhos()[0]).toHaveTextContent("Reuniões");
  });

  it("em 'nova reunião' — o ramo que ficava sem menu", () => {
    render(<Meetings />);
    fireEvent.click(screen.getByRole("button", { name: /Nova reunião/ }));

    expect(screen.getByRole("heading", { name: "Registre uma conversa estratégica" })).toBeInTheDocument();
    expect(cabecalhos(), "gravando uma reunião, a pessoa ficava sem menu").toHaveLength(1);
  });

  it("no detalhe da reunião — o outro ramo que ficava sem menu", () => {
    render(<Meetings />);
    fireEvent.click(screen.getByRole("button", { name: /Reunião com a vinícola/ }));

    expect(screen.getByRole("heading", { name: "Reunião com a vinícola" })).toBeInTheDocument();
    expect(cabecalhos(), "no detalhe, a pessoa ficava sem menu").toHaveLength(1);
  });

  it("no detalhe que ainda carrega e no que falhou de consultar", () => {
    // Os ramos internos do detalhe (spinner e erro) ficam debaixo do cabeçalho
    // da página: ele é montado antes da escolha do ramo, não dentro dela.
    duble.get.mockReturnValue({ data: undefined, isLoading: true, isError: false, error: null, refetch: vi.fn() });
    const { unmount } = render(<Meetings />);
    fireEvent.click(screen.getByRole("button", { name: /Reunião com a vinícola/ }));
    expect(cabecalhos()).toHaveLength(1);
    unmount();
    // O clique deixou a URL no detalhe: a segunda montagem volta a partir da lista.
    window.history.replaceState(null, "", "/meetings");

    duble.get.mockReturnValue({
      data: undefined, isLoading: false, isError: true,
      error: { message: "Banco de dados indisponível. Tente de novo em instantes.", data: { code: "INTERNAL_SERVER_ERROR" } },
      refetch: vi.fn(),
    });
    render(<Meetings />);
    fireEvent.click(screen.getByRole("button", { name: /Reunião com a vinícola/ }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(cabecalhos()).toHaveLength(1);
  });

  it("a lista em erro também mantém o menu", () => {
    duble.list.mockReturnValue({
      data: undefined, isLoading: false, isError: true,
      error: { message: "Banco de dados indisponível. Tente de novo em instantes.", data: { code: "INTERNAL_SERVER_ERROR" } },
      refetch: vi.fn(),
    });
    render(<Meetings />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(cabecalhos()).toHaveLength(1);
  });

  it("ir e voltar entre os ramos não duplica nem perde o cabeçalho", () => {
    render(<Meetings />);
    fireEvent.click(screen.getByRole("button", { name: /Nova reunião/ }));
    expect(cabecalhos()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(cabecalhos()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Reunião com a vinícola/ }));
    expect(cabecalhos()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Todas as reuniões/ }));
    expect(cabecalhos()).toHaveLength(1);
    expect(screen.getByText("Assistente de Reuniões")).toBeInTheDocument();
  });
});
