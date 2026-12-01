import type { DailyCall, DailyFatalErrorType, DailyParticipant, DailyTrackState } from "@daily-co/daily-js";

/**
 * O único módulo do client que fala com o Daily, o fornecedor da sala de vídeo
 * (V2 do estudo docs/arquitetura/sala-de-video.md). Entra na chamada com o
 * endereço e a ficha que o servidor emitiu (server/daily.ts) e mostra ao resto
 * da tela só pessoas, trilhas e poucos comandos. Trocar de fornecedor refaz
 * este arquivo, não a tela.
 *
 * Formatos conferidos na documentação do Daily e nos tipos da versão 0.95.0 em
 * 30/11/2026. O SDK entra por import dinâmico, só na hora de entrar, e os testes
 * o trocam por um dublê: nenhum chama o Daily de verdade.
 *
 * `avoidEval` não pode sair: sem ele o SDK executa o código da chamada com
 * Function(), e a CSP da página da sala não tem 'unsafe-eval' (server/_core/csp.ts).
 * Pelo mesmo motivo, nada aqui liga o fundo virtual, o cancelamento de ruído
 * nem o medidor de volume do Daily, que criam workers por blob:.
 */

/** Uma pessoa da chamada, como a tela a mostra. */
export type PessoaNaSala = {
  /** O id da sessão dela na chamada (muda a cada entrada; nunca é o id da conta). */
  id: string;
  /**
   * O id da presença, que o servidor pôs na ficha (o user_id do Daily). Só
   * chega à tela da dona, e só o das outras pessoas: é por ele que ela tira a
   * pessoa certa, mesmo com dois nomes iguais (V3). Nulo em todo o resto.
   */
  presenca: string | null;
  /** O nome que o servidor pôs na ficha; vazio na conta sem nome. */
  nome: string;
  /** É quem está usando esta tela? */
  local: boolean;
  /** A trilha da câmera, quando há imagem para mostrar. */
  camera: MediaStreamTrack | null;
  cameraLigada: boolean;
  microfoneLigado: boolean;
  /** A voz, para tocar; nula em quem usa esta tela, que não se ouve. */
  voz: MediaStreamTrack | null;
  /** A tela que a pessoa compartilha. */
  tela: MediaStreamTrack | null;
  /** O som da aba compartilhada, para tocar; nulo em quem usa esta tela. */
  somDaTela: MediaStreamTrack | null;
};

export type EstadoDaChamada = {
  /** Quem usa esta tela vem primeiro; as outras, pela ordem de entrada. */
  pessoas: PessoaNaSala[];
  /** O id de quem está falando, quando o Daily sabe. */
  quemFala: string | null;
  /** A conexão caiu, e o SDK está tentando voltar sozinho. */
  reconectando: boolean;
  /** Este navegador compartilha a tela? Só no computador; no celular dá só para ver. */
  podeCompartilhar: boolean;
};

/** Por que a chamada acabou (ou não começou), no que muda a frase da tela. */
export type FimDaChamada =
  | "encerrada"
  /** Tirada da chamada. O Daily não diz se foi só esta pessoa ou a sala inteira, e a frase cobre os dois. */
  | "fora"
  | "cheia" | "conexao" | "erro";

/** O que deu errado sem derrubar a chamada. */
export type AvisoDaChamada = "aparelho" | "tela";

export type OuvintesDaChamada = {
  aoMudar: (estado: EstadoDaChamada) => void;
  /** Só depois de entrar, e só quando a chamada acaba sem o `sair()`. */
  aoTerminar: (fim: FimDaChamada) => void;
  aoAvisar: (aviso: AvisoDaChamada) => void;
};

export type ComoEntrar = {
  /** O endereço da sala e a ficha de quem entra, da resposta de salaDeVideo.entrar. */
  url: string;
  ficha: string;
  camera: { ligada: boolean; id: string | null };
  microfone: { ligado: boolean; id: string | null };
};

export type Chamada = {
  estado: () => EstadoDaChamada;
  ligarCamera: (ligada: boolean) => void;
  ligarMicrofone: (ligado: boolean) => void;
  /** Abre a escolha do navegador (a tela, uma janela ou uma aba). Precisa vir do clique. */
  compartilharTela: () => void;
  pararDeCompartilhar: () => void;
  /** Sai e solta a câmera, o microfone e a conexão. Chamar de novo não faz nada. */
  sair: () => Promise<void>;
};

/** A entrada que falhou, ou que a pessoa cancelou antes de terminar. */
export class FalhaAoEntrar extends Error {
  constructor(readonly fim: FimDaChamada | "cancelada") {
    super(`a entrada na chamada falhou (${fim})`);
    this.name = "FalhaAoEntrar";
  }
}

