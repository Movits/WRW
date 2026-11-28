// Bancada A do gravador (G6, docs/arquitetura/gravador-de-reunioes.md, "As duas
// bancadas de teste"): transcreve as partes de um áudio de DESENVOLVIMENTO pelo
// mesmo caminho do servidor (server/transcricao-de-fatia.ts) e mede, parte a
// parte, o modelo que respondeu, o tempo, quantas falas e quais vozes saíram, e
// se a resposta veio cortada (MAX_TOKENS). É ela que escolhe o modelo de áudio.
//
// O áudio e a saída ficam FORA do repositório, que é público: o script recusa
// caminho de saída dentro dele. Não toca banco nem bucket; só fala com o Gemini,
// com a chave do arquivo de ambiente indicado (o valor nunca é impresso).
//
// As partes já vêm cortadas, uma por arquivo, na ordem (ex.: com o ffmpeg,
// `ffmpeg -i reuniao.m4a -f segment -segment_time 600 -c copy parte-%02d.m4a`).
//
// Uso:
//   npx tsx scripts/bancada-transcricao.ts --env <arquivo .env> --saida <arquivo .json fora do repo> [--idioma pt-BR] <parte1> <parte2> ...
//
// Os modelos vêm de LLM_AUDIO_MODEL e LLM_AUDIO_MODEL_RESERVA, com a mesma guarda
// do servidor; para comparar modelos, rode uma vez com cada valor.
//
// Como na fila, cada parte leva as amostras das vozes já rotuladas nas partes
// anteriores, cortadas com o ffmpeg (que precisa estar no PATH); com
// --sem-amostras, só o texto das últimas falas, como antes de 28/11/2026.

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
function opcao(nome: string): string | undefined {
  const i = args.indexOf(nome);
  if (i < 0) return undefined;
  const valor = args[i + 1];
  args.splice(i, 2);
  return valor;
}
const arquivoDeAmbiente = opcao("--env");
const saida = opcao("--saida");
const idioma = opcao("--idioma") ?? "pt-BR";
const semAmostras = args.includes("--sem-amostras");
if (semAmostras) args.splice(args.indexOf("--sem-amostras"), 1);
const partes = args;
if (!arquivoDeAmbiente || !saida || !partes.length) {
  console.error("Uso: npx tsx scripts/bancada-transcricao.ts --env <arquivo> --saida <arquivo .json fora do repo> [--idioma pt-BR] <parte1> <parte2> ...");
  process.exit(2);
}
const raizDoRepo = path.resolve(import.meta.dirname, "..");
const saidaAbsoluta = path.resolve(saida);
if (!path.relative(raizDoRepo, saidaAbsoluta).startsWith("..")) {
  console.error("A saída tem de ficar FORA do repositório (ele é público): a transcrição tem a fala de pessoas reais.");
  process.exit(2);
}
process.loadEnvFile(arquivoDeAmbiente);

const { transcreverFatia, contextoParaAProxima, montarTranscricao } = await import("../server/transcricao-de-fatia");
const { medirDuracaoDoAudio } = await import("../server/duracao-do-audio");
const { converterParteEmMp3 } = await import("../server/conversao-do-audio");
type Segmento = Awaited<ReturnType<typeof transcreverFatia>>["segmentos"][number];

const TIPOS: Record<string, string> = { ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".webm": "audio/webm" };

const resultado: Array<Record<string, unknown>> = [];
const fatias: Array<{ seq: number; inicioSegundos: number; duracaoSegundos: number; segmentos: Segmento[] }> = [];
let inicio = 0;
let anterior: ReturnType<typeof contextoParaAProxima> | undefined;
const tipoDaParte = (arquivo: string) => {
  const mimeType = TIPOS[path.extname(arquivo).toLowerCase()];
  if (!mimeType) throw new Error(`Formato não reconhecido: ${arquivo}`);
  return mimeType;
};
for (const [seq, arquivo] of partes.entries()) {
  const mimeType = tipoDaParte(arquivo);
  const audio = fs.readFileSync(arquivo);
  const amostrasDasVozes = [];
  for (const trecho of semAmostras ? [] : anterior?.amostras ?? []) {
    const origem = partes[trecho.seq];
    const mp3 = await converterParteEmMp3(fs.readFileSync(origem), tipoDaParte(origem), trecho.duracao, { inicioSegundos: trecho.inicio, usuario: null });
    amostrasDasVozes.push({ rotulo: trecho.rotulo, audio: mp3, mimeType: "audio/mpeg" });
  }
  const medida = medirDuracaoDoAudio(audio);
  // Sem a duração, os tempos das partes seguintes sairiam deslocados: a bancada
  // segue com 600 s, mas avisa, e a medida registra que foi chute.
  if (medida === null) console.warn(`parte ${seq + 1}: duração ilegível em ${path.basename(arquivo)}; contando 600 s, e os tempos das partes seguintes podem sair deslocados`);
  const duracao = medida ?? 600;
  const comeco = Date.now();
  try {
    // A bancada tenta uma vez só, então é sempre a última tentativa: a parte com
    // os tempos degradados entra, como na fila, e as contagens vão na medida.
    const { segmentos, modelo, tempos } = await transcreverFatia({ audio, mimeType, idioma, inicioSegundos: inicio, duracaoSegundos: duracao, anterior, ultimaTentativa: true, amostrasDasVozes });
    const vozes = [...new Set(segmentos.map(s => s.falante))];
    const degradados = tempos ? ` · TEMPOS DEGRADADOS: ${tempos.presasNoFim} presas no fim e ${tempos.semTempo} sem tempo, de ${tempos.total}` : "";
    console.log(`parte ${seq + 1}: ${modelo} · ${Math.round((Date.now() - comeco) / 1000)} s · ${segmentos.length} falas · vozes ${vozes.join(", ") || "nenhuma"} · amostras ${amostrasDasVozes.map(a => a.rotulo).join(", ") || "nenhuma"}${degradados}`);
    resultado.push({ parte: seq + 1, modelo, segundos: (Date.now() - comeco) / 1000, falas: segmentos.length, vozes, duracaoChutada: medida === null, ...(tempos ? { tempos } : {}) });
    fatias.push({ seq, inicioSegundos: inicio, duracaoSegundos: duracao, segmentos });
    anterior = contextoParaAProxima(segmentos, anterior, { seq, inicioSegundos: inicio });
  } catch (erro) {
    const motivo = (erro as { motivo?: string }).motivo;
    console.log(`parte ${seq + 1}: FALHOU · ${motivo ?? (erro instanceof Error ? erro.message : String(erro))}`);
    resultado.push({ parte: seq + 1, falhou: motivo ?? (erro instanceof Error ? erro.message : String(erro)) });
  }
  inicio += duracao;
}
const transcricao = montarTranscricao(fatias, partes.length);
fs.writeFileSync(saidaAbsoluta, JSON.stringify({ medidas: resultado, ...transcricao }, null, 2));
console.log(`pronto: ${saidaAbsoluta} (${transcricao.segmentos.filter(s => s.lacuna).length} lacuna(s))`);
