import { useCallback, useEffect, useRef, useState } from "react";
import {
  entrarNaChamada, FalhaAoEntrar, type AvisoDaChamada, type Chamada, type ComoEntrar, type EstadoDaChamada, type FimDaChamada,
} from "@/lib/sala-do-daily";

export type SituacaoDaChamada =
  /** Antes de entrar; `erro` é o que impediu a última tentativa (do servidor ou da chamada). */
  | { fase: "antessala"; erro: unknown }
  | { fase: "entrando" }
  | { fase: "dentro"; estado: EstadoDaChamada }
  /** Depois de sair; sem `fim`, foi a própria pessoa que saiu. */
  | { fase: "saiu"; fim: FimDaChamada | null };

/**
 * A chamada da sala de vídeo (V2) na vida da página: entrar (a ficha do
 * servidor e depois a chamada), cancelar, sair e voltar à antessala. Sair da
 * página, por qualquer caminho, sai da chamada e solta a câmera e o microfone.
 */
export function useChamadaDaSala() {
  const [situacao, setSituacao] = useState<SituacaoDaChamada>({ fase: "antessala", erro: null });
  const [aviso, setAviso] = useState<AvisoDaChamada | null>(null);
  const chamada = useRef<Chamada | null>(null);
  // A entrada em curso ou a chamada aberta; nula na antessala e depois de sair.
  const tentativa = useRef<AbortController | null>(null);

  const largar = useCallback(() => {
    const aberta = chamada.current;
    chamada.current = null;
    tentativa.current?.abort();
    tentativa.current = null;
    setAviso(null);
    void aberta?.sair();
  }, []);

  useEffect(() => largar, [largar]);

  const entrar = useCallback(async (
    /** Pede a ficha ao servidor, só agora: ela vale 10 minutos. */
    pedirFicha: () => Promise<Pick<ComoEntrar, "url" | "ficha">>,
    aparelhos: Pick<ComoEntrar, "camera" | "microfone">,
  ) => {
    // Dois toques no botão não pedem duas fichas (cada uma ocupa um lugar).
    if (tentativa.current) return;
    const controle = new AbortController();
    tentativa.current = controle;
    const valendo = () => tentativa.current === controle;
    setAviso(null);
    setSituacao({ fase: "entrando" });
    try {
      const { url, ficha } = await pedirFicha();
      if (!valendo()) return;
      const nova = await entrarNaChamada({ url, ficha, ...aparelhos }, {
        aoMudar: estado => { if (valendo() && chamada.current) setSituacao({ fase: "dentro", estado }); },
        aoTerminar: fim => {
          if (!valendo()) return;
          largar();
          setSituacao({ fase: "saiu", fim });
        },
        aoAvisar: novo => { if (valendo()) setAviso(novo); },
      }, controle.signal);
      if (!valendo()) { void nova.sair(); return; }
      chamada.current = nova;
      setSituacao({ fase: "dentro", estado: nova.estado() });
    } catch (erro) {
      // Cancelada, ou outra tela já tomou o lugar: quem fez isso já mudou a fase.
      if (!valendo() || (erro instanceof FalhaAoEntrar && erro.fim === "cancelada")) return;
      tentativa.current = null;
      setSituacao({ fase: "antessala", erro });
    }
  }, [largar]);

  /** Volta à antessala: cancela a entrada em curso ou, depois de sair, deixa entrar de novo. */
  const voltarAAntessala = useCallback(() => {
    largar();
    setSituacao({ fase: "antessala", erro: null });
  }, [largar]);

  const sair = useCallback(() => {
    largar();
    setSituacao({ fase: "saiu", fim: null });
  }, [largar]);

  return {
    situacao,
    /** O último problema que não derrubou a chamada; `dispensarAviso` o tira da tela. */
    aviso,
    dispensarAviso: useCallback(() => setAviso(null), []),
    entrar,
    voltarAAntessala,
    sair,
    // Tentar ligar tira o aviso da tentativa anterior; se falhar de novo, o Daily avisa outra vez.
    ligarCamera: useCallback((ligada: boolean) => { if (ligada) setAviso(null); chamada.current?.ligarCamera(ligada); }, []),
    ligarMicrofone: useCallback((ligado: boolean) => { if (ligado) setAviso(null); chamada.current?.ligarMicrofone(ligado); }, []),
    compartilharTela: useCallback(() => { setAviso(null); chamada.current?.compartilharTela(); }, []),
    pararDeCompartilhar: useCallback(() => chamada.current?.pararDeCompartilhar(), []),
  };
}
