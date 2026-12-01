import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A câmera e o microfone da antessala da sala de vídeo (V2): abre os dois,
 * mostra a prévia, lista os aparelhos, troca, liga e desliga. Não usa o Daily
 * (quem entra na chamada é lib/sala-do-daily.ts): a pessoa testa os aparelhos
 * antes de a tela baixar o código dele, e ninguém vê nem ouve nada.
 *
 * Ao sair da antessala, tudo é solto: a chamada abre os aparelhos de novo, pelo
 * id. Dois fluxos do mesmo aparelho ao mesmo tempo silenciam o primeiro no
 * iPhone, e em alguns computadores a câmera recusa o segundo.
 */

export const TIPOS_DE_APARELHO = ["microfone", "camera"] as const;
export type TipoDeAparelho = (typeof TIPOS_DE_APARELHO)[number];

export type SituacaoDoAparelho =
  | "desligado" | "abrindo" | "pronto"
  /** A pessoa ou o navegador negou a permissão. */
  | "bloqueado"
  | "ausente"
  /** Outro programa está com ele (no Windows, sobretudo a câmera). */
  | "em-uso"
  | "erro";

export type Aparelho = {
  /** A pessoa quer entrar com ele ligado? */
  ligado: boolean;
  /** O escolhido ou o que o navegador abriu; nulo até abrir um. */
  id: string | null;
  situacao: SituacaoDoAparelho;
  /** A trilha da prévia, só com ele pronto. */
  trilha: MediaStreamTrack | null;
};

type PorTipo<T> = Record<TipoDeAparelho, T>;

const INICIAL: PorTipo<Aparelho> = {
  microfone: { ligado: true, id: null, situacao: "abrindo", trilha: null },
  camera: { ligado: true, id: null, situacao: "abrindo", trilha: null },
};

const nomeDoErro = (erro: unknown) => (erro && typeof erro === "object" ? (erro as { name?: unknown }).name : undefined);

/** O erro do getUserMedia no que muda o que a pessoa faz. Os nomes antigos ainda vêm de navegadores velhos. */
export function situacaoPeloErro(erro: unknown): SituacaoDoAparelho {
  switch (nomeDoErro(erro)) {
    case "NotAllowedError": case "SecurityError": case "PermissionDeniedError": return "bloqueado";
    // O Safari dá OverconstrainedError também quando não há câmera nenhuma.
    case "NotFoundError": case "OverconstrainedError": case "DevicesNotFoundError": return "ausente";
    case "NotReadableError": case "AbortError": case "TrackStartError": return "em-uso";
    default: return "erro";
  }
}

/** Já existe permissão para este aparelho? Sem como saber, não: pedir de novo abriria outra pergunta. */
async function jaLiberado(tipo: TipoDeAparelho): Promise<boolean> {
  try {
    const nome = (tipo === "camera" ? "camera" : "microphone") as PermissionName;
    return (await navigator.permissions.query({ name: nome })).state === "granted";
  } catch {
    return false;
  }
}

function restricoes(tipos: readonly TipoDeAparelho[], aparelhos: PorTipo<Aparelho>): MediaStreamConstraints {
  const { camera, microfone } = aparelhos;
  return {
    audio: tipos.includes("microfone") && (microfone.id ? { deviceId: { exact: microfone.id } } : true),
    // Sem escolha, a câmera da frente no celular.
    video: tipos.includes("camera") && {
      ...(camera.id ? { deviceId: { exact: camera.id } } : { facingMode: "user" }),
      width: { ideal: 1280 }, height: { ideal: 720 },
    },
  };
}

const trilhaDe = (fluxo: MediaStream, tipo: TipoDeAparelho) => (tipo === "camera" ? fluxo.getVideoTracks() : fluxo.getAudioTracks())[0];