/** O navegador tem o que a chamada precisa? Vale antes de carregar o SDK. */
export function navegadorFazChamada(): boolean {
  return typeof RTCPeerConnection !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

const FIM_POR_ERRO: Record<DailyFatalErrorType, FimDaChamada> = {
  // "Removida da chamada por uma dona", na documentação. O que o SDK recebe
  // quando a sala é apagada só a conta de verdade prova.
  "ejected": "fora",
  "exp-room": "encerrada",
  "no-room": "encerrada",
  "meeting-full": "cheia",
  "connection-error": "conexao",
  // A ficha vale 10 minutos: entrar de novo pede outra. As que ainda não
  // valeriam (nbf) não existem aqui: a sala e a ficha valem desde que nascem.
  "exp-token": "erro",
  "nbf-token": "erro",
  "nbf-room": "erro",
  "not-allowed": "erro",
  // A versão do SDK saiu de linha: só uma PR resolve (o erro vai ao console).
  "end-of-life": "erro",
};

export function fimPeloErro(tipo: DailyFatalErrorType | undefined): FimDaChamada {
  return (tipo && FIM_POR_ERRO[tipo]) || "erro";
}

const ligada = (trilha: DailyTrackState) => trilha.state !== "off" && trilha.state !== "blocked";
// A persistentTrack é a que o Daily recomenda: ela continua a mesma nas quedas
// curtas, e o vídeo não pisca. Só há imagem quando a trilha toca ou oscila.
const trilhaDe = (trilha: DailyTrackState) => trilha.persistentTrack ?? trilha.track ?? null;
const paraMostrar = (trilha: DailyTrackState) => (trilha.state === "playable" || trilha.state === "interrupted" ? trilhaDe(trilha) : null);
const paraTocar = (trilha: DailyTrackState) => (ligada(trilha) ? trilhaDe(trilha) : null);

function pessoaDe(participante: DailyParticipant, souDona: boolean): PessoaNaSala {
  const { audio, video, screenVideo, screenAudio } = participante.tracks;
  return {
    id: participante.session_id,
    presenca: (souDona && !participante.local && participante.user_id) || null,
    nome: participante.user_name ?? "",
    local: participante.local,
    camera: paraMostrar(video),
    cameraLigada: ligada(video),
    microfoneLigado: ligada(audio),
    voz: participante.local ? null : paraTocar(audio),
    tela: paraMostrar(screenVideo),
    somDaTela: participante.local ? null : paraTocar(screenAudio),
  };
}

const entrouEm = (participante: DailyParticipant) => participante.joined_at?.getTime?.() ?? 0;

/** As pessoas da chamada na ordem da tela. */
export function pessoasDaChamada(participantes: Record<string, DailyParticipant>): PessoaNaSala[] {
  const todos = Object.values(participantes);
  // O papel vem da ficha que o servidor emitiu; e quem confere o "Tirar" é ele.
  const souDona = todos.some(participante => participante.local && participante.owner);
  return todos
    .sort((a, b) => Number(b.local) - Number(a.local) || entrouEm(a) - entrouEm(b) || a.session_id.localeCompare(b.session_id))
    .map(participante => pessoaDe(participante, souDona));
}

/** O destroy() do SDK que não responde não pode impedir a pessoa de entrar de novo. */
const ESPERA_PARA_SOLTAR_MS = 5_000;

// O SDK só aceita um objeto de chamada por vez e lança se outro ainda existe.
// Quem sai e entra logo em seguida espera o anterior terminar de se soltar.
let anterior: Promise<void> = Promise.resolve();

/**
 * Entra na chamada. Lança FalhaAoEntrar se não conseguir, ou com "cancelada" se
 * o `sinal` abortar antes do fim; nos dois casos, nada fica ligado.
 */
export async function entrarNaChamada(como: ComoEntrar, ouvintes: OuvintesDaChamada, sinal: AbortSignal): Promise<Chamada> {
  const cancelada = () => new FalhaAoEntrar("cancelada");
  // O código do SDK vem do nosso servidor, com o do site; se não vier, é a rede.
  const sdk = await import("@daily-co/daily-js").catch(() => null);
  if (sinal.aborted) throw cancelada();
  if (!sdk) throw new FalhaAoEntrar("conexao");
  const Daily = sdk.default;

  const esperar = anterior;
  let soltar: () => void = () => undefined;
  anterior = new Promise(pronto => { soltar = pronto; });
  await esperar;

  let chamada: DailyCall;
  try {
    if (sinal.aborted) throw cancelada();
    chamada = Daily.createCallObject({ dailyConfig: { avoidEval: true } });
  } catch (erro) {
    soltar();
    if (erro instanceof FalhaAoEntrar) throw erro;
    console.error("[Sala de vídeo] o SDK não criou a chamada:", erro);
    throw new FalhaAoEntrar("erro");
  }

  let dentro = false;
  let acabou = false;
  let fimRecebido: FimDaChamada | null = null;
  let quemFala: string | null = null;
  const interrompidas = new Set<string>();
  const podeCompartilhar = Daily.supportedBrowser().supportsScreenShare;

  let ultimoEstado: EstadoDaChamada = { pessoas: [], quemFala: null, reconectando: false, podeCompartilhar };
  const estado = (): EstadoDaChamada => {
    // Depois do destroy() o SDK lança em qualquer chamada: fica o último retrato.
    if (!acabou) {
      ultimoEstado = {
        pessoas: pessoasDaChamada(chamada.participants() as Record<string, DailyParticipant>),
        quemFala,
        reconectando: interrompidas.size > 0,
        podeCompartilhar,
      };
    }
    return ultimoEstado;
  };
  const publicar = () => { if (dentro && !acabou) ouvintes.aoMudar(estado()); };

  async function sair(): Promise<void> {
    if (acabou) return;
    acabou = true;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    try {
      // O destroy() já sai da chamada antes de soltar o resto.
      await Promise.race([
        chamada.destroy(),
        new Promise<void>(pronto => { relogio = setTimeout(pronto, ESPERA_PARA_SOLTAR_MS); }),
      ]);
    } catch (erro) {
      console.error("[Sala de vídeo] a chamada não se soltou direito:", erro);
    } finally {
      clearTimeout(relogio);
      soltar();
    }
  }

  function terminar(fim: FimDaChamada) {
    // O nosso próprio sair() também dispara o left-meeting: não é um fim da sala.
    if (acabou) return;
    fimRecebido ??= fim;
    // Antes de entrar, quem conta a falha é o join(), logo abaixo.
    if (!dentro) return;
    void sair();
    ouvintes.aoTerminar(fimRecebido);
  }

  chamada
    .on("participant-joined", publicar)
    .on("participant-updated", publicar)
    .on("participant-left", publicar)
    .on("track-started", publicar)
    .on("track-stopped", publicar)
    .on("active-speaker-change", evento => {
      quemFala = evento?.activeSpeaker?.peerId ?? null;
      publicar();
    })
    .on("network-connection", evento => {
      // Só as duas conexões com o servidor do Daily: a direta entre duas pessoas
      // não é usada (toda sala passa pelo servidor de vídeo).
      if (!evento || (evento.type !== "signaling" && evento.type !== "sfu")) return;
      if (evento.event === "interrupted") interrompidas.add(evento.type);
      else if (evento.event === "connected") interrompidas.delete(evento.type);
      publicar();
    })
    // Também durante o join(), quando o SDK abre os aparelhos: sem este aviso, a
    // pessoa entraria sem som ou imagem achando que está sendo ouvida.
    .on("camera-error", () => { if (!acabou) ouvintes.aoAvisar("aparelho"); })
    .on("nonfatal-error", evento => {
      // Fechar a escolha sem escolher nada é outro evento, e não vira aviso.
      if (dentro && !acabou && evento?.type === "screen-share-error") ouvintes.aoAvisar("tela");
    })
    .on("error", evento => {
      console.error("[Sala de vídeo] a chamada acabou com erro:", evento?.error?.type ?? evento?.errorMsg);
      terminar(fimPeloErro(evento?.error?.type));
    })
    // Depois de um erro este evento também vem; sem erro nem sair(), a sala acabou.
    .on("left-meeting", () => terminar("encerrada"));

  try {
    const aborto = new Promise<never>((_, recusar) => {
      if (sinal.aborted) recusar(cancelada());
      else sinal.addEventListener("abort", () => recusar(cancelada()), { once: true });
    });
    await Promise.race([
      chamada.join({
        url: como.url,
        token: como.ficha,
        startVideoOff: !como.camera.ligada,
        startAudioOff: !como.microfone.ligado,
        // Pelo id, o SDK abre e solta o aparelho sozinho (com a trilha, seria nosso).
        ...(como.camera.id ? { videoSource: como.camera.id } : {}),
        ...(como.microfone.id ? { audioSource: como.microfone.id } : {}),
      }),
      aborto,
    ]);
  } catch (erro) {
    await sair();
    if (erro instanceof FalhaAoEntrar) throw erro;
    throw new FalhaAoEntrar(fimRecebido ?? "erro");
  }
  if (fimRecebido) {
    await sair();
    throw new FalhaAoEntrar(fimRecebido);
  }
  dentro = true;

  return {
    estado,
    ligarCamera: ligadaAgora => { if (!acabou) chamada.setLocalVideo(ligadaAgora); },
    ligarMicrofone: ligadoAgora => { if (!acabou) chamada.setLocalAudio(ligadoAgora); },
    compartilharTela: () => {
      if (acabou) return;
      chamada.startScreenShare({
        displayMediaOptions: {
          // A caixa "compartilhar o som da aba", onde o navegador a oferece. O
          // som do computador inteiro fica fora: levaria de volta as vozes da sala.
          audio: true,
          systemAudio: "exclude",
          // A própria aba da sala viraria um espelho sem fim.
          selfBrowserSurface: "exclude",
          surfaceSwitching: "include",
        },
        // Texto nítido (planilha, documento), e não movimento fluido.
        screenVideoSendSettings: "detail-optimized",
      });
    },
    pararDeCompartilhar: () => { if (!acabou) chamada.stopScreenShare(); },
    sair,
  };
}
