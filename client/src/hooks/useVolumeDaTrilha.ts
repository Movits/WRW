import { useEffect, useState } from "react";

/** Quantos degraus a barra do microfone tem. */
export const DEGRAUS_DO_VOLUME = 5;
const LEITURA_MS = 100;
// A fala perto do aparelho fica entre 0,02 (voz baixa) e 0,2 de amplitude
// (RMS). Abaixo do silêncio é ruído de fundo; acima, até a voz baixa já acende
// o primeiro degrau: uma barra parada faria o microfone parecer quebrado.
const SILENCIO = 0.01;
const GANHO = 25;

/** O degrau (0 a DEGRAUS_DO_VOLUME) de um trecho de som, em amostras de 0 a 255 com o silêncio em 128. */
export function degrauDoVolume(amostras: Uint8Array): number {
  if (!amostras.length) return 0;
  let soma = 0;
  for (let i = 0; i < amostras.length; i++) soma += ((amostras[i] - 128) / 128) ** 2;
  const amplitude = Math.sqrt(soma / amostras.length);
  return amplitude < SILENCIO ? 0 : Math.min(DEGRAUS_DO_VOLUME, Math.ceil(amplitude * GANHO));
}

/**
 * O volume da trilha agora, em degraus, para a barra do microfone da antessala.
 * Não usa o medidor do Daily: ele cria um AudioWorklet por blob:, que a CSP da
 * sala não aceita. Só redesenha quando o degrau muda. Sem trilha, sem Web
 * Audio ou com o Web Audio recusando o microfone, fica em zero.
 */
export function useVolumeDaTrilha(trilha: MediaStreamTrack | null): number {
  const [degrau, setDegrau] = useState(0);
  useEffect(() => {
    setDegrau(0);
    if (!trilha || typeof AudioContext === "undefined") return;
    let contexto: AudioContext | undefined;
    let fonte: MediaStreamAudioSourceNode;
    let analisador: AnalyserNode;
    try {
      contexto = new AudioContext();
      fonte = contexto.createMediaStreamSource(new MediaStream([trilha]));
      analisador = contexto.createAnalyser();
      analisador.fftSize = 512;
      fonte.connect(analisador);
    } catch {
      // O Firefox recusa o microfone com outra taxa de amostragem (um fone
      // Bluetooth, por exemplo). Sem a barra, a pessoa ainda entra na sala.
      void contexto?.close().catch(() => undefined);
      return;
    }
    const aberto = contexto;
    const amostras = new Uint8Array(analisador.fftSize);
    const relogio = setInterval(() => {
      // Sem um toque na página o contexto nasce suspenso em alguns navegadores.
      if (aberto.state === "suspended") void aberto.resume().catch(() => undefined);
      analisador.getByteTimeDomainData(amostras);
      setDegrau(degrauDoVolume(amostras));
    }, LEITURA_MS);
    return () => {
      clearInterval(relogio);
      fonte.disconnect();
      void aberto.close().catch(() => undefined);
    };
  }, [trilha]);
  return degrau;
}
