import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Check, CircleAlert, Clock3, Files, FileText, Link2, Loader2, Mic, MicOff, Network, Pause, Play, Plus, RefreshCw, ScanText, Square, Trash2, UserRound, Users, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { LANGUAGES } from "@/i18n";
import { AppHeader } from "@/components/AppHeader";
import { ConsultasDaAdministracao } from "@/components/ConsultasDaAdministracao";
import { ErroDeConsulta } from "@/components/ErroDeConsulta";
import { causaDaFalhaDoDocumento, mensagemDaRecusaDaParte, traduzirMensagemDoServidor } from "@/lib/mensagem-de-erro";
import { DocumentoParaResumir } from "@/components/DocumentoParaResumir";
import { PaginasDoDocumento } from "@/components/PaginasDoDocumento";
import { TextoDoDocumento } from "@/components/TextoDoDocumento";
import { ehReuniaoDeDocumento, falhaDoDocumentoSeRepete, paginasDoDocumento } from "@shared/documento-da-reuniao";
import { PessoaSugeridaNaReuniao } from "@/components/PessoaSugeridaNaReuniao";
import { VincularAContato } from "@/components/VincularAContato";
import { ConexoesGeradasPelaReuniao } from "@/components/ConexoesDaReuniao";
import { PergunteAReuniao } from "@/components/ReuniaoComIA";
import { ResumoGuardado } from "@/components/ResumoGuardado";
import { AnexosDoResumo } from "@/components/AnexosDoResumo";
import { MapaMentalDaReuniao } from "@/components/MapaMental";
import { EmailDeRetorno, useGuardaDoEmailDeRetorno } from "@/components/EmailDeRetorno";
import { CompartilharReuniao } from "@/components/CompartilharReuniao";
import { ParticipantesDaReuniao } from "@/components/ParticipantesDaReuniao";
import { CompartilhadasComigo } from "@/components/CompartilhadasComigo";
import { EquipesComigo } from "@/components/EquipesComigo";
import { falasComJuntadas, nomesComJuntadas } from "@shared/vozes-no-texto";
import { ResumoPorEmail } from "@/components/ResumoPorEmail";
import { ExportarReuniao, nomeDoArquivo } from "@/components/ExportarReuniao";
import { BaixarAudioDaReuniao } from "@/components/BaixarAudioDaReuniao";
import { DicaDeInstalacao } from "@/components/DicaDeInstalacao";
import type { ControleDoPlayer } from "@/components/PlayerDasPartes";
import { BarraDoPlayer, ESPACO_DA_BARRA_DO_PLAYER } from "@/components/BarraDoPlayer";
import { mmss, segmentosValidos, TranscricaoPorFalante } from "@/components/TranscricaoPorFalante";
import { primeiraFalaComOTermo } from "@shared/busca-de-reunioes";
import { AvisoDeResumoDeOutraVersao, BarraDaEdicao, AvisoDoResumoSendoRefeito, EDICAO_VAZIA, EditorDoTextoCorrido, useEdicaoDaTranscricao } from "@/components/EditarTranscricao";
import { AvisoDeTraducao } from "@/components/AvisoDeTraducao";
import { AvisoDeHoraDeGravacao, ID_DO_AVISO_PAROU_SOZINHA } from "@/components/AvisoDeHoraDeGravacao";
import { AvisoSemMicrofone } from "@/components/AvisoSemMicrofone";
import { TranscricaoDuranteAGravacao } from "@/components/TranscricaoDuranteAGravacao";
import { LegendaAoVivo } from "@/components/LegendaAoVivo";
import { BolhaDaVoz } from "@/components/BolhaDaVoz";
import { prepararContextoNoToque } from "@/lib/medidor-da-voz";
import { ID_DO_AVISO_DO_DESCARTE_PENDENTE } from "@/components/RetomadaDosDescartes";
import { ID_DO_AVISO_DA_PARTE_RECUSADA } from "@/components/RetomadaDasPartes";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { segmentarTranscricao, TIPOS_DE_ENTIDADE, type TipoEntidade } from "@/lib/transcricao-destacada";
import { lerDuracaoNoNavegador } from "@/lib/duracao-no-navegador";
import { ESPERA_PELO_MICROFONE_MAXIMA_MS, gravacaoDeAudioSuportada, pausaSuportada, useGravadorDeAudio } from "@/hooks/useGravadorDeAudio";
import { useNovaTentativa } from "@/hooks/useNovaTentativa";
import { useTraducaoDoResumo } from "@/hooks/useTraducaoDoResumo";
import { useTelaAcesa } from "@/hooks/useTelaAcesa";
import { PARTE_SEGUNDOS, useGravacaoEmPartes } from "@/hooks/useGravacaoEmPartes";
import { PedidoAntesDeGravar, type PedidoNaTela } from "@/components/ModeloDoResumo";
import { useImportacaoEmPartes, type AndamentoDaImportacao } from "@/hooks/useImportacaoEmPartes";
import { ImportacaoEmAndamento } from "@/components/ImportacaoEmAndamento";
import type { CodigoDaRecusaDoCorte, FormatoDoArquivo, RecusaDoCorte, TipoDaParte } from "@/lib/corte-comum";
import { ocupar } from "@/lib/sessao-ocupada";
import { CODIGO_ERRO_INTERROMPIDO, PARTE_NO_SERVIDOR_BYTES_MAX, PARTE_NO_SERVIDOR_SEGUNDOS_MAX, GRAVACAO_EM_PARTES_SEGUNDOS_MAX, MENSAGEM_AUDIO_GUARDADO_AUSENTE, nomesDosFalantes, TITULO_DA_REUNIAO_MAX, TITULO_DA_REUNIAO_MIN } from "@shared/const";
import { PARAMETRO_DA_AGENDADA, PARAMETRO_DA_LIXEIRA, ROTA_DAS_REUNIOES, ROTA_GRAVAR, rotaDaLixeira, rotaDaReuniao } from "@shared/rotas";
import { podeIrParaALixeira } from "@shared/lixeira-de-reunioes";
import { ReuniaoDaAgendaNoGravador } from "@/components/ReuniaoDaAgendaNoGravador";
import { IDIOMA_DA_REUNIAO_PADRAO, idiomaDaReuniao, idiomaFalado as codigoDoIdiomaFalado, type EscolhaDoIdioma, type IdiomaDaReuniao } from "@shared/idioma-da-reuniao";
import { DicaDoIdiomaDaReuniao, IdiomasDetectados, OpcaoDoIdiomaOriginal, SeletorDoIdiomaDaReuniao } from "@/components/SeletorDoIdiomaDaReuniao";
import { TituloSugerido } from "@/components/TituloSugerido";
import { MENSAGEM_AVISO_DE_GRAVACAO_NAO_ACEITO, VERSAO_VIGENTE_DO_AVISO_DE_GRAVACAO } from "@shared/aviso-de-gravacao";
import { NomearReuniao, tituloPadraoDaGravacao } from "@/components/NomearReuniao";
import { erroDoYoutubeSeRepete, idDoVideoDaReuniao, linkDoYoutubeNoSegundo, VIDEOS_DO_YOUTUBE_POR_DIA } from "@shared/youtube";
import { EnviarArquivo } from "@/components/EnviarArquivo";
import { ResumoDoYoutube } from "@/components/ResumoDoYoutube";
import { ListaDeReunioes } from "@/components/ListaDeReunioes";
import { avisoDaRecusaDaLixeira, ehReuniaoNaLixeira, LixeiraDeReunioes, restaurarComAviso, ReuniaoNaLixeira } from "@/components/LixeiraDeReunioes";
import { DetalhesDaReuniao } from "@/components/DetalhesDaReuniao";
import { etiquetasDaDona } from "@shared/detalhes-da-reuniao";
import { VideoDoYoutube } from "@/components/VideoDoYoutube";
import { fraseDoErroDoYoutube, fraseDoPedidoDoYoutube } from "@/lib/erro-do-youtube";
import { SoNoNavegador } from "@/components/SoNoNavegador";

// O relógio do gravador e a duração da reunião no formato da transcrição: a
// gravação em partes passa de uma hora, e 1 h é 1:00:00, não 60:00.
const formatDuration = mmss;
/** As horas do teto técnico da gravação em partes (12), para os textos. */
const HORAS_DA_GRAVACAO_EM_PARTES = GRAVACAO_EM_PARTES_SEGUNDOS_MAX / 3600;
/**
 * Os arquivos que o seletor oferece: o áudio, o vídeo (MP4, MOV, WebM e MKV, de
 * que só o áudio sai do aparelho), o FLAC e o AAC. Todos vão ao corte, que
 * reconhece o formato pelos bytes e recusa, com o aviso, o que não lê
 * (lib/corte-do-arquivo.ts). Desde a G14 não há outra lista: o ?envioUnico=1,
 * que oferecia só os formatos do envio único, saiu.
 */
const ACEITOS_EM_PARTES = "audio/*,video/mp4,video/quicktime,video/webm,video/x-matroska,.mp3,.m4a,.mp4,.mov,.ogg,.oga,.opus,.wav,.webm,.mkv,.flac,.aac";
/** O id fixo do aviso das 12 h: a gravação seguinte o fecha por ele (toast.dismiss). */
const ID_DO_AVISO_DO_LIMITE = "gravacao-chegou-ao-limite";
/**
 * Os ids fixos dos avisos da gravação em partes que ficam até ser fechados
 * (G13b): a cópia no aparelho que faltou e a gravação encerrada ao sair da
 * tela. Os outros dois vivem com as retomadas de toda a sessão, que também os
 * abrem ou fecham: o da parte recusada (ID_DO_AVISO_DA_PARTE_RECUSADA, em que
 * a recusa seguinte troca o texto, sem empilhar) e o do descarte que não
 * terminou (ID_DO_AVISO_DO_DESCARTE_PENDENTE). A gravação seguinte fecha
 * todos, que falam da anterior.
 */
const ID_DO_AVISO_SEM_COPIA = "gravacao-sem-copia-no-aparelho";
const ID_DO_AVISO_PARTE_PERDIDA = "gravacao-parte-sem-copia-perdida";
const ID_DO_AVISO_ENCERRADA_AO_SAIR = "gravacao-encerrada-ao-sair";
/** O do arquivo em partes que subiu inteiro e cujo fim ficou para a retomada (H9a): o envio seguinte o fecha. */
const ID_DO_AVISO_FIM_PENDENTE = "importacao-com-fim-pendente";
/**
 * O do microfone que caiu e voltou, ou que não voltou a tempo (G17): um id só,
 * para o aviso novo trocar o anterior. A gravação seguinte o fecha.
 */
const ID_DO_AVISO_DO_MICROFONE = "gravacao-microfone";

/*
 * O gravador grava sempre em partes (G13b e G14). O `?envioUnico=1`, a saída de
 * suporte da G13b para o envio único de antes (o áudio inteiro num pedido só,
 * com 10 minutos e 10 MB e a revisão antes de enviar), saiu na G14: a URL que
 * ainda o trouxer grava em partes, como o `?emPartes=1` da G9. A rota do
 * envio único saiu na G14, parte 2: o arquivo de um formato que o corte
 * reconhece e não lê também vai pelas partes (recuoDoCorte, abaixo).
 */

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

// A reunião de documento (H12) recebe um arquivo, e não áudio: o "recebendo" diz isso.
function statusLabel(t: TranslateFn, status: string, documento = false) {
  if (documento && status === "uploading") return t("meetings.document.statusUploading");
  return ({ draft: t("meetings.statusDraft"), recording: t("meetings.statusRecording"), processing: t("meetings.statusProcessing"), ready: t("meetings.statusReady"), failed: t("meetings.statusFailed"), deleted: t("meetings.statusDeleted"), uploading: t("meetings.statusUploading") } as Record<string, string>)[status] ?? status;
}

function statusClass(status: string) {
  return ({ ready: "bg-emerald-400/15 text-emerald-300 border-emerald-400/20", processing: "bg-amber-400/15 text-amber-300 border-amber-400/20", failed: "bg-red-400/15 text-red-300 border-red-400/20" } as Record<string, string>)[status] ?? "bg-white/5 text-white/55 border-white/10";
}

function microphoneErrorMessage(t: TranslateFn, error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return t("meetings.micBlocked");
  if (name === "NotFoundError") return t("meetings.micNotFound");
  if (name === "NotReadableError") return t("meetings.micBusy");
  return t("meetings.micGenericError");
}

// O código tRPC do erro (data.code). Só o erro que o servidor devolveu tem um;
// o da rede, por exemplo, não.
function codigoDoErro(erro: unknown) {
  return (erro as { data?: { code?: string } } | null)?.data?.code;
}

// O código tRPC decide a frase: as mensagens do servidor vêm em português, e a
// tela fala o idioma da dona. Cada ramo chama t() com a chave literal, para o
// teste de chaves usadas conferir que todas existem.
function mensagemDoReprocesso(t: TranslateFn, erro: unknown) {
  switch (codigoDoErro(erro)) {
    case "CONFLICT": return t("meetings.reprocessConflict");
    case "PRECONDITION_FAILED": return t("meetings.reprocessUnavailable");
    case "TOO_MANY_REQUESTS": return t("meetings.reprocessTooMany");
    default: return t("meetings.reprocessError");
  }
}

// NOT_FOUND é definitivo: a reunião foi excluída (em outra aba, pelo app) ou
// não é da dona. Tentar de novo ou continuar consultando não a traz de volta.
function reuniaoNaoExiste(erro: unknown) {
  return codigoDoErro(erro) === "NOT_FOUND";
}

// BAD_REQUEST também é definitivo: o único dado da consulta é o id que veio na
// URL, então ele quer dizer um link cortado ou editado à mão
// (/meetings/8b1f6a2e-3c4d). A mensagem crua do zod é JSON em inglês.
function linkDeReuniaoInvalido(erro: unknown) {
  return codigoDoErro(erro) === "BAD_REQUEST";
}

// Os dois desfechos definitivos da consulta da reunião: reler não muda nenhum.
function erroDefinitivoDaReuniao(erro: unknown) {
  return reuniaoNaoExiste(erro) || linkDeReuniaoInvalido(erro);
}

// O mesmo desfecho do envio chega por dois caminhos: o fim do envio e o detalhe
// aberto, que vê o status mudar (a lista mostra a reunião durante o envio). Com o
// mesmo id, o sonner troca o aviso que já está na tela em vez de empilhar outro.
function avisoDaReuniao(desfecho: "processada" | "falhou", meetingId: string) {
  return { id: `reuniao-${desfecho}-${meetingId}` };
}

// A causa gravada pelo servidor, como a dona a lê. ERRO_INTERROMPIDO é um
// CÓDIGO gravado pela varredura de reuniões presas, não uma frase: o servidor
// não sabe o idioma da dona, então a tradução é aqui. A frase do áudio que
// sumiu do bucket vem em português do servidor e também é traduzida aqui, como
// as frases conhecidas do servidor (o erro de consulta ao banco, por exemplo),
// que também chegam pelo aviso do envio. As demais mensagens vêm em português,
// pensadas para a tela.
function causaDaFalha(t: TranslateFn, processingError: string | null | undefined) {
  if (processingError === CODIGO_ERRO_INTERROMPIDO) return t("meetings.processingInterrupted");
  if (processingError === MENSAGEM_AUDIO_GUARDADO_AUSENTE) return t("meetings.storedAudioMissing");
  // Os códigos da leitura do documento (H12), gravados pelo servidor sem frase.
  const doDocumento = causaDaFalhaDoDocumento(processingError, t);
  if (doDocumento) return doDocumento;
  // Os códigos do vídeo do YouTube (H13): vídeo privado, sem fala, longo demais...
  const doVideo = fraseDoErroDoYoutube(processingError, t);
  if (doVideo) return doVideo;
  return processingError ? traduzirMensagemDoServidor(processingError, t) : null;
}

/** O tipo da parte única do recuo do corte, pelo contêiner que o corte reconheceu nos bytes. */
const TIPO_DO_RECUO: Partial<Record<FormatoDoArquivo, TipoDaParte>> = { mp4: "audio/mp4", webm: "audio/webm", wav: "audio/wav", ogg: "audio/ogg" };

/**
 * O recuo do corte (G14, parte 2): o arquivo que o corte reconhece mas não lê
 * (SEM_SUPORTE, num contêiner conhecido: o ALAC no M4A, o AC-3 e o Vorbis no
 * WebM, o ADPCM no WAV) vai inteiro, como uma parte só, quando cabe no que a
 * rota das partes aceita: até 16 MB e 12 min. A duração que o navegador lê só
 * barra o que ele sabe que passa; sem leitura (o Chrome não toca o ALAC), o
 * arquivo vai, e o servidor mede nos bytes e recusa o longo demais.
 */
async function recuoDoCorte(arquivo: File, recusa: RecusaDoCorte, lerDuracao: (arquivo: Blob) => Promise<number | null> = lerDuracaoNoNavegador) {
  const mimeType = recusa.formato ? TIPO_DO_RECUO[recusa.formato] : undefined;
  if (recusa.codigo !== "SEM_SUPORTE" || !mimeType || arquivo.size > PARTE_NO_SERVIDOR_BYTES_MAX) return null;
  const segundos = await lerDuracao(arquivo);
  if (segundos !== null && segundos > PARTE_NO_SERVIDOR_SEGUNDOS_MAX) return null;
  return { mimeType, duracaoMs: (segundos ?? 0) * 1000 };
}

