import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * As trilhas da sala de vídeo (V2) nos elementos de vídeo e de áudio. O som vai
 * sempre num <audio> à parte: o <video> fica mudo e, por isso, o navegador
 * sempre o deixa tocar sozinho.
 */

/** A câmera de trás do celular não vira espelho: o que ela mostra tem texto e lado certo. */
export function espelhar(trilha: MediaStreamTrack): boolean {
  return trilha.getSettings?.().facingMode !== "environment";
}

/** A imagem de uma trilha de vídeo, sem som. É decorativa: o nome da pessoa é o rótulo do quadro. */
export function VideoDaTrilha({ trilha, espelhado = false, className }: {
  trilha: MediaStreamTrack;
  espelhado?: boolean;
  className?: string;
}) {
  const elemento = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = elemento.current;
    if (!video) return;
    video.srcObject = new MediaStream([trilha]);
    // Só falha se o elemento sair antes de tocar (a pessoa trocou de tela).
    Promise.resolve(video.play()).catch(() => undefined);
    return () => { video.srcObject = null; };
  }, [trilha]);
  return <video ref={elemento} muted autoPlay playsInline aria-hidden="true" className={cn(className, espelhado && "-scale-x-100")}/>;
}

/** Toca uma voz ou o som da aba compartilhada; avisa quando o navegador só deixa tocar depois de um toque. */
export function SomDaTrilha({ trilha, aoSerBloqueado }: { trilha: MediaStreamTrack; aoSerBloqueado: () => void }) {
  const elemento = useRef<HTMLAudioElement>(null);
  const avisar = useRef(aoSerBloqueado);
  avisar.current = aoSerBloqueado;
  useEffect(() => {
    const audio = elemento.current;
    if (!audio) return;
    audio.srcObject = new MediaStream([trilha]);
    Promise.resolve(audio.play()).catch((erro: unknown) => {
      if (erro instanceof Error && erro.name === "NotAllowedError") avisar.current();
    });
    return () => { audio.srcObject = null; };
  }, [trilha]);
  return <audio ref={elemento} autoPlay/>;
}