export function useAparelhosDaSala(ativo: boolean) {
  const [aparelhos, setAparelhos] = useState(INICIAL);
  const [listas, setListas] = useState<PorTipo<MediaDeviceInfo[]>>({ microfone: [], camera: [] });
  // O retrato de agora, para os pedidos que terminam depois de um redesenho.
  const agora = useRef(INICIAL);
  const trilhas = useRef<PorTipo<MediaStreamTrack | null>>({ microfone: null, camera: null });
  // Cada abertura tem um número por aparelho: a que volta depois de outra ter
  // começado (ou de a pessoa desligar ou sair) é solta, e não mostrada.
  const vez = useRef<PorTipo<number>>({ microfone: 0, camera: 0 });

  const mudar = useCallback((tipo: TipoDeAparelho, parte: Partial<Aparelho>) => {
    agora.current = { ...agora.current, [tipo]: { ...agora.current[tipo], ...parte } };
    setAparelhos(agora.current);
  }, []);

  const listar = useCallback(async () => {
    try {
      const lista = await navigator.mediaDevices.enumerateDevices();
      // Antes da permissão o navegador dá entradas sem id: não servem para escolher.
      const doTipo = (kind: MediaDeviceKind) => lista.filter(aparelho => aparelho.kind === kind && aparelho.deviceId);
      setListas({ microfone: doTipo("audioinput"), camera: doTipo("videoinput") });
    } catch {
      // Sem a lista, a pessoa usa o aparelho que o navegador abriu.
    }
  }, []);

  const soltar = useCallback((tipo: TipoDeAparelho) => {
    vez.current[tipo] += 1;
    const trilha = trilhas.current[tipo];
    trilhas.current[tipo] = null;
    trilha?.stop();
  }, []);

  const receber = useCallback((tipo: TipoDeAparelho, trilha: MediaStreamTrack, minhaVez: number) => {
    if (vez.current[tipo] !== minhaVez) { trilha.stop(); return; }
    trilhas.current[tipo] = trilha;
    // O aparelho desconectado, ou a permissão tirada com ele aberto. O nosso stop() não dispara este evento.
    trilha.addEventListener("ended", () => {
      if (trilhas.current[tipo] !== trilha) return;
      trilhas.current[tipo] = null;
      mudar(tipo, { situacao: "ausente", trilha: null });
      void listar();
    });
    mudar(tipo, { situacao: "pronto", trilha, id: trilha.getSettings?.().deviceId || agora.current[tipo].id });
  }, [listar, mudar]);

  const abrir = useCallback(async (tipo: TipoDeAparelho): Promise<void> => {
    soltar(tipo);
    const minhaVez = vez.current[tipo];
    mudar(tipo, { situacao: "abrindo", trilha: null });
    try {
      const fluxo = await navigator.mediaDevices.getUserMedia(restricoes([tipo], agora.current));
      receber(tipo, trilhaDe(fluxo, tipo), minhaVez);
    } catch (erro) {
      if (vez.current[tipo] !== minhaVez) return;
      // O escolhido saiu (o fone desconectado): vale o padrão do navegador.
      if (nomeDoErro(erro) === "OverconstrainedError" && agora.current[tipo].id) {
        mudar(tipo, { id: null });
        return abrir(tipo);
      }
      mudar(tipo, { situacao: situacaoPeloErro(erro), trilha: null });
    }
    await listar();
  }, [listar, mudar, receber, soltar]);

  /** Abre os ligados num pedido só: o navegador pergunta uma vez, e não duas. */
  const abrirJuntos = useCallback(async (): Promise<void> => {
    const tipos = TIPOS_DE_APARELHO.filter(tipo => agora.current[tipo].ligado);
    if (tipos.length < 2) {
      for (const tipo of tipos) await abrir(tipo);
      return;
    }
    for (const tipo of tipos) {
      soltar(tipo);
      mudar(tipo, { situacao: "abrindo", trilha: null });
    }
    const vezes = { ...vez.current };
    try {
      const fluxo = await navigator.mediaDevices.getUserMedia(restricoes(tipos, agora.current));
      for (const tipo of tipos) receber(tipo, trilhaDe(fluxo, tipo), vezes[tipo]);
      await listar();
    } catch (erro) {
      // Um dos dois falhou, e o erro não diz qual: tenta um de cada vez. Se foi a
      // permissão, só o que já está liberado, para não perguntar de novo.
      const negado = situacaoPeloErro(erro) === "bloqueado";
      for (const tipo of tipos) {
        const podeTentar = !negado || await jaLiberado(tipo);
        if (vez.current[tipo] !== vezes[tipo]) continue;
        if (podeTentar) await abrir(tipo);
        else mudar(tipo, { situacao: "bloqueado", trilha: null });
      }
    }
  }, [abrir, listar, mudar, receber, soltar]);

  useEffect(() => {
    if (!ativo) return;
    const aoTrocar = () => { void listar(); };
    void abrirJuntos();
    navigator.mediaDevices?.addEventListener?.("devicechange", aoTrocar);
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", aoTrocar);
      for (const tipo of TIPOS_DE_APARELHO) {
        soltar(tipo);
        mudar(tipo, { situacao: agora.current[tipo].ligado ? "abrindo" : "desligado", trilha: null });
      }
    };
  }, [ativo, abrirJuntos, listar, mudar, soltar]);

  return {
    aparelhos,
    listas,
    alternar: useCallback((tipo: TipoDeAparelho) => {
      if (agora.current[tipo].ligado) {
        soltar(tipo);
        mudar(tipo, { ligado: false, situacao: "desligado", trilha: null });
      } else {
        mudar(tipo, { ligado: true });
        void abrir(tipo);
      }
    }, [abrir, mudar, soltar]),
    escolher: useCallback((tipo: TipoDeAparelho, id: string) => {
      mudar(tipo, { id, ligado: true });
      void abrir(tipo);
    }, [abrir, mudar]),
    tentarDeNovo: useCallback((tipo: TipoDeAparelho) => { void abrir(tipo); }, [abrir]),
  };
}

export type AparelhosDaSala = ReturnType<typeof useAparelhosDaSala>;