/** O aviso do arquivo que o corte recusou antes de a reunião nascer (H9a, H9b e H9c). */
function avisoDaImportacaoRecusada(t: TranslateFn, motivo: CodigoDaRecusaDoCorte | "ILEGIVEL", detalhe?: string) {
  switch (motivo) {
    case "LONGO_DEMAIS": return t("meetings.importTooLong", { horas: HORAS_DA_GRAVACAO_EM_PARTES });
    case "MUITAS_PARTES": return t("meetings.importTooManyParts");
    // Sem o nome do formato (o Ogg encadeado: duas gravações emendadas num arquivo só), o aviso não o cita.
    case "SEM_SUPORTE": return detalhe ? t("meetings.importUnsupportedFormat", { formato: detalhe }) : t("meetings.importUnsupportedAudio");
    case "SEM_AUDIO": return t("meetings.importNoAudio");
    case "DANIFICADO": return t("meetings.importDamaged");
    case "FORMATO_DESCONHECIDO": return t("meetings.importUnknownFormat");
    default: return t("meetings.audioReadError");
  }
}

export default function Meetings() {
  const { t, i18n } = useTranslation();
  const [, navigate] = useLocation();
  // A URL escolhe o ramo (App.tsx monta esta página nas três rotas): /gravar é
  // o gravador, /meetings/:id o detalhe e /meetings a lista. Era estado interno
  // e tudo caía na lista: o voltar do celular saía da tela, recarregar perdia o
  // detalhe e não havia link para gravar nem para abrir uma reunião.
  const [naGravacao] = useRoute(ROTA_GRAVAR);
  const [, reuniaoAberta] = useRoute<{ id: string }>(`${ROTA_DAS_REUNIOES}/:id`);
  const utils = trpc.useUtils();
  // O "Gravar agora" da agenda (H16a) abre /gravar?agendada=<id>: o título vem
  // da reunião marcada (ReuniaoDaAgendaNoGravador), e a gravação que nascer fica
  // ligada a ela. Id fora do formato é ignorado, sem consulta.
  const busca = useSearch();
  const agendada = useMemo(() => {
    const valor = new URLSearchParams(busca).get(PARAMETRO_DA_AGENDADA);
    return valor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor) ? valor : null;
  }, [busca]);
  // A lixeira das reuniões (H7d) é a lista com ?lixeira=1 (rotaDaLixeira): o
  // voltar do celular sai dela para a lista, e ela abre mesmo com a lista vazia.
  const naLixeira = useMemo(() => new URLSearchParams(busca).get(PARAMETRO_DA_LIXEIRA) === "1", [busca]);
  // A reunião da agenda lida na tela (nula sem ela, ou se não é mais da agenda), e
  // a que valia quando a gravação começou: durante a gravação a faixa sai da
  // tela sempre que a URL sai de /gravar (e volta, pelo efeito mais abaixo), ou
  // se a URL perder o ?agendada.
  const agendaNaTela = useRef<string | null>(null);
  const agendaDaGravacao = useRef<string | null>(null);
  // O ?agendada da URL quando a gravação começou (nulo sem ele): a reunião que
  // a faixa ler depois só ganha a gravação se for essa. O lembrete da agenda no
  // sino (H15) abre /gravar?agendada=<id> nesta mesma página, e tocado com uma
  // gravação na tela traria a faixa de outra reunião.
  const agendadaNoInicio = useRef<string | null>(null);
  // A reunião em partes desta gravação que nasceu no Iniciar sem a reunião da
  // agenda lida (a faixa ainda carregava): a faixa que carregar depois, se for a
  // do ?agendada de quando a gravação começou, liga esta gravação (aoCarregar).
  // Uma vez só: ligada, descartada ou com outra gravação, volta a nula.
  const emPartesSemAgenda = useRef<string | null>(null);
  // A reunião da agenda que a faixa leu, se for a do ?agendada dado (a de
  // quando a gravação ou o envio começou): a faixa de outra reunião (o lembrete
  // dela tocado no sino no meio) não leva a gravação.
  const agendaQueCarregou = (agendadaDoInicio: string | null) =>
    agendaNaTela.current !== null && agendaNaTela.current === agendadaDoInicio ? agendaNaTela.current : null;
  // O endereço do gravador quando a gravação começou, com a busca (?agendada):
  // é para ele que a URL volta se sair de /gravar no meio da
  // gravação (o efeito mais abaixo). Assim a faixa da reunião da agenda, com o
  // link da chamada e o convite, continua no gravador.
  const urlDaGravacao = useRef<string>(ROTA_GRAVAR);
  // Não trava nada: se ligar falhar, a gravação segue, e a dona é avisada.
  const ligarAAgenda = useCallback((agendaId: string | null, meetingId: string) => {
    if (!agendaId) return;
    void utils.client.agenda.ligarGravacao.mutate({ id: agendaId, meetingId })
      .then(() => utils.agenda.listar.invalidate())
      .catch(() => toast.error(t("agenda.errors.linkFailed")));
  }, [utils, t]);
  // Enquanto alguma reunião processa (o reprocessamento roda em segundo plano),
  // a lista se atualiza sozinha a cada 10 s; sem nada processando, não consulta.
  const { data: meetings, isLoading, isError, error, refetch } = trpc.meetings.list.useQuery(undefined, {
    refetchInterval: consulta => consulta.state.data?.some(reuniao => reuniao.status === "processing") ? 10_000 : false,
  });
  // O título não é pedido antes de gravar (gravar com um toque, 26/11/2026):
  // fica vazio, ou com o da reunião da agenda, e a reunião nasce com ele ou com
  // o padrão de data e hora (tituloDaReuniaoQueNasce). No fim, o NomearReuniao
  // oferece dar nome, já preenchido com o título com que ela nasceu.
  const [title, setTitle] = useState("");
  const tituloDaGravacao = useRef("");
  const [nomear, setNomear] = useState<{ meetingId: string; titulo: string } | null>(null);
  // A caixa do aviso de gravação só aparece enquanto a dona não aceitou, na
  // conta, a versão vigente (server/aviso-de-gravacao-aceito.ts): a primeira
  // vez que grava, e uma vez a cada versão nova do aviso.
  const [consent, setConsent] = useState(false);
  const avisoDaConta = trpc.meetings.avisoDeGravacao.useQuery(undefined, { staleTime: 60_000 });
  const avisoJaAceito = !!avisoDaConta.data && avisoDaConta.data.aceitoEm !== null && avisoDaConta.data.versaoVigente === VERSAO_VIGENTE_DO_AVISO_DE_GRAVACAO;
  // O idioma falado na reunião: a IA transcreve nele, e ele é o original da
  // tradução. Começa no idioma da tela de quem grava.
  const [idiomaFalado, setIdiomaFalado] = useState<EscolhaDoIdioma>(() => idiomaDaReuniao(i18n.resolvedLanguage ?? i18n.language) ?? IDIOMA_DA_REUNIAO_PADRAO);
  const [microphoneIssue, setMicrophoneIssue] = useState<string | null>(null);
  // O Iniciar em curso (G13b, ver startRecording): o ref vale já no clique, e o
  // estado trava o botão e o formulário na tela.
  const iniciandoAgora = useRef(false);
  const [iniciando, setIniciando] = useState(false);
  // O pedido do resumo antes de gravar (H4e); null: os padrões da dona.
  const [pedidoDoResumo, setPedidoDoResumo] = useState<PedidoNaTela | null>(null);
  // G15a: a reunião em partes da gravação em curso, para a tela mostrar o
  // texto das partes que a fila já transcreveu (e perguntar sobre ele).
  const [reuniaoDaGravacao, setReuniaoDaGravacao] = useState<string | null>(null);
  const audioInput = useRef<HTMLInputElement | null>(null);
  // true só enquanto ESTA instância está montada, visível e no gravador. O
  // naGravacao vem do useRoute, que casa como a rota (sem caixa e com barra
  // final opcional). É efeito de layout porque, na primeira ida a uma tela lazy
  // cujo código ainda não chegou (o Dashboard logo depois do login, que cai em
  // /gravar), o Suspense do App esconde esta página sem desmontá-la e limpa só
  // os efeitos de layout: com o efeito comum, o ref seguia true e o fim do
  // envio trocava a tela pedida pelo detalhe.
  const noGravadorAgora = useRef(false);
  useLayoutEffect(() => {
    noGravadorAgora.current = naGravacao;
    return () => { noGravadorAgora.current = false; };
  }, [naGravacao]);

  // O microfone, o formato (mp4 antes de webm) e o teto de duração ficam no hook.
  // Sair da página gravando fecha o microfone: o hook cuida disso ao desmontar,
  // entregando o que foi gravado (ver entregarAoSair, abaixo).
  // A gravação em partes (G9): enviada ao servidor por baixo, parte a parte, com
  // cópia no aparelho. Desde a G13b é o padrão para todas, e desde a G14 é a
  // única: o ?envioUnico=1 saiu.
  const gravacaoEmPartes = useGravacaoEmPartes({
    aoEncerrar: meetingId => {
      // A gravação acabou: a faixa que carregar agora não a liga mais.
      emPartesSemAgenda.current = null;
      void utils.meetings.list.invalidate();
      setTitle("");
      setConsent(false);
      if (noGravadorAgora.current) {
        // O nome no fim (gravar com um toque): quem segue no gravador recebe a
        // pergunta já no detalhe da reunião, com o título com que ela nasceu.
        if (tituloDaGravacao.current) setNomear({ meetingId, titulo: tituloDaGravacao.current });
        navigate(rotaDaReuniao(meetingId), { replace: true });
      }
    },
    // Nenhum áudio chegou a ser gravado (o microfone caiu no primeiro segundo):
    // a reunião vazia saiu, e a tela fica no gravador, com o aviso, em vez de
    // abrir o detalhe de uma reunião que não existe (G17).
    aoEncerrarSemAudio: () => {
      emPartesSemAgenda.current = null;
      void utils.meetings.list.invalidate();
      toast.error(t("assistenteTexto.audioVazio"));
    },
    aoFalhar: () => {
      emPartesSemAgenda.current = null;
      toast.error(t("meetings.sendRecordingError"));
    },
    // O trecho que o servidor recusou de vez fica de fora da transcrição (G13b).
    // O servidor manda só o código; a frase sai no idioma da tela. O aviso fica
    // até ser fechado, porque quem grava pode não estar olhando.
    aoRecusarParte: codigo => toast.error(mensagemDaRecusaDaParte(codigo, t), { id: ID_DO_AVISO_DA_PARTE_RECUSADA, duration: Infinity, closeButton: true }),
    // Sem a cópia no aparelho, o trecho que não subiu depende desta tela
    // aberta (G13b; #202). O hook chama uma vez por gravação.
    aoFicarSemCopia: () => toast.warning(t("meetings.deviceCopyUnavailable"), { id: ID_DO_AVISO_SEM_COPIA, duration: Infinity, closeButton: true }),
    // O trecho sem cópia que não vai mais subir (a sessão acabou, ou a tela saiu
    // sem conseguir guardá-lo): fica de fora da gravação, e a dona precisa
    // saber, mesmo já em outra tela (o aviso é global). Revisão da #260.
    aoPerderParte: () => toast.error(t("meetings.partLostNoCopy"), { id: ID_DO_AVISO_PARTE_PERDIDA, duration: Infinity, closeButton: true }),
    // O descarte guardado que a retomada terminou de excluir (G13b): o aviso de
    // que ele não tinha terminado deixa de valer.
    aoConcluirDescarte: () => toast.dismiss(ID_DO_AVISO_DO_DESCARTE_PENDENTE),
  });
  // O arquivo enviado em partes (H9a, H9b e H9c): cortado sem recodificar e enviado pelo mesmo
  // caminho da gravação em partes, com o aoEncerrar acima levando ao detalhe.
  // O Sair no meio para o envio (a sessão acabou). O Sair grava null no cache
  // da conta (useAuth, ExcluirMinhaConta); undefined só diz que a consulta
  // saiu do cache (5 min sem nenhuma tela que a observe, como nos Termos), e o
  // envio segue: se a sessão tiver mesmo acabado, o servidor responde 401 e o
  // envio para do mesmo jeito.
  const importacao = useImportacaoEmPartes({ partes: gravacaoEmPartes, temSessao: () => utils.auth.me.getData() !== null });
  const gravador = useGravadorDeAudio({
    // Sem o teto de 10 min (G13a): o aviso de hora pede o OK a cada hora cheia,
    // e as 12 h são só o teto técnico.
    limiteSegundos: GRAVACAO_EM_PARTES_SEGUNDOS_MAX,
    // A gravação que bate nas 12 h para e entrega como no Encerrar; o aviso fica
    // até ser fechado, porque quem gravou pode não estar olhando. Sem prazo,
    // leva o botão de fechar (sem ele, só saía arrastando).
    aoChegarAoLimite: () => toast.info(t("meetings.recordingMaxReached", { horas: HORAS_DA_GRAVACAO_EM_PARTES }), { id: ID_DO_AVISO_DO_LIMITE, duration: Infinity, closeButton: true }),
    fatiaSegundos: PARTE_SEGUNDOS,
    aoFecharParte: gravacaoEmPartes.receberParte,
    // Sair da tela gravando (G13b): o desmonte para e entrega pelo caminho do
    // Encerrar — a última parte sobe, o fim é declarado (ou guardado para a
    // retomada) e o microfone é solto —, porque as partes anteriores já estão
    // no servidor. O aviso fica até ser fechado: a dona já está em outra tela.
    // No fim da sessão (o Sair, excluir a conta), que zera a conta no cache
    // antes de a página sair, o desmonte descarta: no diálogo do Sair a dona
    // aceitou perder o áudio, e o envio reabriria a sessão ocupada (o
    // navegador perguntaria na ida ao login).
    entregarAoSair: () => Boolean(utils.auth.me.getData()),
    aoEntregarAoSair: () => toast.info(t("meetings.recordingEndedOnLeave"), { id: ID_DO_AVISO_ENCERRADA_AO_SAIR, duration: Infinity, closeButton: true }),
    // G17: o microfone caiu (o cartão do gravador avisa e oferece o Tentar de
    // novo), voltou (a gravação seguiu numa parte nova) ou não voltou a tempo
    // (a gravação encerrou e o que foi gravado segue). O aviso de que ele
    // voltou some sozinho; o de que não voltou fica até ser fechado.
    aoCairOMicrofone: () => toast.dismiss(ID_DO_AVISO_DO_MICROFONE),
    aoVoltarOMicrofone: () => toast.success(t("meetings.micLost.back"), { id: ID_DO_AVISO_DO_MICROFONE }),
    aoDesistirDoMicrofone: () => toast.info(t("meetings.micLost.gaveUp", { minutos: ESPERA_PELO_MICROFONE_MAXIMA_MS / 60_000 }), { id: ID_DO_AVISO_DO_MICROFONE, duration: Infinity, closeButton: true }),
    bitsPorSegundo: 64_000,
    // A sala inteira, e não uma pessoa perto do aparelho: sem o cancelamento de
    // eco, a redução de ruído e o ganho automático, que no Android cortavam e
    // faziam chiar a gravação (T51, 24/11; ver restricoesDoMicrofone).
    usoDoMicrofone: "reuniao",
    // Saiu do gravador enquanto o navegador pedia o microfone (o pedido de
    // permissão ainda aberto, por exemplo): solta e não grava. Vale para a
    // ida à lista ou a um detalhe na mesma instância e para o desmonte, porque
    // a limpeza do efeito do noGravadorAgora o zera nos dois casos.
    podeGravar: () => noGravadorAgora.current,
    // A última parte já foi ao servidor por aoFecharParte, e o fim da gravação
    // em partes leva ao detalhe (aoEncerrar, acima): não há áudio inteiro para
    // revisar nem enviar. A revisão antes de enviar ("Transcrever áudio",
    // "Descartar e gravar novamente") era do envio único, que saiu do gravador
    // na G14.
    aoTerminar: () => {},
    // O pedido do microfone falhou (permissão negada, por exemplo). Se a dona
    // já saiu do gravador, o hook nem chama: nada de aviso fora dele, nem de
    // problema guardado para a próxima vez que ela voltar.
    aoFalhar: error => {
      const issue = microphoneErrorMessage(t, error);
      setMicrophoneIssue(issue);
      toast.error(issue);
    },
  });
  // Em gravação: gravando ou pausada (G10). A tela fica travada nos dois.
  const pausado = gravador.estado === "pausado";
  // G17: sem microfone, a gravação segue em curso (a tela fica no gravador,
  // travada, como gravando), só sem gravar até um microfone voltar.
  const semMicrofone = gravador.estado === "semMicrofone";
  const recording = gravador.estado === "gravando" || pausado || semMicrofone;
  // G10: a tela acesa enquanto grava (no celular, a tela que apaga bloqueia o
  // aparelho, e no iPhone o bloqueio corta o microfone). E enquanto o arquivo em
  // partes é lido e enviado (H9a): o aparelho bloqueado suspende a página, e o
  // envio para no meio.
  const telaAcesa = useTelaAcesa(recording || importacao.andamento.fase !== "parada");
  // Pedindo o microfone ou fechando o arquivo, o gravador fica travado como no envio.
  const gravadorOcupado = gravador.estado === "pedindoMicrofone" || gravador.estado === "finalizando";
  // A sessão ocupada (lib/sessao-ocupada.ts): a gravação, o hook do gravador
  // ocupa; as partes que ficaram só no aparelho, o hook das partes; e o envio
  // de um arquivo, importarArquivo, do clique ao fim. Desde a G14 não há mais
  // áudio inteiro esperando a revisão nesta aba.
  // Com a gravação em curso a tela fica no gravador, mesmo que a URL tenha saído
  // de /gravar (ver o efeito que devolve a URL, mais abaixo).
  const screen = naGravacao || recording ? "new" : reuniaoAberta ? "detail" : "list";

  // As três rotas de Reuniões montam a MESMA instância desta página (App.tsx):
  // ir de /gravar para /meetings ou /meetings/:id (o item Reuniões do menu, ou o
  // voltar do navegador que cai numa delas) não desmonta o gravador. Com a
  // gravação em curso, a URL volta para /gravar e a tela continua nele: sem
  // isto, a lista aparecia e o microfone seguia gravando escondido. A URL volta
  // com a busca de quando a gravação começou (urlDaGravacao): a gravação que
  // veio da agenda continua com a faixa dela. Qualquer outro destino (os outros
  // itens do menu, o logo, a seta, o avatar, o sino, o voltar que sai de
  // Reuniões) desmonta a página sem perguntar: a gravação para e é entregue
  // como no Encerrar, com um aviso (G13b, entregarAoSair). A sessão ocupada
  // (lib/sessao-ocupada.ts) confirma só o Sair da conta e o fechar ou recarregar
  // da aba. Por isso o
  // "Gravar agora" da agenda põe a lista no histórico antes do gravador
  // (pages/Agenda.tsx).
  // O lembrete de outra reunião da agenda, tocado no sino no meio da gravação,
  // fica no /gravar e só troca o ?agendada: a URL volta do mesmo jeito, e a
  // gravação segue com a reunião de quando começou. Sem o ?agendada, a faixa só
  // sai da tela, e a ligação continua (a decisão 2 da H16a).
  useEffect(() => {
    if (!recording) return;
    const outraDaAgenda = agendada !== null && agendada !== agendadaNoInicio.current;
    if (naGravacao && !outraDaAgenda) return;
    navigate(urlDaGravacao.current, { replace: true });
    // Um aviso só, com o mesmo id, mesmo com vários toques no menu ou no voltar.
    toast.info(t("meetings.stopRecordingToLeave"), { id: "gravacao-em-curso" });
  }, [recording, naGravacao, agendada]);

  // A página não remonta entre as três rotas, e criar a reunião não relê a lista:
  // quem chega à lista vinda do gravador ou de um detalhe vê o estado atual,
  // inclusive a reunião que acabou de enviar e ainda processa.
  const telaAnterior = useRef(screen);
  useEffect(() => {
    if (screen === "list" && telaAnterior.current !== "list") void utils.meetings.list.invalidate();
    telaAnterior.current = screen;
  }, [screen]);

  /**
   * O título com que a gravação (ou o arquivo) nasce: o que já está no campo
   * (o da reunião da agenda) quando cabe na regra do servidor, ou o padrão com
   * data e hora. Nunca recusa: o título não é pedido antes de gravar.
   */
  function tituloDaReuniaoQueNasce(): string {
    const limpo = title.trim().slice(0, TITULO_DA_REUNIAO_MAX).trim();
    return limpo.length >= TITULO_DA_REUNIAO_MIN ? limpo : tituloPadraoDaGravacao(t, i18n.resolvedLanguage ?? i18n.language);
  }

  /**
   * O aceite do aviso de gravação na conta, antes de a reunião nascer: já
   * aceito, nada a fazer; senão (a caixa já foi conferida por quem chama),
   * registra o aceite no servidor. Devolve false, com o aviso na tela, quando
   * o registro falha: sem ele, a reunião não nasce.
   */
  async function garantirAvisoAceito(): Promise<boolean> {
    if (avisoJaAceito) return true;
    try {
      await utils.client.meetings.aceitarAvisoDeGravacao.mutate({ versao: VERSAO_VIGENTE_DO_AVISO_DE_GRAVACAO, idioma: i18n.resolvedLanguage ?? i18n.language });
      void utils.meetings.avisoDeGravacao.invalidate();
      return true;
    } catch (error) {
      toast.error((error instanceof Error && traduzirMensagemDoServidor(error.message, t)) || t("meetings.consentSaveError"));
      return false;
    }
  }

  /** A recusa do servidor por falta do aceite: a caixa volta à tela. */
  function seFaltouOAceite(error: unknown) {
    if (error instanceof Error && error.message === MENSAGEM_AVISO_DE_GRAVACAO_NAO_ACEITO) {
      setConsent(false);
      void utils.meetings.avisoDeGravacao.invalidate();
    }
  }

  // A regra do servidor (meetings.create): de 2 a 200 caracteres depois do trim.
  // Fora dela, o create voltava BAD_REQUEST do zod, em inglês; no envio de
  // arquivo, depois de ler o áudio inteiro. Desde o gravar com um toque, só o
  // documento (DocumentoParaResumir) ainda pede o título antes.
  function avisoDoTitulo(): string | null {
    const limpo = title.trim();
    if (!limpo) return t("meetings.titleRequired");
    if (limpo.length < TITULO_DA_REUNIAO_MIN || limpo.length > TITULO_DA_REUNIAO_MAX) {
      return t("meetings.titleLength", { min: TITULO_DA_REUNIAO_MIN, max: TITULO_DA_REUNIAO_MAX });
    }
    return null;
  }

  /**
   * O pedido do resumo escolhido antes de gravar (H4e) vai ao servidor quando
   * a reunião nasce. Sem mexer, nada vai: valem os padrões da dona. A falha não
   * para a gravação: o aviso diz que dá para refazer o resumo depois.
   */
  function mandarPedidoDoResumo(meetingId: string) {
    if (!pedidoDoResumo) return;
    const { modelo, estilo, instrucoes } = pedidoDoResumo;
    utils.client.meetings.definirPedidoDoResumo.mutate({ meetingId, pedido: { modelo, estilo, instrucoes: instrucoes.trim() || null } })
      .catch(() => toast.error(t("meetings.summary.beforeRecording.errorSaving")));
  }

  async function startRecording() {
    // Um início por vez (G13b): em partes, o Iniciar espera o servidor criar a
    // reunião, e o duplo clique criava duas; o segundo começo falhava e apagava
    // a reunião da gravação em curso, que perdia as partes. O ref barra o
    // segundo clique no mesmo instante; o estado trava o botão na tela.
    if (iniciandoAgora.current) return;
    if (!avisoJaAceito && !consent) return toast.error(t("meetings.consentRequiredRecording"));
    if (!gravacaoDeAudioSuportada()) return toast.error(t("meetings.recordingUnsupported"));
    // A bolha da voz (components/BolhaDaVoz.tsx): o iPhone só deixa o áudio rodar
    // a partir de um toque, e daqui em diante há awaits (a reunião, o microfone).
    prepararContextoNoToque();
    setMicrophoneIssue(null);
    // A transcrição durante a gravação (G15a) é da gravação nova: a da anterior
    // não aparece nem por um instante.
    setReuniaoDaGravacao(null);
    agendaDaGravacao.current = agendaNaTela.current;
    agendadaNoInicio.current = agendada;
    emPartesSemAgenda.current = null;
    // O Iniciar só aparece no gravador: o caminho é o /gravar (com ou sem a barra final).
    urlDaGravacao.current = `${ROTA_GRAVAR}${window.location.search}`;
    iniciandoAgora.current = true;
    setIniciando(true);
    try {
      // Os avisos que ficam até ser fechados falam da gravação anterior: na
      // nova, pareceriam ser dela. São os das 12 h e da hora sem OK (G13a), os
      // da parte recusada, da cópia que faltou, do descarte que não terminou e
      // da gravação encerrada ao sair (G13b), o do arquivo cujo fim ficou para a
      // retomada (H9a) e o do microfone (G17). O descarte que não terminou segue
      // ocupando a sessão até a retomada terminá-lo: o Sair e o fechar da aba
      // ainda perguntam.
      toast.dismiss(ID_DO_AVISO_DO_LIMITE);
      toast.dismiss(ID_DO_AVISO_PAROU_SOZINHA);
      toast.dismiss(ID_DO_AVISO_DA_PARTE_RECUSADA);
      toast.dismiss(ID_DO_AVISO_SEM_COPIA);
      toast.dismiss(ID_DO_AVISO_DO_DESCARTE_PENDENTE);
      toast.dismiss(ID_DO_AVISO_ENCERRADA_AO_SAIR);
      toast.dismiss(ID_DO_AVISO_FIM_PENDENTE);
      toast.dismiss(ID_DO_AVISO_DO_MICROFONE);
      // A primeira gravação (ou a primeira depois de uma versão nova do aviso)
      // registra o aceite na conta antes de a reunião nascer.
      if (!(await garantirAvisoAceito())) return;
      const titulo = tituloDaReuniaoQueNasce();
      tituloDaGravacao.current = titulo;
      let reuniao: string;
      try {
        reuniao = await gravacaoEmPartes.iniciar({ title: titulo, language: idiomaFalado, consentNoticeVersion: VERSAO_VIGENTE_DO_AVISO_DE_GRAVACAO });
      } catch (error) {
        seFaltouOAceite(error);
        toast.error((error instanceof Error && traduzirMensagemDoServidor(error.message, t)) || t("meetings.sendRecordingError"));
        return;
      }
      // A dona saiu do gravador (ou da página) enquanto o servidor criava a
      // reunião: o microfone nem é pedido — o pedido de permissão apareceria
      // em outra tela —, e a reunião vazia desta tentativa sai.
      if (!noGravadorAgora.current) {
        await gravacaoEmPartes.cancelar(reuniao);
        return;
      }
      const comecou = await gravador.comecar();
      // O microfone não abriu (negado, ocupado): a reunião em partes vazia DESTA
      // tentativa sai, e só ela. Se a exclusão falhar agora, ela fica guardada e
      // a retomada a repete; a dona já viu o aviso do microfone.
      if (reuniao && !comecou) await gravacaoEmPartes.cancelar(reuniao);
      // A reunião nasce no Iniciar: é aqui que ela vai para a agenda,
      // com a reunião da agenda de quando o Iniciar foi tocado ou a que terminou
      // de carregar enquanto o servidor criava a reunião. Sem nenhuma, a faixa
      // que carregar depois liga esta gravação (aoCarregar, abaixo).
      else if (reuniao) {
        setReuniaoDaGravacao(reuniao);
        mandarPedidoDoResumo(reuniao);
        const agendaId = agendaDaGravacao.current ?? agendaQueCarregou(agendadaNoInicio.current);
        if (agendaId) {
          agendaDaGravacao.current = agendaId;
          ligarAAgenda(agendaId, reuniao);
        } else if (agendadaNoInicio.current) {
          emPartesSemAgenda.current = reuniao;
        }
      }
    } finally {
      iniciandoAgora.current = false;
      setIniciando(false);
    }
  }

  // Descartar a gravação em partes, depois da confirmação na tela (G13b): as
  // partes sobem enquanto grava. O gravador para sem entregar a última parte, e a
  // reunião, o que já subiu e a cópia no aparelho saem pelo caminho de exclusão
  // de sempre: nada vai para a transcrição. O título fica, para gravar de novo;
  // a autorização volta desmarcada, como no Encerrar: ela vale para uma gravação.
  async function discardRecording() {
    emPartesSemAgenda.current = null;
    gravador.descartar();
    setReuniaoDaGravacao(null);
    // Os avisos da parte recusada e da cópia que faltou falavam desta gravação,
    // que deixou de existir.
    toast.dismiss(ID_DO_AVISO_DA_PARTE_RECUSADA);
    toast.dismiss(ID_DO_AVISO_SEM_COPIA);
    setConsent(false);
    const resultado = await gravacaoEmPartes.descartar();
    // Não havia o que descartar: a última parte já tinha ido para a fila (o
    // Encerrar do mesmo instante venceu), e a gravação segue para a transcrição.
    if (resultado === "nada") return;
    void utils.meetings.list.invalidate();
    if (resultado === "descartada") {
      // O aviso de um descarte que não terminou, ainda na tela, contradiria este.
      toast.dismiss(ID_DO_AVISO_DO_DESCARTE_PENDENTE);
      toast.success(t("meetings.recordingDiscarded"));
      return;
    }
    // A exclusão no servidor não terminou: fica guardada e a retomada a repete,
    // em toda tela logada (components/RetomadaDosDescartes.tsx). O aviso fica até
    // ser fechado e diz como excluir pela lista, se for preciso.
    toast.error(t("meetings.discardRecordingError"), { id: ID_DO_AVISO_DO_DESCARTE_PENDENTE, duration: Infinity, closeButton: true });
  }

  async function uploadAudio(file: File) {
    if (!avisoJaAceito && !consent) return toast.error(t("meetings.consentRequiredUpload"));
    // Todo arquivo vai ao corte (H9a, H9b e H9c), que reconhece o formato pelos
    // bytes, de qualquer tamanho até 12 h. Desde a G14 não há outro caminho: o
    // ?envioUnico=1, que mandava o arquivo inteiro num pedido só, saiu.
    return importarArquivo(file);
  }

  /**
   * O "Enviar arquivo" da lista (EnviarArquivo), que já conferiu a caixa do
   * aviso: a tela vai ao gravador, onde ficam o andamento e o Cancelar, e o fim
   * leva ao detalhe. A lista é a mesma instância do gravador, e o que sobrou de
   * uma ida anterior a ele (o título da reunião da agenda, o pedido do resumo)
   * não apareceu na janela: sai da tela e não vale para este arquivo.
   */
  function enviarDaLista(file: File) {
    if (iniciandoAgora.current) return;
    setTitle("");
    setPedidoDoResumo(null);
    if (!avisoJaAceito) setConsent(true);
    navigate(ROTA_GRAVAR);
    void importarArquivo(file, { daLista: true });
  }

  // O arquivo em partes (H9a, H9b e H9c). Por que todo arquivo, e não só o que
  // passa dos 10 min: a escolha não depende de uma duração que o navegador
  // estima (no MP3 de bitrate variável sem o quadro Xing ela é um palpite, e o
  // servidor mede quadro a quadro); o caminho é o da gravação, o padrão desde a
  // G13b, com a cópia no aparelho e a retomada que o envio único não tem; e o
  // arquivo curto de bitrate alto (8 min de MP3 a 320 kbps são 19 MB; 1 min de
  // WAV de CD, 10 MB) deixa de bater nos 10 MB. O título e a autorização já
  // foram conferidos por uploadAudio; o formulário trava enquanto o arquivo é
  // lido e enviado (MeetingRecorder), e o aoEncerrar da gravação em partes leva
  // ao detalhe no fim.
  //
  // O recuo do corte (G14, parte 2): o arquivo de um formato que o corte
  // reconhece, mas cujo áudio ele não lê (o ALAC do Gravador do iPhone, o
  // AC-3, o Vorbis no WebM), vai inteiro, como uma parte só, pela mesma rota
  // das partes, quando cabe numa (recuoDoCorte, acima); o servidor o converte
  // em MP3 quando o Gemini não lista o codec. Maior que isso, recebe o aviso
  // do formato, que é o motivo de verdade. Até a G14, parte 2, ele ia pelo
  // envio único (meetings.submitRecording), que saiu.
  //
  // `daLista`: o arquivo escolhido na lista (enviarDaLista) não leva a reunião
  // da agenda, o título nem o pedido do resumo que estiverem no gravador.
  async function importarArquivo(file: File, { daLista = false }: { daLista?: boolean } = {}) {
    // Um início por vez, como no Iniciar: o registro do aceite é um pedido ao
    // servidor, e até ele voltar a tela ainda não mostra o andamento. O ref
    // barra o segundo toque, e o estado trava o formulário.
    if (iniciandoAgora.current) return;
    // A reunião da agenda do clique; se a faixa ainda carregava, a que carregar
    // enquanto o arquivo é lido, se for a do ?agendada do clique.
    const agendaNoClique = daLista ? null : agendaNaTela.current;
    const agendadaNoClique = daLista ? null : agendada;
    // Os avisos que ficam até ser fechados falam do envio anterior.
    toast.dismiss(ID_DO_AVISO_DA_PARTE_RECUSADA);
    toast.dismiss(ID_DO_AVISO_SEM_COPIA);
    toast.dismiss(ID_DO_AVISO_DO_DESCARTE_PENDENTE);
    toast.dismiss(ID_DO_AVISO_FIM_PENDENTE);
    // Como no envio de arquivo: a sessão fica ocupada do clique ao fim.
    const liberarEnvio = ocupar("enviando");
    const titulo = daLista ? tituloPadraoDaGravacao(t, i18n.resolvedLanguage ?? i18n.language) : tituloDaReuniaoQueNasce();
    tituloDaGravacao.current = titulo;
    iniciandoAgora.current = true;
    setIniciando(true);
    try {
      // O aceite do aviso na conta, na primeira vez, antes de a reunião nascer.
      // Aceito, a importação começa em seguida, e é ela que trava a tela.
      const aceito = await garantirAvisoAceito();
      iniciandoAgora.current = false;
      setIniciando(false);
      if (!aceito) return;
      const resultado = await importacao.importar(
        file,
        { title: titulo, language: idiomaFalado, consentNoticeVersion: VERSAO_VIGENTE_DO_AVISO_DE_GRAVACAO },
        // A reunião nasce aqui: vai para a agenda e leva o pedido do resumo
        // escolhido antes de enviar (H4e), como na gravação.
        meetingId => {
          ligarAAgenda(agendaNoClique ?? agendaQueCarregou(agendadaNoClique), meetingId);
          if (!daLista) mandarPedidoDoResumo(meetingId);
        },
        recusa => recuoDoCorte(file, recusa),
      );
      if (resultado.tipo === "recusada") {
        toast.error(avisoDaImportacaoRecusada(t, resultado.motivo, resultado.detalhe));
      } else if (resultado.tipo === "cancelada") {
        if (resultado.exclusao) void utils.meetings.list.invalidate();
        // A exclusão que falhou fica guardada, e a retomada de toda tela logada
        // a repete e fecha este aviso (o mesmo id do Descartar da gravação).
        if (resultado.exclusao === "pendente") toast.error(t("meetings.importCancelPending"), { id: ID_DO_AVISO_DO_DESCARTE_PENDENTE, duration: Infinity, closeButton: true });
        else toast.success(t("meetings.importCanceled"));
      } else if (resultado.tipo === "enviada" && resultado.fim === "pendente") {
        // Todas as partes chegaram, e só a confirmação do fim falhou: ele ficou
        // guardado, e a retomada o declara. Como no fim confirmado, o formulário
        // volta limpo e a tela vai ao detalhe; e o aviso pede para não mandar o
        // arquivo de novo, o que criaria a mesma reunião outra vez.
        void utils.meetings.list.invalidate();
        setTitle("");
        setConsent(false);
        toast.info(t("meetings.importEndPending"), { id: ID_DO_AVISO_FIM_PENDENTE, duration: Infinity, closeButton: true });
        if (noGravadorAgora.current) navigate(rotaDaReuniao(resultado.meetingId), { replace: true });
      } else if (resultado.tipo === "sem-sessao") {
        // A sessão acabou no meio (o Sair em outra aba, a sessão revogada): a
        // reunião fica com o que subiu, e nada mais vai sem entrar de novo.
        toast.error(t("meetings.importStoppedNoSession"));
      } else if (resultado.tipo === "sem-reuniao") {
        // A reunião foi excluída em outro aparelho, ou já não recebe áudio: o
        // aviso da recusa já saiu, e a lista mostra como ela ficou.
        void utils.meetings.list.invalidate();
      }
    } catch (error) {
      // A reunião não chegou a nascer (o servidor recusou o início).
      seFaltouOAceite(error);
      toast.error((error instanceof Error && traduzirMensagemDoServidor(error.message, t)) || t("meetings.uploadError"));
    } finally {
      liberarEnvio();
    }
  }

  function stopRecording() {
    gravador.parar();
  }

  // O cabeçalho (menu global, sino, idioma) sai de UM lugar só, acima dos três
  // ramos da tela. Ele estava montado DENTRO do ramo da lista, e "nova reunião"
  // e o detalhe ficavam sem menu nenhum: a rota /meetings é isenta do cabeçalho
  // global justamente porque a página monta o seu (App.tsx, `cabecalhoProprio`),
  // então ali não sobrava nada — de dentro da gravação só se navegava voltando.
  // É o pedido do Rosber de 14/09 ("o menu sempre visível"), que na entrega de
  // 15/09 tinha ficado valendo só para a lista.
  // Guarda: client/src/App.cabecalho-de-todas-as-telas.test.ts, que agora lê os
  // ramos de cada página isenta, e client/src/pages/Meetings.cabecalho.test.tsx.
  const conteudo = screen === "new" ? (
    <MeetingRecorder
      title={title} setTitle={setTitle} consent={consent} setConsent={setConsent} avisoJaAceito={avisoJaAceito}
      idioma={idiomaFalado} setIdioma={setIdiomaFalado}
      recording={recording} paused={pausado} telaPodeApagar={telaAcesa.recusada} onPause={pausaSuportada() ? gravador.pausar : undefined} onResume={gravador.continuar} elapsed={gravador.segundos} processing={gravadorOcupado}
      semMicrofone={semMicrofone} microfoneBloqueado={gravador.microfoneBloqueado} onRetryMicrophone={gravador.tentarOMicrofone}
      fluxoAoVivo={gravador.fluxoAoVivo}
      starting={iniciando}
      importacao={importacao.andamento} onCancelImport={importacao.cancelar}
      microphoneIssue={microphoneIssue} audioInput={audioInput}
      onDiscardRecording={discardRecording}
      onStart={startRecording} onStop={stopRecording} onUpload={uploadAudio} onBack={() => { if (!recording) navigate(ROTA_DAS_REUNIOES); }}
      validarTitulo={avisoDoTitulo}
      // G15a: o texto das partes prontas durante a gravação, com o Pergunte.
      transcricaoAoVivo={reuniaoDaGravacao ? <TranscricaoDuranteAGravacao key={reuniaoDaGravacao} meetingId={reuniaoDaGravacao} gravando comPergunta/> : null}
      // G15b: a legenda ao vivo do navegador, que ouve só enquanto grava (a
      // pausa e o aviso de hora a param; o microfone que cai a desliga). Uma
      // por gravação (key): o aviso e a confirmação valem para esta. A key
      // leva o prefixo porque a legenda e a transcrição da G15a são irmãs na
      // mesma lista do gravador: com a mesma key, o React perdia uma das duas
      // ao encerrar, e o reconhecimento seguia ouvindo depois da gravação.
      legendaAoVivo={reuniaoDaGravacao ? <LegendaAoVivo key={`legenda-${reuniaoDaGravacao}`} meetingId={reuniaoDaGravacao} idioma={idiomaFalado} ativa={gravador.estado === "gravando"} microfoneCaiu={semMicrofone}/> : null}
      // O documento (H12) enviado: a IA lê em segundo plano, e quem continua no
      // gravador vai ao detalhe, como no fim do envio do áudio.
      onDocumentSent={meetingId => {
        setTitle("");
        if (noGravadorAgora.current) navigate(rotaDaReuniao(meetingId), { replace: true });
      }}
      pedidoDoResumo={<PedidoAntesDeGravar valor={pedidoDoResumo} aoMudar={setPedidoDoResumo} desligado={iniciando || recording}/>}
      daAgenda={agendada && naGravacao ? (
        // key: outra reunião da agenda lê e preenche de novo.
        <ReuniaoDaAgendaNoGravador key={agendada} id={agendada} tituloAtual={title} aoPreencherTitulo={setTitle}
          aoCarregar={id => {
            agendaNaTela.current = id;
            // A gravação em partes que nasceu sem a reunião da agenda (a faixa
            // ainda carregava no Iniciar) é ligada agora, se a faixa é a do
            // ?agendada de quando ela começou. Uma vez só.
            const semAgenda = emPartesSemAgenda.current;
            if (id && semAgenda && id === agendadaNoInicio.current) {
              emPartesSemAgenda.current = null;
              agendaDaGravacao.current = id;
              ligarAAgenda(id, semAgenda);
            }
          }} />
      ) : null}
    />
  ) : screen === "detail" && reuniaoAberta ? (
    // key: ir de uma reunião direto a outra não herda a aba nem a tradução.
    // Excluir sai com replace: o voltar não reabre a reunião que deixou de existir.
    <MeetingDetail key={reuniaoAberta.id} meetingId={reuniaoAberta.id} onBack={() => navigate(ROTA_DAS_REUNIOES)} aoExcluir={() => navigate(ROTA_DAS_REUNIOES, { replace: true })}
      aoAbrirALixeira={() => navigate(rotaDaLixeira())} etiquetasSugeridas={etiquetasDaDona(meetings ?? [], i18n.language)} />
  ) : naLixeira ? (
    <main className="min-h-screen text-white px-4 py-8 md:px-8 bg-transparent">
      <div className="max-w-6xl mx-auto"><LixeiraDeReunioes aoVoltar={() => navigate(ROTA_DAS_REUNIOES)}/></div>
    </main>
  ) : (
    <main className="min-h-screen text-white px-4 py-8 md:px-8 bg-transparent">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 mb-8">
          {/* No app das lojas, só o título: o selo e o subtítulo explicam o produto, e isso fica no site. */}
          <div><SoNoNavegador><p className="text-amber-300 text-sm font-semibold tracking-wide">{t("meetings.privateSecureBadge")}</p></SoNoNavegador><h1 className="text-3xl md:text-4xl font-bold mt-1">{t("meetings.heroTitle")}</h1><SoNoNavegador><p className="text-white/55 mt-2 max-w-2xl">{t("meetings.heroSubtitle")}</p></SoNoNavegador></div>
          {/* O arquivo e o vídeo do YouTube (H13) ao lado da reunião nova; no celular, um embaixo do outro.
              Os três só cabem ao lado do título na tela larga (xl): antes dela ficam abaixo dele, e passam
              para a linha de baixo se não couberem (o alemão é o mais comprido). */}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap xl:shrink-0">
            <EnviarArquivo aceitos={ACEITOS_EM_PARTES} horasMax={HORAS_DA_GRAVACAO_EM_PARTES}
              idioma={idiomaFalado} aoMudarIdioma={setIdiomaFalado} avisoJaAceito={avisoJaAceito}
              enviando={importacao.andamento.fase !== "parada"} desligado={iniciando || gravadorOcupado}
              aoEnviar={enviarDaLista} aoVerAndamento={() => navigate(ROTA_GRAVAR)}/>
            <ResumoDoYoutube/>
            <button onClick={() => navigate(ROTA_GRAVAR)} className="inline-flex justify-center items-center gap-2 rounded-xl bg-[#c98f70] text-[#1a120c] font-bold px-5 py-3 hover:bg-[#efcba8]"><Plus size={18}/> {t("meetings.newMeetingButton")}</button>
          </div>
        </div>
        <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80 mb-7"><CircleAlert size={17} className="inline mr-2"/>{t("meetings.consentNotice")}</div>
        {/* Os convites e as reuniões que outras donas compartilharam com esta conta (R1b). */}
        <CompartilhadasComigo/>
        {/* Os convites para equipes e as equipes de outras donas de que esta conta é membra (R2). */}
        <EquipesComigo/>
        {isLoading ? <div className="py-20 text-center text-white/45"><Loader2 className="animate-spin inline mr-2"/>{t("meetings.loadingList")}</div> : isError && !meetings ? <ErroDeConsulta erro={error} aoTentarDeNovo={() => refetch()} /> : !meetings?.length ? <div className="rounded-3xl border border-dashed border-white/15 px-6 py-20 text-center"><Mic className="mx-auto text-amber-300 mb-4" size={34}/><h2 className="font-semibold text-xl">{t("meetings.emptyTitle")}</h2><p className="text-white/45 mt-2">{t("meetings.emptySubtitle")}</p>{/* A lixeira (H7d) também com a lista vazia: todas as reuniões podem ter ido para lá. */}<button type="button" onClick={() => navigate(rotaDaLixeira())} className="mt-6 inline-flex items-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-sm text-white/70 hover:bg-white/5"><Trash2 size={15} aria-hidden="true"/>{t("meetings.trash.open")}</button></div> : <ListaDeReunioes reunioes={meetings} rotuloDoStatus={reuniao => statusLabel(t, reuniao.status, ehReuniaoDeDocumento(reuniao.origem))} classeDoStatus={statusClass} aoAbrir={destino => navigate(destino)}/>}
      </div>
    </main>
  );

  // O aviso de cada hora cheia de gravação (G13a) pede o OK e, sem ele em 10
  // min, encerra pelo mesmo caminho do botão Encerrar.
  return <><AppHeader title={t("meetings.pageTitle")} backTo="/dashboard"/>{conteudo}{nomear && <NomearReuniao key={nomear.meetingId} meetingId={nomear.meetingId} tituloInicial={nomear.titulo} aoFechar={() => setNomear(null)}/>}<AvisoDeHoraDeGravacao estado={gravador.estado} segundos={gravador.segundos} retomar={gravador.continuar} encerrar={stopRecording}/></>;
}

