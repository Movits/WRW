import { esperarVagaDeConversao } from "./baixar-audio-da-reuniao";
import { converterParteEmMp3 } from "./conversao-do-audio";
import { TAMANHO_MAXIMO_DA_PARTE } from "./fatias-de-reuniao";
import { storageGetBytes } from "./storage";
import type { AmostraDeVoz, TrechoDaAmostra } from "./transcricao-de-fatia";

/**
 * As amostras das vozes já rotuladas, cortadas do áudio das partes anteriores
 * da reunião, para irem junto no pedido de transcrição da parte seguinte
 * (server/fila-de-transcricao.ts). O contexto da parte guarda só ONDE está cada
 * amostra (TrechoDaAmostra); o áudio é cortado aqui, na hora, das partes já no
 * bucket: nada novo é guardado, e a amostra some com o áudio da reunião.
 *
 * O áudio da amostra é o mesmo que já vai ao Gemini na transcrição da parte de
 * onde ele saiu; nenhum dado novo sai do servidor.
 *
 * Sem a amostra, a parte é transcrita como antes (só com o texto das últimas
 * falas): parte que não foi lida, corte que falhou ou ffmpeg sem vaga viram um
 * aviso no log e uma amostra a menos, nunca a parte parada.
 */
export type DependenciasDasAmostras = {
  ler: (storageKey: string) => Promise<Buffer>;
  cortar: (bytes: Buffer, mimeType: string, segundos: number, opcoes: { inicioSegundos: number }) => Promise<Buffer>;
  vaga: () => Promise<(() => void) | null>;
};

const PADRAO: DependenciasDasAmostras = {
  ler: storageKey => storageGetBytes(storageKey, TAMANHO_MAXIMO_DA_PARTE),
  cortar: (bytes, mimeType, segundos, opcoes) => converterParteEmMp3(bytes, mimeType, segundos, opcoes),
  // A instância tem 1 CPU: cada corte toma uma vaga do mesmo balcão dos ffmpeg
  // do "Baixar o áudio" e da conversão das partes.
  vaga: () => esperarVagaDeConversao(),
};

function motivo(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

export async function cortarAmostrasDasVozes(
  trechos: ReadonlyArray<TrechoDaAmostra>,
  partes: ReadonlyMap<number, { storageKey: string; mimeType: string }>,
  deps: DependenciasDasAmostras = PADRAO,
): Promise<AmostraDeVoz[]> {
  const amostras: AmostraDeVoz[] = [];
  for (const seq of Array.from(new Set(trechos.map(trecho => trecho.seq)))) {
    const parte = partes.get(seq);
    if (!parte) {
      console.warn(`[Fila] a parte ${seq}, de onde sairiam amostras de voz, não está na reunião; seguem sem elas`);
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await deps.ler(parte.storageKey);
    } catch (erro) {
      console.warn(`[Fila] a parte ${seq} não foi lida para as amostras de voz (${motivo(erro)}); seguem sem elas`);
      continue;
    }
    for (const trecho of trechos.filter(t => t.seq === seq)) {
      const soltar = await deps.vaga();
      if (!soltar) {
        console.warn("[Fila] sem vaga de ffmpeg para as amostras de voz; a parte segue com as que já tem");
        return amostras;
      }
      try {
        const audio = await deps.cortar(bytes, parte.mimeType, trecho.duracao, { inicioSegundos: trecho.inicio });
        amostras.push({ rotulo: trecho.rotulo, audio, mimeType: "audio/mpeg" });
      } catch (erro) {
        console.warn(`[Fila] a amostra da voz ${trecho.rotulo} não foi cortada (${motivo(erro)}); segue sem ela`);
      } finally {
        soltar();
      }
    }
  }
  return amostras;
}