/** iPhone, iPod e iPad (o iPad se diz Mac, mas tem toque). */
function ehAparelhoDaApple() {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

function MeetingRecorder(props: { title: string; setTitle: (value: string) => void; idioma: EscolhaDoIdioma; setIdioma: (value: EscolhaDoIdioma) => void; consent: boolean; setConsent: (value: boolean) => void; avisoJaAceito: boolean; recording: boolean; paused: boolean; telaPodeApagar: boolean; onPause?: () => void; onResume: () => void; elapsed: number; processing: boolean; starting: boolean; importacao: AndamentoDaImportacao; onCancelImport: () => void; microphoneIssue: string | null; audioInput: React.RefObject<HTMLInputElement | null>; onDiscardRecording: () => void; onStart: () => void; onStop: () => void; onUpload: (file: File) => void; onBack: () => void; validarTitulo: () => string | null; onDocumentSent: (meetingId: string) => void; daAgenda?: React.ReactNode; pedidoDoResumo?: React.ReactNode; semMicrofone?: boolean; microfoneBloqueado?: boolean; onRetryMicrophone?: () => void; transcricaoAoVivo?: React.ReactNode; legendaAoVivo?: React.ReactNode; fluxoAoVivo?: MediaStream | null }) {
  const { t } = useTranslation();
  // O resumo de um documento (H12 e H12b): no lugar do microfone, o PDF ou as
  // fotos de um texto, com o aviso e a autorização do documento. O título e o
  // idioma são os mesmos do gravador, e travam enquanto o documento sobe.
  const [modo, setModo] = useState<"gravacao" | "documento">("gravacao");
  const [documentoOcupado, setDocumentoOcupado] = useState(false);
  // Iniciando (G13b), o formulário trava como gravando: a autorização desmarcada
  // ou o título trocado no meio não mudariam a reunião que o servidor já cria.
  // O arquivo em partes (H9a) trava do mesmo jeito, da leitura ao fim do envio.
  const importacao = props.importacao.fase === "parada" ? null : props.importacao;
  const locked = props.recording || props.processing || props.starting || importacao !== null || documentoOcupado;
  // A gravação e o arquivo em envio ficam no modo da gravação.
  const noDocumento = modo === "documento" && !props.recording && !importacao;
  // A confirmação do Descartar da gravação em partes (G13b), dentro da página:
  // o window.confirm pararia a página inteira, e no celular some com a troca de
  // app. A gravação segue enquanto ela está aberta (ver DescartarGravacao).
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);
  // A gravação que termina com a confirmação aberta (o Encerrar, as 12 h, o aviso
  // de hora sem OK) já foi entregue: não há mais o que descartar, e a gravação
  // seguinte não reabre a confirmação.
  useEffect(() => { if (!props.recording) setConfirmarDescarte(false); }, [props.recording]);
  // G10: sem a tela acesa garantida (iPhone, ou navegador sem Wake Lock), a
  // dona precisa saber que bloquear o aparelho pode cortar a gravação. No arquivo
  // em partes (H9a), a tela que apaga para o envio: o aviso vem no andamento
  // dele (ImportacaoEmAndamento).
  const telaPodeApagar = ehAparelhoDaApple() || props.telaPodeApagar;
  const avisarTelaAberta = props.recording && telaPodeApagar;
  const circuloDoMicrofone = <div className={`mx-auto mb-4 h-28 w-28 rounded-full flex items-center justify-center border ${props.recording ? `border-red-400 bg-red-500/15 ${props.paused || props.semMicrofone ? "" : "animate-pulse"}` : "border-amber-400/40 bg-amber-400/10"}`}>{props.processing || importacao ? <Loader2 className="animate-spin text-amber-300" size={36}/> : props.semMicrofone ? <MicOff className="text-red-300" size={36}/> : <Mic className={props.recording ? "text-red-300" : "text-amber-300"} size={36}/>}</div>;
  // Gravando, a bolha que reage à voz; sem ela ouvir (sem Web Audio, o iPhone
  // sem o toque), o círculo de sempre (components/BolhaDaVoz.tsx).
  const bolhaOuCirculo = props.recording && !props.processing && !importacao && !props.semMicrofone && props.fluxoAoVivo
    ? <BolhaDaVoz fluxo={props.fluxoAoVivo} pausada={props.paused} circulo={circuloDoMicrofone}/>
    : circuloDoMicrofone;
  return <main className="min-h-screen flex items-center justify-center p-4 bg-transparent text-white">
    <div className="w-full max-w-xl rounded-3xl border border-white/10 bg-[#211e1b]/90 p-6 md:p-8 shadow-2xl">
      <button disabled={locked} onClick={props.onBack} className="inline-flex items-center gap-2 text-sm text-white/55 hover:text-white disabled:opacity-40"><ArrowLeft size={16}/> {t("meetings.back")}</button>
      <p className="text-amber-300 text-xs font-semibold tracking-wide mt-6">{t("meetings.newMeetingEyebrow")}</p>
      <h1 className="text-2xl font-bold mt-1">{t("meetings.recorderTitle")}</h1>
      <div className="mt-7 space-y-5">
        {/* Gravar com um toque (26/11/2026): a gravação não pede o título
            antes; o nome vem no fim (NomearReuniao). Só o documento, que é
            outro caminho, ainda o pede aqui. A faixa da reunião da agenda fica
            nos dois: é ela que dá o título da agenda à gravação. */}
        {noDocumento ? <div><label htmlFor="titulo-da-reuniao" className="text-sm text-white/70">{t("meetings.titleLabel")}</label><input id="titulo-da-reuniao" disabled={locked} value={props.title} onChange={e => props.setTitle(e.target.value)} maxLength={TITULO_DA_REUNIAO_MAX} placeholder={t("meetings.titlePlaceholder")} className="mt-2 w-full rounded-xl bg-white/5 border border-white/15 px-4 py-3 outline-none focus:border-amber-300"/>{props.daAgenda}</div> : props.daAgenda}
        <div><label htmlFor="idioma-da-reuniao" className="text-sm text-white/70">{t("meetings.meetingLanguageLabel")}</label>
          {/* G16: "Detectar sozinho", os 10 da tela e os outros idiomas que a IA transcreve. */}
          <SeletorDoIdiomaDaReuniao id="idioma-da-reuniao" desligado={locked} valor={props.idioma} aoMudar={props.setIdioma} className="mt-2 w-full rounded-xl bg-white/5 border border-white/15 px-4 py-3 text-white outline-none focus:border-amber-300"/>
          <DicaDoIdiomaDaReuniao valor={props.idioma} className="text-xs text-white/40 mt-2"/></div>
        {/* O aviso de privacidade também aqui: o login, o Dashboard e o link
            /gravar chegam ao gravador direto, sem passar pela lista, que era o
            único lugar com ele antes de gravar. No documento, o aviso e a
            autorização são os dele (DocumentoParaResumir). */}
        {/* Gravar com um toque (26/11/2026): o aviso inteiro, com a caixa, só
            enquanto a dona não aceitou a versão vigente na conta. Depois, um
            lembrete curto de avisar as pessoas presentes, que não bloqueia, com
            o aviso inteiro a um toque. */}
        {!noDocumento && <>
          {props.avisoJaAceito ? (
            <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80">
              <p><CircleAlert size={17} className="inline mr-2"/>{t("meetings.consentReminder")}</p>
              <details className="mt-2"><summary className="cursor-pointer text-xs text-amber-200/80">{t("meetings.consentNoticeShow")}</summary><p className="mt-2 text-xs text-amber-100/70">{t("meetings.consentNotice")}</p></details>
            </div>
          ) : <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80"><CircleAlert size={17} className="inline mr-2"/>{t("meetings.consentNotice")}</div>}
          {/* O pedido do resumo antes de gravar (H4e). */}
          {props.pedidoDoResumo}
          {!props.avisoJaAceito && <label className="flex items-start gap-3 rounded-xl border border-white/10 p-4 cursor-pointer"><input type="checkbox" checked={props.consent} disabled={locked} onChange={e => props.setConsent(e.target.checked)} className="mt-1 accent-amber-400"/><span className="text-sm text-white/70">{t("meetings.consentAccountCheckboxLabel")}</span></label>}
        </>}
      </div>
      {noDocumento ? <div className="mt-7"><DocumentoParaResumir titulo={props.title} idioma={props.idioma} validarTitulo={props.validarTitulo}
        aoMudarOcupado={setDocumentoOcupado} aoVoltar={() => setModo("gravacao")}
        aoEnviar={meetingId => { setModo("gravacao"); props.onDocumentSent(meetingId); }}/></div> : <>
      <div className="my-9 text-center">{bolhaOuCirculo}<p className="font-mono text-3xl tracking-widest">{formatDuration(props.elapsed)}</p>{props.paused ? <p role="status" className="text-sm text-amber-200 mt-2">{t("meetings.pausedStatus")}</p> : props.semMicrofone ? <p role="status" className="text-sm text-red-200 mt-2">{t("meetings.micLost.status")}</p> : <p className="text-xs text-white/40 mt-2">{t("meetings.recordingLimitInParts", { horas: HORAS_DA_GRAVACAO_EM_PARTES })}</p>}</div>
      {avisarTelaAberta && <div role="note" className="mb-4 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-sm text-amber-100"><CircleAlert size={16} className="inline mr-2"/>{t("meetings.keepScreenOpenNotice")}</div>}
      {props.microphoneIssue && <div className="mb-4 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-sm text-amber-100"><strong>{t("meetings.micPermissionLabel")}</strong> {props.microphoneIssue}</div>}
      <input ref={props.audioInput} type="file" accept={ACEITOS_EM_PARTES} className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) props.onUpload(file); event.currentTarget.value = ""; }}/>
      {importacao ? <ImportacaoEmAndamento andamento={importacao} aoCancelar={props.onCancelImport} telaPodeApagar={telaPodeApagar}/> : props.processing ? <div className="w-full rounded-xl bg-white/8 py-4 text-center text-white/70"><Loader2 className="inline animate-spin me-2" size={17}/>{t("meetings.transcribingStatus")}</div> : props.recording ? <div className="space-y-3">{props.semMicrofone ? <AvisoSemMicrofone bloqueado={!!props.microfoneBloqueado} aoTentarDeNovo={() => props.onRetryMicrophone?.()}/> : props.paused ? <button onClick={props.onResume} className="w-full rounded-xl bg-[#c98f70] text-[#1a120c] font-bold py-4 inline-flex justify-center gap-2"><Play size={19}/> {t("meetings.resumeRecording")}</button> : props.onPause && <button onClick={props.onPause} className="w-full rounded-xl border border-white/20 text-white/80 hover:bg-white/5 py-3 inline-flex justify-center gap-2"><Pause size={18}/> {t("meetings.pauseRecording")}</button>}<button onClick={props.onStop} className="w-full rounded-xl bg-red-500 text-white font-bold py-4 inline-flex justify-center gap-2"><Square size={18}/> {t("meetings.stopRecording")}</button><DescartarGravacao aberta={confirmarDescarte} aoAbrirOuFechar={setConfirmarDescarte} aoDescartar={props.onDiscardRecording}/></div> : <div className="space-y-3"><button onClick={props.onStart} disabled={props.starting} aria-busy={props.starting} className="w-full rounded-xl bg-[#c98f70] text-[#1a120c] font-bold py-4 inline-flex justify-center gap-2 disabled:opacity-60">{props.starting ? <Loader2 className="animate-spin" size={19}/> : <Play size={19}/>} {t("meetings.startRecording")}</button><button disabled={props.starting} onClick={() => props.audioInput.current?.click()} className="w-full rounded-xl border border-white/20 text-white/75 hover:bg-white/5 py-3 inline-flex justify-center gap-2 text-sm disabled:opacity-40"><FileText size={17}/> {t("meetings.uploadAudioButton")}</button>{/* A frase sob o relógio fala só da gravação (G13b): esta diz o teto
          do arquivo enviado, que vai em partes até 12 h em todos os formatos
          (H9a, H9b e H9c). */}<p className="text-xs text-white/40 text-center">{t("meetings.uploadLimit", { horas: HORAS_DA_GRAVACAO_EM_PARTES })}</p>
          {/* H12 e H12b: um PDF ou as fotos de um texto, resumidos como uma reunião. */}
          <button type="button" disabled={props.starting} onClick={() => setModo("documento")} className="w-full rounded-xl border border-white/20 text-white/75 hover:bg-white/5 py-3 inline-flex justify-center items-center gap-2 text-sm disabled:opacity-40"><ScanText size={17}/> {t("meetings.document.openButton")}</button></div>}
      </>}
      {/* Abaixo dos botões. Ao gravar e ao enviar ela fica invisível sem
          perder o lugar: no computador o cartão é centralizado na altura, e
          tirá-la deslocaria o "Encerrar gravação", que nasce no lugar do
          "Iniciar gravação". */}
      {/* G15b: a legenda ao vivo do navegador, o rascunho imediato, logo abaixo
          dos botões. G15a: o texto das partes que a fila já transcreveu (o que
          fica na reunião), enquanto grava. */}
      {props.recording && props.legendaAoVivo}
      {props.recording && props.transcricaoAoVivo}
      <DicaDeInstalacao oculta={locked}/>
    </div>
  </main>;
}

/**
 * O Descartar da gravação em partes e a confirmação dele (G13b). O texto diz
 * que tudo some, inclusive o que já subiu, e que nada vai para a transcrição.
 * É o AlertDialog do projeto (Radix), como o do Sair: o foco começa no botão
 * que NÃO perde o áudio ("Voltar à gravação") e fica preso na confirmação, o
 * fundo fica inerte (fora da árvore de acessibilidade e sem clique), o Esc
 * fecha de qualquer lugar e, ao fechar, o foco volta ao Descartar.
 */
function DescartarGravacao({ aberta, aoAbrirOuFechar, aoDescartar }: { aberta: boolean; aoAbrirOuFechar: (aberta: boolean) => void; aoDescartar: () => void }) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={aberta} onOpenChange={aoAbrirOuFechar}>
      <AlertDialogTrigger asChild>
        <button type="button" className="w-full rounded-xl py-2 text-sm text-white/55 hover:text-red-300 inline-flex justify-center gap-2"><Trash2 size={16}/> {t("meetings.discardRecording")}</button>
      </AlertDialogTrigger>
      <AlertDialogContent className="border-white/15 bg-[#211e1b] text-white rounded-2xl sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-base font-bold text-white">{t("meetings.discardRecordingConfirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription className="text-white/50">{t("meetings.discardRecordingConfirmText")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-row gap-3">
          <AlertDialogCancel className="flex-1 rounded-xl border-white/15 bg-transparent text-white/60 hover:bg-white/8 hover:text-white">
            {t("meetings.discardRecordingCancel")}
          </AlertDialogCancel>
          <AlertDialogAction onClick={aoDescartar} className="flex-1 rounded-xl bg-red-500 font-bold text-white hover:bg-red-400">
            {t("meetings.discardRecording")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function MeetingDetail({ meetingId, onBack, aoExcluir, aoAbrirALixeira, etiquetasSugeridas }: { meetingId: string; onBack: () => void; aoExcluir: () => void; aoAbrirALixeira: () => void; etiquetasSugeridas?: string[] }) {
  const utils = trpc.useUtils();
  const { t, i18n } = useTranslation();
  // Em processamento (inclusive um reprocessamento em segundo plano), o detalhe
  // se atualiza a cada 5 s até a reunião ficar pronta ou falhar. O erro
  // definitivo não se relê: nem a cada 5 s, nem em nova tentativa, nem na
  // volta à aba ou na reconexão. Nessas duas, o padrão do React Query (o
  // QueryClient de main.tsx não o muda) relê a consulta vencida, e a consulta
  // sem dado está sempre vencida.
  const { data, isLoading, isError, error, refetch } = trpc.meetings.get.useQuery({ meetingId }, {
    // A reunião em partes também anda sozinha (a fila do servidor): enquanto
    // grava, recebe ou transcreve, o andamento se atualiza.
    refetchInterval: consulta => {
      const dado = consulta.state.data?.meeting;
      const andando = dado?.status === "processing" || (dado?.audioPipeline === "slices" && (dado.status === "recording" || dado.status === "uploading"));
      return andando && !erroDefinitivoDaReuniao(consulta.state.error) ? 5_000 : false;
    },
    retry: (tentativas, erro) => !erroDefinitivoDaReuniao(erro) && tentativas < 3,
    refetchOnWindowFocus: consulta => !erroDefinitivoDaReuniao(consulta.state.error),
    refetchOnReconnect: consulta => !erroDefinitivoDaReuniao(consulta.state.error),
  });
  // O resumo guardado (H4), de reunião pronta: a fila do servidor o gera em
  // segundo plano, e a tela pergunta de novo a cada 5 s enquanto ele está na
  // fila ou sendo gerado. Lido aqui, e não dentro do resumo, porque o emoji
  // dele vai antes do título da reunião. As decisões (ResumoGuardado) relêem.
  const resumoGuardado = trpc.meetings.resumoGuardado.useQuery({ meetingId }, {
    enabled: data?.meeting.status === "ready",
    // Para em qualquer erro, não só no definitivo: o estado da consulta só
    // guarda o erro que sobreviveu às novas tentativas do retry (um 500, o
    // banco fora do ar), e perguntar a cada 5 s não o cura. A releitura que dá
    // certo (o tentar de novo, a volta à aba, a reconexão) limpa o erro e
    // religa a repetição.
    refetchInterval: consulta => {
      const estado = consulta.state.data?.estado;
      return (estado === "pendente" || estado === "gerando") && !consulta.state.error ? 5_000 : false;
    },
    retry: (tentativas, erro) => !erroDefinitivoDaReuniao(erro) && tentativas < 3,
  });
  // A tradução do resumo (H11) para o idioma de quem lê: mora aqui, e não no
  // resumo, porque o mapa mental usa a mesma. Só com a reunião pronta: em
  // processamento, o resumo é da tentativa anterior e está para ser trocado.
  // Os rótulos do mapa mental pronto (H10), que a aba do mapa informa: a
  // tradução os traduz junto com o resumo, e o mapa que fica pronto depois
  // pede de novo.
  const [rotulosDoMapa, setRotulosDoMapa] = useState<string[]>();
  const traducaoDoResumo = useTraducaoDoResumo({ meetingId }, data?.meeting.status === "ready" ? resumoGuardado.data : undefined, rotulosDoMapa);
  // true só com este detalhe montado e visível: a exclusão que termina depois
  // de a pessoa sair dele não a puxa de volta para a lista. Efeito de layout
  // pelo mesmo motivo do noGravadorAgora: escondido pelo Suspense (a ida a uma
  // tela que ainda carrega), o detalhe só tem os efeitos de layout limpos.
  const montado = useRef(false);
  useLayoutEffect(() => {
    montado.current = true;
    return () => { montado.current = false; };
  }, []);
  // ?t (o segundo de uma fala) e ?q (o termo buscado) vêm dos links para dentro
  // da reunião (Memória, busca, combinados): abrem a transcrição já no ponto.
  // Lidos pelo useSearch, e não uma vez só: o detalhe tem key=id, então um link
  // para esta mesma reunião com outro ?t não remonta a tela (nem corta o áudio),
  // e é aqui que ele chega.
  const busca = useSearch();
  const parametros = useMemo(() => new URLSearchParams(busca), [busca]);
  const segundoPedido = Number(parametros.get("t"));
  const termoPedido = parametros.get("q") ?? "";
  // ?item (um item do resumo guardado, dos links das próximas ações e dos
  // lembretes) abre a aba Resumo, que rola até ele e o destaca; ele vale mais
  // que ?t e ?q para a aba (o ?t ainda leva o player, que serve a todas).
  const itemPedido = parametros.get("item") ?? "";
  // O item até o qual a aba Resumo já rolou: trocar de aba e voltar não rola de
  // novo até ele (como o ?t, que pula uma vez por link).
  const itemJaDestacado = useRef<string | null>(null);
  // O e-mail de retorno (H20): as escolhas, o rascunho e o pedido à IA ficam
  // aqui, e não na aba Resumo, que desmonta na troca de aba. Quem volta antes
  // da resposta ainda vê o "escrevendo", e a resposta acha a tela. O rascunho
  // não vai ao servidor; sair da reunião o descarta.
  const emailDeRetorno = useGuardaDoEmailDeRetorno();
  const pedeTranscricao = (Number.isFinite(segundoPedido) && segundoPedido > 0) || !!termoPedido;
  // Na reunião de documento (H12), "transcript" é a aba do texto do documento,
  // e "pages" a das páginas do arquivo guardado (H12b).
  const [tab, setTab] = useState<"summary" | "transcript" | "pages" | "mindmap" | "contacts">(!itemPedido && pedeTranscricao ? "transcript" : "summary");
  // O player é um só, fixo no rodapé (BarraDoPlayer), para todas as abas.
  const player = useRef<ControleDoPlayer | null>(null);
  const definirPlayer = useCallback((controle: ControleDoPlayer | null) => { player.current = controle; }, []);
  useEffect(() => {
    if (itemPedido) setTab("summary");
    else if (pedeTranscricao) {
      setTab("transcript");
      // O link para um ponto da transcrição volta ao idioma original (abaixo).
      setIdiomaEscolhido(null);
    }
  }, [busca]);
  // O ?t do link leva o player ao ponto quando a parte que cobre o segundo
  // existe. Na reunião que ainda está chegando (gravando, enviando ou
  // transcrevendo), o pulo espera a parte; pronta, vai à mais próxima. Cada
  // link diferente pula uma vez: o mesmo ?t de novo (o mesmo endereço) não muda
  // a busca e não pula outra vez — o "▶" dentro da reunião fala direto com o
  // player, sem passar por aqui.
  const buscaJaAtendida = useRef<string | null>(null);
  // O ?q sem ?t (o resultado da busca entre as reuniões, defeito 1 do teste
  // manual T50): o player vai ao começo da primeira fala com o termo, a mesma
  // que a transcrição rola até a vista e marca.
  const segmentosDoDado = data?.transcript?.segments;
  const segundoDoTermo = useMemo(() => {
    if (!termoPedido.trim()) return NaN;
    const segmentos = segmentosValidos(segmentosDoDado);
    const indice = primeiraFalaComOTermo(segmentos, termoPedido);
    return indice >= 0 ? segmentos[indice].inicio : NaN;
  }, [segmentosDoDado, termoPedido]);
  const segundoDoLink = Number.isFinite(segundoPedido) && segundoPedido > 0 ? segundoPedido : segundoDoTermo;
  const partesDoDado = data?.recording?.partes ?? (data?.recording ? [{ inicioSegundos: 0, duracaoSegundos: data.recording.durationSeconds }] : []);
  const cobreOPedido = partesDoDado.some(parte => segundoDoLink >= parte.inicioSegundos && segundoDoLink < parte.inicioSegundos + parte.duracaoSegundos);
  const statusDaReuniao = data?.meeting.status;
  const aindaChegando = statusDaReuniao === "recording" || statusDaReuniao === "uploading" || statusDaReuniao === "processing";
  useEffect(() => {
    if (!player.current || buscaJaAtendida.current === busca || !(Number.isFinite(segundoDoLink) && segundoDoLink > 0)) return;
    if (!cobreOPedido && aindaChegando) return;
    buscaJaAtendida.current = busca;
    player.current.irPara(segundoDoLink);
  }, [busca, partesDoDado.length, cobreOPedido, aindaChegando, segundoDoLink]);
  const [falhaNoAudio, setFalhaNoAudio] = useState(false);
  // D2: a voz que o player toca sozinha (nula: todas). A transcrição a escolhe
  // e mostra só as falas dela; a barra do player diz qual é, em qualquer aba.
  const [soAVoz, setSoAVoz] = useState<string | null>(null);
  // H18: a dona edita a transcrição. A barra liga a edição; cada mudança vai
  // ao servidor com a revisão que o detalhe leu, uma de cada vez.
  const [editandoTranscricao, setEditandoTranscricao] = useState(false);
  const edicaoDaTranscricao = useEdicaoDaTranscricao(meetingId, data?.transcript);
  // O idioma RESOLVIDO: o pedido pode ser regional ("en-US") e cair fora da
  // lista, mandando a tradução para pt-BR com a tela em inglês.
  const idiomaAtual = i18n.resolvedLanguage ?? i18n.language;
  const initialLanguage = LANGUAGES.some(language => language.code === idiomaAtual) ? idiomaAtual : "pt-BR";
  // O idioma em que a reunião foi transcrita é o original: escolhê-lo mostra a
  // transcrição como está, e os outros pedem tradução. Reunião antiga guarda 'pt'.
  // G16: o original pode ser um idioma fora dos 10 da tela (o italiano, o
  // coreano), que a lista de tradução ganha como opção à parte.
  const idiomaOriginal = codigoDoIdiomaFalado(data?.transcript?.language) ?? IDIOMA_DA_REUNIAO_PADRAO;
  // A tradução abre no idioma da tela, até a dona escolher outro. O link para
  // um ponto da transcrição (?q da busca entre as reuniões, ?t da Memória e dos
  // combinados) abre no ORIGINAL: o termo buscado e as falas com o tempo só
  // existem nele, e a tradução no idioma da tela mostraria o texto corrido, sem
  // o termo. Com o original, nenhum pedido de tradução sai antes da escolha.
  const [idiomaEscolhido, setIdiomaEscolhido] = useState<string | null>(null);
  const translationLanguage = idiomaEscolhido ?? (pedeTranscricao && data?.transcript ? idiomaOriginal : initialLanguage);
  const setTranslationLanguage = setIdiomaEscolhido;
  // O "Ver original" some com o aviso de tradução e deixa o foco aqui (T25).
  const seletorDaTraducao = useRef<HTMLSelectElement>(null);
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  // Reunião longa: o servidor traduz em segundo plano e responde "em andamento";
  // a tela pergunta de novo a cada 5 s até a tradução chegar.
  const traducaoLonga = useNovaTentativa(`${meetingId}|${translationLanguage}`);
  // Excluir apaga áudio, transcrição, traduções e sugestões de uma vez, sem
  // volta — e o botão fica ao lado do selo de status, onde um clique por
  // engano é fácil. O mutate só sai do botão do modal.
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const decideEntity = trpc.meetings.decideEntity.useMutation({ onSuccess: () => utils.meetings.get.invalidate({ meetingId }) });
  // Meu Network Inteligente: o que a IA propôs de O Que Tenho / O Que Preciso
  // para cada pessoa da reunião, ainda pendente de confirmação.
  // Com o id da URL, o link cortado também chega aqui: BAD_REQUEST é definitivo,
  // sem nova tentativa nem releitura na reconexão.
  const pendenciasDaReuniao = trpc.networkInteligente.pendencias.useQuery({ meetingId }, {
    refetchOnWindowFocus: false,
    refetchOnReconnect: consulta => !linkDeReuniaoInvalido(consulta.state.error),
    retry: (tentativas, erro) => !linkDeReuniaoInvalido(erro) && tentativas < 3,
  });
  // N5: a pessoa cujo "Vincular a um contato" está aberto (uma por vez).
  const [vinculando, setVinculando] = useState<string | null>(null);
  // Recusada (CONFLICT: já decidida em outra aba), a tela relê o estado real da sugestão.
  const decideContact = trpc.meetings.decideContactSuggestion.useMutation({
    onError: erro => toast.error(traduzirMensagemDoServidor(erro.message, t) || t("meetings.meetingNotFound")),
    onSettled: () => { setVinculando(null); void utils.meetings.get.invalidate({ meetingId }); void pendenciasDaReuniao.refetch(); },
  });
  // Um item decidido muda o que espera a dona e, confirmado, as conexões desta reunião.
  const depoisDeDecidirItem = () => {
    void pendenciasDaReuniao.refetch();
    void utils.meetings.conexoes.invalidate({ meetingId });
  };
  // A resposta da tradução é aplicada no callback do próprio mutate (lá embaixo),
  // que só dispara para o ÚLTIMO pedido: a tradução de uma transcrição trocada
  // por um reprocessamento, chegando atrasada, não sobrescreve a da nova.
  const translateTranscript = trpc.meetings.translateTranscript.useMutation({
    onError: error => toast.error(traduzirMensagemDoServidor(error.message, t) || t("meetings.translateError")),
  });
  const deleteMeeting = trpc.meetings.delete.useMutation({
    onSuccess: async () => { await utils.meetings.list.invalidate(); toast.success(t("meetings.deleteSuccess")); if (montado.current) aoExcluir(); },
    onError: error => { setConfirmarExclusao(false); toast.error(traduzirMensagemDoServidor(error.message, t) || t("meetings.deleteError")); },
  });
  // O "Excluir" da reunião manda para a lixeira (H7d): ela fica lá por 30 dias,
  // e o aviso traz o "Desfazer". Só a gravação em partes ainda no ar é
  // excluída na hora (deleteMeeting), como antes: ela não vai para a lixeira.
  const mandarParaALixeira = trpc.meetings.mandarParaALixeira.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.meetings.list.invalidate(), utils.meetings.pastas.invalidate(), utils.meetings.lixeira.invalidate()]);
      toast.success(t("meetings.trash.movedOne"), {
        duration: 10_000,
        action: { label: t("meetings.trash.undo"), onClick: () => void restaurarComAviso(utils, [meetingId], t) },
      });
      if (montado.current) aoExcluir();
    },
    onError: erro => { setConfirmarExclusao(false); toast.error(avisoDaRecusaDaLixeira(erro, t, t("meetings.trash.error"))); },
  });
  const reprocessar = trpc.meetings.reprocess.useMutation({
    onSuccess: () => {
      toast.success(t("meetings.reprocessStarted"));
      // O servidor já tomou a reunião: a tela vira 'processing' na hora, sem
      // esperar a releitura. O botão some, a consulta de 5 s liga e uma falha
      // rápida (áudio ausente no bucket) ainda chega como aviso de término.
      utils.meetings.get.setData({ meetingId }, anterior => anterior && {
        ...anterior,
        meeting: { ...anterior.meeting, status: "processing" as const, processingError: null },
      });
    },
    onError: erro => toast.error(mensagemDoReprocesso(t, erro)),
    // Aceito ou recusado, o estado real (processando, ou já pronta) vem do servidor.
    onSettled: () => { void utils.meetings.get.invalidate({ meetingId }); void utils.meetings.list.invalidate(); },
  });
  // O "Tentar de novo" da reunião que veio de um vídeo do YouTube (H13): não há
  // áudio guardado, e o servidor lê o vídeo outra vez pela URL. Como o
  // reprocesso, a tela vira 'processing' na hora; a recusa (o teto de vídeos
  // por dia, por exemplo) sai traduzida pelo código.
  const refazerVideo = trpc.meetings.refazerVideoDoYoutube.useMutation({
    onSuccess: () => {
      toast.success(t("meetings.youtube.retryStarted"));
      utils.meetings.get.setData({ meetingId }, anterior => anterior && {
        ...anterior,
        meeting: { ...anterior.meeting, status: "processing" as const, processingError: null },
      });
    },
    onError: erro => toast.error(fraseDoPedidoDoYoutube(erro, t)),
    onSettled: () => { void utils.meetings.get.invalidate({ meetingId }); void utils.meetings.list.invalidate(); },
  });

  // O reprocessamento termina sem ninguém esperando a mutation: quem avisa é a
  // troca de status que a consulta periódica traz.
  const statusAnterior = useRef<string | undefined>(undefined);
  useEffect(() => {
    const status = data?.meeting.status;
    if (statusAnterior.current === "processing" && status === "ready") {
      toast.success(ehReuniaoDeDocumento(data?.meeting.origem) ? t("meetings.document.processedSuccess") : t("meetings.processedSuccess"), avisoDaReuniao("processada", meetingId));
      setTab("summary");
      // As pendências de Tenho/Preciso foram lidas antes do fim, com as pessoas
      // da tentativa anterior (ou nenhuma), e a consulta não se relê sozinha. O
      // reset tira o dado velho da tela (vira "carregando", não FALTANDO) e relê.
      void utils.networkInteligente.pendencias.reset({ meetingId });
    } else if (statusAnterior.current === "processing" && status === "failed") {
      // A causa gravada, e não a frase genérica: com o mesmo id, este aviso troca
      // o do fim do envio, que trazia a causa enviada pelo servidor.
      toast.error(causaDaFalha(t, data?.meeting.processingError) ?? t("meetings.processError"), avisoDaReuniao("falhou", meetingId));
    }
    statusAnterior.current = status;
  }, [data?.meeting.status]);

  // Em processamento, a transcrição na tela é da tentativa anterior e está para
  // ser trocada: traduzir agora gastaria IA com um texto que vai sumir.
  const processandoAgora = data?.meeting.status === "processing";
  useEffect(() => {
    if (!data?.transcript || translationLanguage === idiomaOriginal || processandoAgora) { traducaoLonga.parar(); setTranslatedText(null); return; }
    // A tradução anterior sai antes do pedido novo: se ele falhar (cota, prazo),
    // a tela mostra a transcrição original, não a tradução de outro texto.
    setTranslatedText(null);
    translateTranscript.mutate(
      { meetingId, language: translationLanguage as IdiomaDaReuniao },
      {
        onSuccess: result => {
          if (result.emAndamento) return traducaoLonga.agendar();
          traducaoLonga.parar();
          setTranslatedText(result.text);
        },
        onError: () => traducaoLonga.parar(),
      },
    );
  }, [data?.transcript?.id, meetingId, translationLanguage, processandoAgora, idiomaOriginal, traducaoLonga.tentativa]);

  // Erro antes do spinner: com isLoading false e data undefined a consulta
  // falhada caía no ramo abaixo e a usuária via um círculo girando para
  // sempre, sem saber que a reunião existe e o servidor é que não respondeu.
  // Com dado na tela, só NOT_FOUND troca a tela pelo erro: uma consulta periódica
  // que falha por deploy ou limite de requisições mantém o dado anterior, e
  // esconder a reunião justo enquanto ela processa seria pior. Já a reunião
  // excluída em outro lugar não pode ficar "processando" para sempre.
  // Reunião que não existe (excluída, de outra dona) e link cortado são
  // definitivos: um aviso no idioma da tela, sem "tentar de novo". A frase do
  // servidor vem em português, e a do zod em JSON.
  // A reunião da própria dona que está na lixeira (H7d) não é "não
  // encontrada": a guarda devolve o código dela, e a tela diz que está na
  // lixeira, com o restaurar ali mesmo.
  if (isError && ehReuniaoNaLixeira(error)) return <main className="min-h-screen p-4 md:p-8 text-white bg-transparent"><div className="max-w-5xl mx-auto">
    <button onClick={onBack} className="inline-flex items-center gap-2 text-sm text-white/55 hover:text-white mb-6"><ArrowLeft size={16}/> {t("meetings.allMeetings")}</button>
    <ReuniaoNaLixeira meetingId={meetingId} aoAbrirALixeira={aoAbrirALixeira}/>
  </div></main>;
  if (isError && (linkDeReuniaoInvalido(error) || reuniaoNaoExiste(error))) return <main className="min-h-screen p-4 md:p-8 text-white bg-transparent"><div className="max-w-5xl mx-auto">
    <button onClick={onBack} className="inline-flex items-center gap-2 text-sm text-white/55 hover:text-white mb-6"><ArrowLeft size={16}/> {t("meetings.allMeetings")}</button>
    <div role="alert" className="rounded-2xl border border-white/10 bg-white/[0.035] p-6 text-sm text-white/70">{reuniaoNaoExiste(error) ? t("meetings.meetingNotFound") : t("meetings.invalidMeetingLink")}</div>
  </div></main>;
  if (isError && !data) return <main className="min-h-screen p-4 md:p-8 text-white bg-transparent"><div className="max-w-5xl mx-auto">
    <button onClick={onBack} className="inline-flex items-center gap-2 text-sm text-white/55 hover:text-white mb-6"><ArrowLeft size={16}/> {t("meetings.allMeetings")}</button>
    <ErroDeConsulta erro={error} aoTentarDeNovo={() => refetch()} />
  </div></main>;
  if (isLoading || !data) return <main className="min-h-screen grid place-items-center text-white"><Loader2 className="animate-spin"/></main>;
  const { meeting, transcript, entities, suggestions, recording, recordingExpired, recordingDeletionPending, audioParaBaixar, andamento } = data;
  // A reunião que nasceu de um documento (H12 e H12b): sem áudio nem player; o
  // texto lido fica na aba do texto, página a página, e o arquivo na das páginas.
  const ehDocumento = ehReuniaoDeDocumento(meeting.origem);
  const { documento, documentoExpirado, documentoSaindo } = data;
  const paginasDoTexto = ehDocumento ? paginasDoDocumento(transcript?.segments) : [];
  const documentoAusente = meeting.processingError === "DOCUMENTO_AUSENTE";
  const partesParaOuvir = recording?.partes ?? (recording ? [{ seq: 0, url: recording.url, mimeType: recording.mimeType, inicioSegundos: 0, duracaoSegundos: recording.durationSeconds }] : []);
  // A reunião que veio de um vídeo do YouTube (H13) não tem áudio nem player: o
  // "▶" de cada fala, item e citação abre o vídeo no segundo dela, numa aba nova.
  const idDoVideo = idDoVideoDaReuniao(meeting);
  const linkDoTempo = idDoVideo ? (segundo: number) => linkDoYoutubeNoSegundo(idDoVideo, segundo) : undefined;
  // As falas com falante e tempo (a transcrição em partes); a de antes é texto corrido.
  const falas = segmentosValidos(transcript?.segments);
  const mostraFalas = falas.length > 0 && translationLanguage === idiomaOriginal;
  // Os nomes das vozes como a dona as vê (H3c: com as contas ligadas; o
  // servidor de antes manda só os nomes livres), com as vozes juntadas
  // mostradas como a principal, e o nome na tela da voz que toca sozinha (D2).
  const vozesDaDona = meeting.vozes ?? { nomes: nomesDosFalantes(meeting.speakerNames), juntadas: {} };
  const nomesDasVozes = nomesComJuntadas(vozesDaDona.nomes, vozesDaDona.juntadas, n => t("meetings.speakerLabel", { n }));
  const rotuloDaVoz = (falante: string) => nomesDasVozes[falante] ?? t("meetings.speakerLabel", { n: Number(falante.replace(/^F/, "")) || 0 });
  const displayTranscript = translationLanguage === idiomaOriginal ? transcript?.transcript : translatedText;
  // A tela mostra a tradução da IA, ou espera a da reunião longa (T25): o aviso
  // diz que é tradução e leva ao original. A tradução que falhou deixa o
  // original em texto corrido, sem aviso; o "Traduzindo" curto já diz o que é.
  const traducaoNaTela = !!transcript && translationLanguage !== idiomaOriginal && (!!translatedText || traducaoLonga.aguardando);
  // Destaques valem só para o texto original: os valores extraídos pela IA não
  // batem com o texto traduzido.
  const segmentos = transcript && translationLanguage === idiomaOriginal
    ? segmentarTranscricao(transcript.transcript, entities)
    : null;
  const tiposPresentes = segmentos
    ? Array.from(new Set(segmentos.flatMap(s => (s.tipo ? [s.tipo] : []))))
    : [];
  const emProcessamento = meeting.status === "processing";
  // O "Excluir" manda para a lixeira (H7d), também em processamento: desabilitar
  // o botão deixava uma reunião morta pelo deploy presa até a varredura passar,
  // e o trabalho em curso termina e fica guardado nela, sem aparecer. Só a
  // gravação em partes ainda no ar é excluída na hora (o servidor relê o status
  // antes de gravar e compensa o que já gravou, então nada fica órfão).
  const vaiParaALixeira = podeIrParaALixeira(meeting);
  const excluindo = deleteMeeting.isPending || mandarParaALixeira.isPending;
  // O áudio sumiu do bucket: reprocessar de novo não adianta.
  const audioGuardadoAusente = meeting.processingError === MENSAGEM_AUDIO_GUARDADO_AUSENTE;
  // H8c: baixar o áudio só com a gravação encerrada (gravando ou recebendo
  // partes, o arquivo sairia pela metade) e com o áudio guardado (desde
  // 26/11/2026 ele fica até a dona excluir a reunião). O servidor recusa os
  // mesmos casos com código traduzido (server/baixar-audio-da-reuniao.ts). O
  // botão segue o `audioParaBaixar` do servidor, e não a gravação que toca: as
  // partes que falharam na IA não tocam no player, mas o áudio delas está
  // guardado e sai no arquivo (na reunião que falhou inteira, só ele existe).
  const podeBaixarAudio = !!audioParaBaixar && meeting.status !== "recording" && meeting.status !== "uploading";
  const botaoDoAudio = podeBaixarAudio && audioParaBaixar
    ? <BaixarAudioDaReuniao meetingId={meetingId} duracaoSegundos={audioParaBaixar.duracaoSegundos}
        nomeSugerido={nomeDoArquivo({ titulo: meeting.title, criadaEm: meeting.createdAt })}/>
    : null;
  // O áudio que o reprocesso relê é o guardado no bucket, e não só o que toca:
  // as partes que falharam na IA não tocam no player, mas o servidor as
  // reprocessa (reprocessarEmPartes, pela mesma regra do "Baixar o áudio",
  // server/audio-guardado-das-partes.ts). Pela gravação que toca, a reunião que
  // falhou inteira dizia que não havia áudio guardado e mandava a dona apagar
  // a reunião, logo acima da seção que oferecia baixar esse mesmo áudio. O
  // servidor manda o `audioParaBaixar` sempre que há o que tocar; a gravação
  // fica só de reserva.
  const audioGuardado = audioParaBaixar ?? recording;
  const motivoDaFalha = causaDaFalha(t, meeting.processingError) ?? t("meetings.processingFailedFallback");
  // Resumo e perguntas leem a transcrição: só com a reunião pronta e com texto.
  const prontaComTranscricao = meeting.status === "ready" && !!transcript?.transcript?.trim();
  // H18: a dona edita a transcrição da reunião pronta, vendo o original (a
  // tradução é só para ler). O documento não se edita. Os trechos que ela já
  // mudou levam a marca "editado", com o original da IA, pela posição. Na
  // tradução, que é a vista padrão da reunião em outro idioma, a barra mostra
  // "Editar a transcrição" com a frase de que a edição abre o original: o botão
  // volta ao original e abre a edição (antes, ele sumia sem nenhuma dica).
  const transcricaoEditavel = meeting.status === "ready" && !ehDocumento && !!transcript;
  const naTraducaoDaTranscricao = translationLanguage !== idiomaOriginal;
  const podeEditarATranscricao = transcricaoEditavel && !naTraducaoDaTranscricao;
  const editandoATranscricao = editandoTranscricao && podeEditarATranscricao;
  // As falas com a voz juntada trocada pela principal (H3c), como na tela da
  // participante e na consulta da administração: o tempo de fala e o "ouvir só
  // esta voz" somam as duas. Na edição, as vozes de verdade: o trecho mostra e
  // troca a voz que está gravada nele.
  const falasDasVozes = editandoATranscricao ? falas : falasComJuntadas(falas, vozesDaDona.juntadas);
  const edicaoLida = transcript?.edicao ?? EDICAO_VAZIA;
  const originaisDaEdicao = new Map(edicaoLida.originais.map(original => [original.indice, { texto: original.texto, falante: original.falante }]));
  // Onde a substituição procura: os textos dos trechos, ou o texto corrido.
  const textosDaEdicao = falas.length ? falas.filter(fala => !fala.lacuna).map(fala => fala.texto) : [transcript?.transcript ?? ""];
  // O texto e a voz do mesmo trecho são dois pedidos, em sequência.
  const salvarTrecho = async (indice: number, mudancas: { texto?: string; falante?: string }) => {
    if (mudancas.texto !== undefined && !(await edicaoDaTranscricao.editar({ tipo: "texto", indice, texto: mudancas.texto }))) return false;
    if (mudancas.falante !== undefined && !(await edicaoDaTranscricao.editar({ tipo: "voz", indice, falante: mudancas.falante }))) return false;
    return true;
  };
  // O resumo pronto saiu de uma versão da transcrição anterior à edição da
  // dona: a tela oferece refazê-lo, no resumo e na transcrição.
  const resumoDeOutraVersao = meeting.status === "ready" && !!resumoGuardado.data?.transcricaoEditadaDepois;
  // O resumo na fila com a versão anterior guardada: é o refazer (o "Refazer o
  // resumo" depois da edição, ou o "Refazer como…"). A aba Resumo já diz isso;
  // a da transcrição também, porque é nela que a dona edita e pede (T51).
  const resumoSendoRefeito = meeting.status === "ready" && !!resumoGuardado.data?.versaoAnterior
    && (resumoGuardado.data.estado === "pendente" || resumoGuardado.data.estado === "gerando");
  // O emoji do resumo vai antes do título, como no app de referência da cliente.
  const emojiDoResumo = meeting.status === "ready" ? resumoGuardado.data?.emoji ?? null : null;
  // Quem participou primeiro; quem só foi citada, à parte. Sugestão sem a marca
  // (anterior a ela) fica com as participantes, como sempre ficou.
  const citadas = suggestions.filter(suggestion => suggestion.presence === "mentioned");
  const participantes = suggestions.filter(suggestion => suggestion.presence !== "mentioned");
  // Os itens (Tenho/Preciso) de todas as pessoas que ainda esperam a dona.
  const itensEsperando = (pendenciasDaReuniao.data ?? []).filter(item => item.campo === "tenho" || item.campo === "preciso").length;
  // O que já foi decidido sobre a pessoa, em palavras (N5: "É você" e "Vinculada a…").
  const statusDaPessoa = (suggestion: (typeof suggestions)[number]) => {
    switch (suggestion.status) {
      case "created": return t("meetings.contactCreatedStatus");
      case "linked": return suggestion.existingContactName ? t("reuniaoNoMatch.statusVinculada", { nome: suggestion.existingContactName }) : t("reuniaoNoMatch.statusVinculadaSemNome");
      case "self": return t("reuniaoNoMatch.statusEVoce");
      default: return t("meetings.ignoredStatus");
    }
  };
  // As quatro saídas da pessoa da reunião (N5): Criar contato, Vincular a um
  // contato, Sou eu e Ignorar. "É você?" aparece quando o nome ou o e-mail
  // batem com os da conta; quem decide é a dona.
  const botoesDaPessoa = (suggestion: (typeof suggestions)[number]) => <div className="flex flex-wrap items-center gap-2">
    <button disabled={decideContact.isPending} onClick={() => decideContact.mutate({ suggestionId: suggestion.id, action: "create" })} className="rounded-lg bg-amber-400 text-[#1a120c] px-3 py-2 text-sm font-bold disabled:opacity-50"><Check size={15} className="inline mr-1"/>{t("meetings.createContactButton")}</button>
    <button type="button" aria-expanded={vinculando === suggestion.id} disabled={decideContact.isPending} onClick={() => setVinculando(atual => atual === suggestion.id ? null : suggestion.id)} className="rounded-lg border border-[#c98f70]/40 px-3 py-2 text-sm text-[#efcba8] disabled:opacity-50"><Link2 size={15} className="inline mr-1"/>{t("reuniaoNoMatch.vincular")}</button>
    {suggestion.pareceSerADona && <span className="text-xs font-semibold text-amber-200">{t("reuniaoNoMatch.eVoce")}</span>}
    <button disabled={decideContact.isPending} onClick={() => decideContact.mutate({ suggestionId: suggestion.id, action: "self" })} className={`rounded-lg px-3 py-2 text-sm disabled:opacity-50 ${suggestion.pareceSerADona ? "border border-amber-300/60 bg-amber-300/10 font-semibold text-amber-100" : "border border-white/15 text-white/70"}`}><UserRound size={15} className="inline mr-1"/>{t("reuniaoNoMatch.souEu")}</button>
    <button disabled={decideContact.isPending} onClick={() => decideContact.mutate({ suggestionId: suggestion.id, action: "ignore" })} className="rounded-lg border border-white/15 px-3 py-2 text-sm text-white/65 disabled:opacity-50"><X size={15} className="inline mr-1"/>{t("meetings.ignoreButton")}</button>
  </div>;
  const cartaoDaSugestao = (suggestion: (typeof suggestions)[number]) => <section key={suggestion.id} className={suggestion.presence === "mentioned" ? "rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-4" : "rounded-2xl border border-white/10 bg-white/[0.035] p-5"}>
    <div className="flex flex-col md:flex-row gap-4 justify-between"><PessoaSugeridaNaReuniao sugestao={suggestion} pendencias={pendenciasDaReuniao.data} aoDecidirItem={depoisDeDecidirItem} />{suggestion.status === "pending" && emProcessamento ? <span className="text-sm text-amber-200/70">{t("meetings.decisionsPaused")}</span> : suggestion.status === "pending" ? botoesDaPessoa(suggestion) : <span className="text-sm text-white/45">{statusDaPessoa(suggestion)}</span>}</div>
    {suggestion.status === "pending" && !emProcessamento && vinculando === suggestion.id && <VincularAContato suggestionId={suggestion.id} ocupado={decideContact.isPending}
      aoEscolher={contactId => decideContact.mutate({ suggestionId: suggestion.id, action: "link", contactId })} aoCancelar={() => setVinculando(null)}/>}
  </section>;
  return <main className={`min-h-screen p-4 md:p-8 text-white bg-transparent ${partesParaOuvir.length ? ESPACO_DA_BARRA_DO_PLAYER : ""}`}><div className="max-w-5xl mx-auto">
    <button onClick={onBack} className="inline-flex items-center gap-2 text-sm text-white/55 hover:text-white mb-6"><ArrowLeft size={16}/> {t("meetings.allMeetings")}</button>
    <div className="flex flex-col md:flex-row justify-between gap-4 mb-6"><div><p className="text-amber-300 text-xs font-semibold">{meeting.shareToken ? t("meetings.share.sharedEyebrow") : t("meetings.privateMeetingEyebrow")}</p><h1 dir="auto" className="text-3xl font-bold mt-1">{emojiDoResumo && <span aria-hidden="true" className="mr-2">{emojiDoResumo}</span>}{meeting.title}</h1><p className="text-sm text-white/45 mt-2">{new Date(meeting.createdAt).toLocaleString(i18n.language)}</p></div><div className="flex flex-wrap items-start gap-2"><span className={`h-fit border rounded-full px-3 py-1 text-xs font-semibold ${statusClass(meeting.status)}`}>{statusLabel(t, meeting.status, ehDocumento)}</span>{/* H8: só a dona baixa o PDF, e só da reunião pronta (o servidor recusa as outras). Sem o resumo lido (ainda chegando, ou a consulta em erro), a contagem é desconhecida, e não zero: o servidor põe no PDF os itens confirmados mesmo assim. */}{meeting.status === "ready" && <ExportarReuniao meetingId={meetingId} confirmados={resumoGuardado.isSuccess ? resumoGuardado.data.itens.filter(item => item.status === "confirmed").length : null}/>}<button onClick={() => setConfirmarExclusao(true)} disabled={excluindo} className="rounded-full border border-red-400/25 px-3 py-1 text-xs text-red-200 hover:bg-red-400/10 disabled:opacity-50">{t("meetings.deleteButton")}</button></div></div>
    {/* O título que a IA sugeriu com o resumo: só sugestão; a dona usa ou mantém o dela. */}
    {meeting.status === "ready" && resumoGuardado.data?.tituloSugerido && <TituloSugerido meetingId={meetingId} emoji={emojiDoResumo} sugestao={resumoGuardado.data.tituloSugerido}/>}
    {/* Os detalhes (H7c): etiquetas, "Onde foi", contato e contexto, em qualquer estado da reunião. Só a dona: o link aberto não os tem. */}
    <DetalhesDaReuniao meetingId={meetingId} etiquetasSugeridas={etiquetasSugeridas}
      detalhes={{ titulo: meeting.title, etiquetas: meeting.etiquetas, ondeFoi: meeting.ondeFoi, contato: meeting.contato, contexto: meeting.contexto }}/>
    {/* Só reunião pronta tem link aberto: o servidor recusa as outras. */}
    {meeting.status === "ready" && <CompartilharReuniao meetingId={meetingId} titulo={meeting.title} token={meeting.shareToken ?? null}
      linkMostraNomes={!!meeting.linkMostraNomes} temNomes={Object.keys(vozesDaDona.nomes).length > 0}
      comSenha={!!meeting.linkComSenha} comAudio={meeting.linkComAudio !== false} documento={ehDocumento} youtube={!!idDoVideo}/>}
    {/* As participantes e "Quem é cada voz" (R1b e H3c): só na reunião pronta, como o link. */}
    {meeting.status === "ready" && <ParticipantesDaReuniao meetingId={meetingId} titulo={meeting.title} falas={falas}
      nomes={vozesDaDona.nomes} nomesLivres={nomesDosFalantes(meeting.speakerNames)} contas={meeting.contasDasVozes ?? {}} juntadas={vozesDaDona.juntadas}
      aoOuvir={partesParaOuvir.length ? segundo => player.current?.irPara(segundo) : undefined}/>}
    {/* H22: o resumo por e-mail, quando já há um resumo gravado (o pronto, ou o anterior enquanto é refeito). A
        origem vai junto, como no Compartilhar: o documento e o vídeo não têm gravação a prometer. */}
    {meeting.status === "ready" && (resumoGuardado.data?.estado === "pronto" || resumoGuardado.data?.versaoAnterior) &&
      <ResumoPorEmail meetingId={meetingId} titulo={meeting.title} linkLigado={!!meeting.shareToken}
        linkComSenha={!!meeting.linkComSenha} linkComAudio={meeting.linkComAudio !== false} documento={ehDocumento} youtube={!!idDoVideo}/>}
    {meeting.status === "failed" && ehDocumento && <div className="mb-6 rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-red-200">
      <p>{motivoDaFalha}</p>
      {/* O documento (H12) se reprocessa pelo arquivo guardado, como o
          áudio. A falha que se repete com o mesmo arquivo (o texto que não cabe numa
          resposta) não tem botão: o motivo já diz o que fazer, e o servidor
          também recusa. */}
      {falhaDoDocumentoSeRepete(meeting.processingError) ? null : documento && !documentoAusente ? (
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-red-100/75">{t("meetings.document.reprocessHint")}</p>
          <button type="button" onClick={() => reprocessar.mutate({ meetingId })} disabled={reprocessar.isPending}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#c98f70] px-4 py-2 text-sm font-bold text-[#1a120c] hover:bg-[#efcba8] disabled:opacity-60">
            <RefreshCw size={15} className={reprocessar.isPending ? "animate-spin" : ""}/> {t("meetings.reprocessButton")}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-red-100/75">{t("meetings.document.reprocessUnavailable")}</p>
      )}
    </div>}
    {meeting.status === "failed" && idDoVideo && <div className="mb-6 rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-red-200">
      <p>{motivoDaFalha}</p>
      {/* O vídeo não fica guardado aqui: tentar de novo lê o vídeo outra vez
          pela URL, e gasta uma vaga do teto de vídeos por dia. A falha que se
          repete com o mesmo vídeo (fala demais, nenhuma fala) não tem botão: o
          motivo já diz o que fazer, e o servidor também recusa. Sem o botão,
          a tela diz por que ele não está ali (T44, 26/11/2026: o teste no
          iPhone procurou o "Tentar de novo" e não soube que faltava de
          propósito). */}
      {erroDoYoutubeSeRepete(meeting.processingError) && <p className="mt-2 text-sm text-red-100/75">{t("meetings.youtube.retryNotOffered")}</p>}
      {!erroDoYoutubeSeRepete(meeting.processingError) && <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-red-100/75">{t("meetings.youtube.retryHint", { n: VIDEOS_DO_YOUTUBE_POR_DIA })}</p>
        <button type="button" onClick={() => refazerVideo.mutate({ meetingId })} disabled={refazerVideo.isPending}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#c98f70] px-4 py-2 text-sm font-bold text-[#1a120c] hover:bg-[#efcba8] disabled:opacity-60">
          <RefreshCw size={15} className={refazerVideo.isPending ? "animate-spin" : ""}/> {t("meetings.youtube.retryButton")}
        </button>
      </div>}
    </div>}
    {meeting.status === "failed" && !ehDocumento && !idDoVideo && <div className="mb-6 rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-red-200">
      <p>{motivoDaFalha}</p>
      {/* Reprocessar só com áudio guardado (desde 26/11/2026 ele fica até a
          dona excluir a reunião). */}
      {audioGuardado && !audioGuardadoAusente ? (
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-red-100/75">{t("meetings.reprocessHint")}</p>
          <button type="button" onClick={() => reprocessar.mutate({ meetingId })} disabled={reprocessar.isPending}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#c98f70] px-4 py-2 text-sm font-bold text-[#1a120c] hover:bg-[#efcba8] disabled:opacity-60">
            <RefreshCw size={15} className={reprocessar.isPending ? "animate-spin" : ""}/> {t("meetings.reprocessButton")}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-red-100/75">{audioGuardado ? t("meetings.reprocessUnavailable") : t("meetings.reprocessNoAudio")}</p>
      )}
    </div>}
    {andamento && (meeting.status === "recording" || meeting.status === "uploading") && <div role="status" className="mb-6 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-amber-100"><Loader2 className="inline animate-spin me-2" size={16}/>
      {andamento.esperadas ? t("meetings.progressUploading", { recebidas: andamento.recebidas, esperadas: andamento.esperadas }) : t("meetings.progressRecording")}
      {andamento.recebidas > 0 && <span className="block mt-1 text-sm text-amber-100/75">{t("meetings.progressTranscribing", { transcritas: andamento.transcritas, total: andamento.esperadas ?? andamento.recebidas })}</span>}
    </div>}
    {emProcessamento && <div role="status" className="mb-6 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-amber-100"><Loader2 className="inline animate-spin me-2" size={16}/>{ehDocumento ? t("meetings.document.readingStatus") : idDoVideo ? t("meetings.youtube.processing") : t("meetings.transcribingStatus")}</div>}
    {/* O documento que não chegou (a aba fechou, a rede caiu no meio): a reunião espera para sempre. */}
    {ehDocumento && meeting.status === "uploading" && <div role="status" className="mb-6 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-amber-100">{t("meetings.document.uploadIncomplete")}</div>}
    <div className="flex gap-2 overflow-x-auto border-b border-white/10 mb-6">{(ehDocumento
      ? [ ["summary", t("meetings.summaryTab"), FileText], ["transcript", t("meetings.document.textTab"), ScanText], ["pages", t("meetings.document.pagesTab"), Files], ["mindmap", t("meetings.mindMapTab"), Network], ["contacts", t("meetings.contactsTab", { count: suggestions.length }), Users] ] as const
      : [ ["summary", t("meetings.summaryTab"), FileText], ["transcript", t("meetings.transcriptTab"), Clock3], ["mindmap", t("meetings.mindMapTab"), Network], ["contacts", t("meetings.contactsTab", { count: suggestions.length }), Users] ] as const).map(([id,label,Icon]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-4 py-3 text-sm border-b-2 ${tab === id ? "border-amber-300 text-amber-300" : "border-transparent text-white/50"}`}><Icon size={16}/>{label}</button>)}</div>
    {tab === "summary" && prontaComTranscricao && <div className="mb-4 space-y-4">
      {/* N5: as conexões privadas que nasceram do que a dona confirmou desta reunião. */}
      <ConexoesGeradasPelaReuniao meetingId={meetingId}/>
      {resumoDeOutraVersao && <AvisoDeResumoDeOutraVersao meetingId={meetingId} resumo={resumoGuardado.data}/>}
      <ResumoGuardado meetingId={meetingId} consulta={resumoGuardado} nomes={nomesDasVozes} itemDestacado={itemPedido || null} registroDoDestaque={itemJaDestacado}
        falantes={falas.map(fala => fala.falante)} aoIrPara={partesParaOuvir.length ? segundo => player.current?.irPara(segundo) : undefined} linkDoTempo={linkDoTempo} traducao={traducaoDoResumo}
        comLinkAberto={!!meeting.shareToken} documento={ehDocumento}/>
      {/* As fotos e os desenhos do resumo (H4g e H4h). */}
      <AnexosDoResumo meetingId={meetingId} comLinkAberto={!!meeting.shareToken}/>
      {/* O e-mail de retorno sai dos itens confirmados: só com o resumo pronto. */}
      {resumoGuardado.data?.estado === "pronto" && <EmailDeRetorno meetingId={meetingId} idiomaDoResumo={resumoGuardado.data.idioma}
        confirmados={resumoGuardado.data.itens.filter(item => item.status === "confirmed").length}
        nomes={nomesDasVozes} guarda={emailDeRetorno}/>}
      <PergunteAReuniao meetingId={meetingId} nomes={nomesDasVozes} documento={ehDocumento}
        aoIrPara={partesParaOuvir.length ? segundo => player.current?.irPara(segundo) : undefined} linkDoTempo={linkDoTempo}/>
    </div>}
    {tab === "summary" && <div className="grid md:grid-cols-2 gap-4"><section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5"><h2 className="text-base font-semibold">{ehDocumento ? t("meetings.document.entitiesHeading") : t("meetings.entitiesHeading")}</h2><div className="flex flex-wrap gap-2 mt-4">{entities.length ? entities.map(entity => { const tipo = TIPOS_DE_ENTIDADE[entity.entityType as TipoEntidade]; return <span key={entity.id} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ${tipo ? tipo.classes : "border border-white/10 bg-white/5 text-white/75"}`}>{tipo && <span className="text-[10px] font-semibold uppercase tracking-wider opacity-75">{t(tipo.chave)}</span>}<span>{entity.value}</span></span>; }) : <p className="text-sm text-white/45">{t("meetings.noEntities")}</p>}</div></section>{ehDocumento ? <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5"><h2 className="text-base font-semibold">{t("meetings.document.fileHeading")}</h2>
      {/* O arquivo do documento (H12b) segue a regra do áudio: fica até a dona excluir a reunião. */}
      <p className="text-sm text-white/50 mt-3">{documento
        ? t("meetings.document.fileStored")
        : documentoExpirado ? t("meetings.document.fileExpired") : documentoSaindo ? t("meetings.document.fileDeletionPending") : t("meetings.document.noFileStored")}</p>
      {documento && <button type="button" onClick={() => setTab("pages")} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm text-white/75 hover:bg-white/5"><Files size={15}/> {t("meetings.document.pagesTab")}</button>}
      <p className="text-sm text-white/50 mt-3">{t("meetings.document.privacyNotice")}</p></section> : <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5">{idDoVideo ? <VideoDoYoutube id={idDoVideo}/> : <><h2 className="text-base font-semibold">{t("meetings.recordingHeading")}</h2>
      {recording ? <>
        {/* O player fica no rodapé (BarraDoPlayer), um só para todas as abas. */}
        <p className="text-xs text-white/45 mt-2">{t("meetings.durationLabel")} {formatDuration(recording.durationSeconds)} {t("meetings.storedUntilDeleted")}</p>
        {/* Só a dona baixa o áudio: este detalhe é o dela, e a página do link aberto (ReuniaoAberta.tsx) não tem o botão. */}
        {botaoDoAudio}
      </> : recordingExpired ? (
        // "A transcrição continua aqui" só é verdade com transcrição, e numa
        // reunião que falhou antes de guardar o áudio não houve gravação apagada.
        <p className="text-sm text-white/50 mt-3">{transcript ? t("meetings.recordingExpiredNotice") : t("meetings.recordingExpiredNoTranscript")}</p>
      ) : recordingDeletionPending ? (
        // Venceu e ainda não saiu do bucket: "foi apagada" só depois que saiu.
        <p className="text-sm text-white/50 mt-3">{t("meetings.recordingDeletionPending")}</p>
      ) : botaoDoAudio ? <>
        {/* Nada toca (as partes falharam na IA), mas o áudio está guardado e se baixa. */}
        <p className="text-sm text-white/50 mt-3">{t("meetings.recordingOnlyToDownload")}</p>
        {botaoDoAudio}
      </> : (
        <p className="text-sm text-white/50 mt-3">{t("meetings.noRecordingStored")}</p>
      )}
      <p className="text-sm text-white/50 mt-3">{t("meetings.privacyNotice")}</p>
      {/* As datas das consultas da administração (R1a): só a data, nunca o motivo nem quem. */}
      <ConsultasDaAdministracao meetingId={meetingId}/></>}</section>}</div>}
    {tab === "transcript" && <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5">
      <h2 className="text-base font-semibold mb-4">{ehDocumento ? t("meetings.document.textTab") : t("meetings.transcriptTab")}</h2>
      {transcript ? <>
        {/* G16: o que a IA reconheceu, com "Detectar sozinho". */}
        <IdiomasDetectados escolha={meeting.language} idiomaDaTranscricao={transcript.language} segmentos={transcript.segments}/>
        <div className="mb-5 rounded-xl border border-amber-300/25 bg-amber-300/10 p-4">
          <p className="font-semibold text-amber-100">{ehDocumento ? t("meetings.document.translateHeading") : t("meetings.translateHeading")}</p>
          <SoNoNavegador><p className="mt-1 text-sm text-amber-100/70">{ehDocumento ? t("meetings.document.translateSubtext") : t("meetings.translateSubtext")}</p></SoNoNavegador>
          <label className="mt-3 flex flex-col gap-2 text-sm text-white/75 sm:flex-row sm:items-center">{t("meetings.targetLanguageLabel")}
            <select ref={seletorDaTraducao} value={translationLanguage} onChange={event => setTranslationLanguage(event.target.value)} className="rounded-lg bg-[#211e1b] border border-white/15 px-3 py-2 text-white">
              <OpcaoDoIdiomaOriginal idioma={idiomaOriginal}/>
              {LANGUAGES.map(language => <option className="bg-white text-[#322C26]" key={language.code} value={language.code}>{language.flag} {language.label}{language.code === idiomaOriginal ? ` ${t("meetings.originalLanguageSuffix")}` : ""}</option>)}
            </select>
          </label>
        </div>
        {traducaoNaTela && <AvisoDeTraducao idioma={translationLanguage} aoVerOriginal={() => setTranslationLanguage(idiomaOriginal)} focoDepois={seletorDaTraducao}/>}
        {resumoDeOutraVersao && <AvisoDeResumoDeOutraVersao meetingId={meetingId} resumo={resumoGuardado.data}/>}
        {resumoSendoRefeito && <AvisoDoResumoSendoRefeito/>}
        {transcricaoEditavel && <BarraDaEdicao edicao={edicaoLida} textos={textosDaEdicao} editando={editandoATranscricao} naTraducao={naTraducaoDaTranscricao}
          aoMudarEditando={editando => {
            // Na tradução, editar volta ao original: a dona edita o que foi falado.
            if (editando && naTraducaoDaTranscricao) setTranslationLanguage(idiomaOriginal);
            setEditandoTranscricao(editando);
          }} comLinkAberto={!!meeting.shareToken} editar={edicaoDaTranscricao.editar} salvando={edicaoDaTranscricao.salvando}/>}
        {traducaoLonga.aguardando ? <div role="status" className="text-white/55"><Loader2 className="inline animate-spin me-2" size={16}/>{t("meetings.translatingLongStatus")}</div> : translateTranscript.isPending ? <div className="text-white/55"><Loader2 className="inline animate-spin me-2" size={16}/>{ehDocumento ? t("meetings.document.translatingStatus") : t("meetings.translatingStatus")}</div> : <>
          {tiposPresentes.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-white/40">{t("meetings.highlightsLabel")}</span>
            {tiposPresentes.map(tipo => <span key={tipo} className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TIPOS_DE_ENTIDADE[tipo].classes}`}>{t(TIPOS_DE_ENTIDADE[tipo].chave)}</span>)}
          </div>}
          {ehDocumento && translationLanguage === idiomaOriginal && paginasDoTexto.length > 0
            // O texto do documento (H12), página a página, com os destaques de cada página.
            ? <TextoDoDocumento paginas={paginasDoTexto} entidades={entities} idPrefixo={`documento-${meetingId}`}/>
            : mostraFalas
            ? <>
              {/* Outro ?q para a mesma reunião remonta a busca com o termo novo. */}
              <TranscricaoPorFalante key={termoPedido} segmentos={falasDasVozes} termoInicial={termoPedido} aoIrPara={partesParaOuvir.length ? segundo => player.current?.irPara(segundo) : undefined} linkDoTempo={linkDoTempo}
                soAVoz={soAVoz} aoOuvirSoAVoz={partesParaOuvir.length ? voz => player.current?.ouvirSoAVoz(voz) : undefined}
                edicao={podeEditarATranscricao ? {
                  originais: originaisDaEdicao, editando: editandoATranscricao, aoSalvarTrecho: salvarTrecho,
                  aoRestaurar: indice => edicaoDaTranscricao.editar({ tipo: "restaurar", indice }),
                } : undefined}
                nomes={nomesDasVozes} nomeNoLink={!meeting.shareToken ? undefined : meeting.linkMostraNomes ? "aparece" : "naoAparece"} aoNomear={async (falante, nome) => {
                  try {
                    await utils.client.meetings.nomearFalante.mutate({ meetingId, falante, nome });
                    await utils.meetings.get.invalidate({ meetingId });
                  } catch (erro) {
                    toast.error(traduzirMensagemDoServidor(erro instanceof Error ? erro.message : "", t) || t("meetings.speakerNameError"));
                    throw erro;
                  }
                }}/>
            </>
            : editandoATranscricao
            // H18: a transcrição sem falas (o envio único) se edita como um texto só.
            ? <EditorDoTextoCorrido texto={transcript.transcript} editar={edicaoDaTranscricao.editar} salvando={edicaoDaTranscricao.salvando}/>
            : segmentos
            ? <p dir="auto" className="whitespace-pre-wrap leading-7 text-white/75">{segmentos.map((s, i) => s.tipo
                ? <mark key={i} title={t(TIPOS_DE_ENTIDADE[s.tipo].chave)} className={`rounded-md px-1 py-0.5 font-medium ${TIPOS_DE_ENTIDADE[s.tipo].classes}`}>{s.texto}</mark>
                : <span key={i}>{s.texto}</span>)}</p>
            : <p dir="auto" className="whitespace-pre-wrap leading-7 text-white/75">{displayTranscript || transcript.transcript}</p>}
        </>}
      </> : meeting.audioPipeline === "slices" && aindaChegando && !ehDocumento
        // G15a: a reunião em partes ainda em andamento (gravando em outra tela,
        // recebendo as últimas partes ou montando a transcrição): o texto das
        // partes que a fila já transcreveu, com o Pergunte sobre ele.
        ? <TranscricaoDuranteAGravacao meetingId={meetingId} comPergunta/>
        : <p className="text-white/45">{ehDocumento ? t("meetings.document.textUnavailable") : t("meetings.transcriptUnavailable")}</p>}
    </section>}
    {/* As páginas do arquivo guardado (H12b), só para a dona e só na reunião de documento. */}
    {tab === "pages" && ehDocumento && <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5">
      <h2 className="text-base font-semibold mb-4">{t("meetings.document.pagesTab")}</h2>
      <PaginasDoDocumento meetingId={meetingId} documento={documento} documentoExpirado={documentoExpirado} documentoSaindo={documentoSaindo}/>
    </section>}
    {/* O mapa mental (H10) lê a transcrição, como o resumo: só com a reunião
        pronta e com texto. A raiz é o título, com o emoji do resumo. */}
    {tab === "mindmap" && (prontaComTranscricao
      ? <MapaMentalDaReuniao meetingId={meetingId} titulo={meeting.title} emoji={emojiDoResumo} traducao={traducaoDoResumo} aoMudarRotulos={setRotulosDoMapa} documento={ehDocumento}/>
      : <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5"><p className="text-sm text-white/50">{ehDocumento ? t("meetings.document.mindMapWait") : t("meetings.mindMap.waitTranscript")}</p></section>)}
    {tab === "contacts" && <div className="space-y-3">
      {itensEsperando > 0 && <p role="status" className="text-sm font-semibold text-amber-200">{t("reuniaoNoMatch.itensEsperando", { quantidade: itensEsperando })}</p>}
      {/* Pendências ainda não lidas: carregando, ou erro com tentar de novo —
          nunca "FALTANDO" nos cartões, que afirmaria que a IA não achou nada. */}
      {suggestions.length > 0 && !pendenciasDaReuniao.data && (pendenciasDaReuniao.isError
        ? <ErroDeConsulta erro={pendenciasDaReuniao.error} aoTentarDeNovo={() => void pendenciasDaReuniao.refetch()} />
        : <p className="text-sm text-white/45"><Loader2 className="inline animate-spin me-2" size={14}/>{t("networkPanel.loading")}</p>)}
      {suggestions.length ? <>
        {participantes.map(cartaoDaSugestao)}
        {/* Quem só foi citada na conversa (achado 7 da bancada de 16/11): à parte e
            compacta, nunca um cartão igual ao das participantes. */}
        {citadas.length > 0 && <section aria-labelledby="pessoas-citadas" className="space-y-3 pt-2">
          <div><h2 id="pessoas-citadas" className="text-sm font-semibold text-white/75">{t("meetings.mentionedHeading")}</h2><SoNoNavegador><p className="mt-1 text-xs text-white/45">{t("meetings.mentionedHelp")}</p></SoNoNavegador></div>
          {citadas.map(cartaoDaSugestao)}
        </section>}
      </> : <div className="rounded-2xl border border-dashed border-white/15 py-14 text-center text-white/45">{t("meetings.noContactSuggestions")}</div>}</div>}

    {/* Confirmação: para a lixeira (H7d), com o prazo e o restaurar; a gravação em
        partes ainda no ar é excluída na hora — molde de Network.tsx, e o texto
        nomeia tudo que some. */}
    {confirmarExclusao && vaiParaALixeira && (
      <div role="dialog" aria-modal="true" aria-labelledby="confirmar-exclusao-reuniao" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
        <div className="bg-[#211e1b] border border-white/15 rounded-2xl p-6 max-w-sm w-full shadow-2xl">
          <h3 id="confirmar-exclusao-reuniao" className="text-base font-bold text-white mb-2">{t("meetings.trash.moveConfirmTitleOne")}</h3>
          <p className="text-sm text-white/50 mb-6">{t("meetings.trash.moveConfirmTextOne")}</p>
          <div className="flex gap-3">
            <button type="button" onClick={() => setConfirmarExclusao(false)} disabled={excluindo} className="flex-1 rounded-xl border border-white/15 py-2.5 text-sm text-white/60 hover:bg-white/8 disabled:opacity-50">
              {t("meetings.deleteConfirmCancel")}
            </button>
            <button type="button" onClick={() => mandarParaALixeira.mutate({ meetingIds: [meetingId] })} disabled={excluindo} className="flex-1 rounded-xl bg-red-500 hover:bg-red-400 py-2.5 text-sm font-bold text-white disabled:opacity-50">
              {t("meetings.trash.moveConfirm")}
            </button>
          </div>
        </div>
      </div>
    )}
    {confirmarExclusao && !vaiParaALixeira && (
      <div role="dialog" aria-modal="true" aria-labelledby="confirmar-exclusao-reuniao" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
        <div className="bg-[#211e1b] border border-white/15 rounded-2xl p-6 max-w-sm w-full shadow-2xl">
          <h3 id="confirmar-exclusao-reuniao" className="text-base font-bold text-white mb-2">{t("meetings.deleteConfirmTitle")}</h3>
          <p className="text-sm text-white/50 mb-6">{t("meetings.deleteConfirmText")}</p>
          <div className="flex gap-3">
            <button type="button" onClick={() => setConfirmarExclusao(false)} disabled={excluindo} className="flex-1 rounded-xl border border-white/15 py-2.5 text-sm text-white/60 hover:bg-white/8 disabled:opacity-50">
              {t("meetings.deleteConfirmCancel")}
            </button>
            <button type="button" onClick={() => deleteMeeting.mutate({ meetingId })} disabled={excluindo} className="flex-1 rounded-xl bg-red-500 hover:bg-red-400 py-2.5 text-sm font-bold text-white disabled:opacity-50">
              {t("meetings.deleteConfirmButton")}
            </button>
          </div>
        </div>
      </div>
    )}
  </div>
    {/* Sem onError o player falha MUDO: sessão vencida, limite de requisições ou
        storage fora do ar desenham os controles e simplesmente não tocam, e a
        usuária não tem o que reportar. */}
    <BarraDoPlayer ref={definirPlayer} partes={partesParaOuvir}
      aviso={falhaNoAudio ? t("meetings.audioLoadError") : null}
      falas={falasDasVozes} soAVoz={soAVoz} rotuloDaVoz={soAVoz ? rotuloDaVoz(soAVoz) : undefined} aoMudarSoAVoz={setSoAVoz}
      aoFalhar={() => setFalhaNoAudio(true)} aoCarregar={() => setFalhaNoAudio(false)}/>
  </main>;
}
