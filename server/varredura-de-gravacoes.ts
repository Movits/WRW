import { descreverErroDeBanco } from "./banco-indisponivel";
import { limparGravacoesVencidas, tirarOPrazoDosArquivosDeAntes, VarreduraInterrompida, type ResultadoDaVarredura } from "./meeting-service";
import { esvaziarLixeiraVencida } from "./lixeira-de-reunioes";
import { createAuditLog } from "./security";
import { exigirDb } from "./db";
import { excluirContasVencidas } from "./exclusao-adiada";
import { apagarRegistrosDeAcessoVencidos } from "./registros-de-acesso";

/**
 * O laço que tira do bucket o áudio e os arquivos das reuniões que a dona (ou a
 * exclusão da conta) mandou sair e o bucket recusou na hora: uma passada de
 * limparGravacoesVencidas no boot e outra 5 min depois do fim de cada passada,
 * no próprio processo.
 *
 * Desde 26/11/2026 (decisão do Roberto, com a Política revisada pela Cris) nada
 * disso vence pelo tempo: o áudio, o arquivo do documento e as fotos e os
 * desenhos do resumo ficam até a dona excluir a reunião ou encerrar a conta
 * (ARQUIVO_SEM_PRAZO, em meeting-service.ts). Até ali o laço também cumpria o
 * prazo de 30 dias. No boot, ao lado da primeira passada, o laço tira esse prazo
 * das linhas gravadas antes (tirarOPrazoDosArquivosDeAntes), com ou sem bucket;
 * o erro dela é log e não segura o resto.
 *
 * - Boot: a primeira passada começa na hora e não é aguardada, então a subida
 *   não espera o bucket. Uma por vez: a seguinte só é agendada quando a
 *   anterior termina, e um bucket lento nunca põe duas passadas juntas.
 * - No plano Free do Render a instância dorme sem tráfego, e o laço dorme com
 *   ela: o áudio vencido sai na passada do boot seguinte, quando ela acorda.
 * - Sem STORAGE_BUCKET (dev com banco e sem bucket) não há o que apagar: a
 *   passada é pulada, em vez de deixar cada áudio vencido como aviso no log.
 * - Toda passada que apagou algo vai para a auditoria (CRON_CLEANUP_RECORDINGS,
 *   com a origem): é a prova de que o arquivo saiu. A que não apagou nada
 *   não enche audit_logs. A passada que um erro parou no meio registra o que já
 *   tinha apagado antes de o erro subir.
 * - O descumprimento também fica: a passada que achou áudio marcado e não
 *   conseguiu tirá-lo do bucket vai para o log de erro e para a auditoria
 *   (status 'failure', só as contagens), no máximo uma vez por hora enquanto a
 *   falha durar, para um bucket fora do ar não encher audit_logs a cada 5 min.
 * - Desligamento (SIGTERM do Render): pararVarreduraDeGravacoes, chamado no
 *   desligar de server/_core/index.ts junto com as filas.
 * - A lixeira das reuniões (H7d) vence no mesmo laço: depois do áudio, cada
 *   passada exclui de vez as reuniões que estão na lixeira há mais de 30 dias
 *   (esvaziarLixeiraVencida, em server/lixeira-de-reunioes.ts), com ou sem
 *   bucket (sem ele, o áudio delas fica como ponteiro vencido, como na
 *   exclusão de sempre). A que excluiu algo vai para a auditoria
 *   (CRON_TRASH_PURGED, só as contagens). O erro dela é log e não segura a do
 *   áudio, nem a do áudio segura a dela.
 * - O prazo de arrependimento da exclusão da conta (30 dias, 28/11/2026) vence
 *   no mesmo laço, depois da lixeira: cada passada exclui de vez as contas cujo
 *   pedido de exclusão venceu (excluirContasVencidas, em
 *   server/exclusao-adiada.ts, que grava o ACCOUNT_DELETED de cada uma), com ou
 *   sem bucket, como a lixeira. O erro dela é log e não segura as outras.
 */

/** Intervalo entre o fim de uma passada e o começo da seguinte. */
export const INTERVALO_DA_VARREDURA_DE_GRAVACOES_MS = 5 * 60_000;

/**
 * Quanto o desligamento espera a passada em curso terminar o áudio que está
 * tirando do bucket. Cortar no meio não deixa voz sem ponteiro (a linha só sai
 * depois do objeto, e a passada seguinte retoma), então a espera é curta: o
 * Render mata o processo 30 s depois do SIGTERM de todo jeito.
 */
export const ESPERA_DA_PASSADA_NO_DESLIGAMENTO_MS = 5_000;

/**
 * De quanto em quanto tempo, no máximo, a falha em tirar áudio vencido do bucket
 * vai para a auditoria enquanto dura. O log de erro sai a cada passada.
 */
export const INTERVALO_DA_AUDITORIA_DA_FALHA_MS = 60 * 60_000;

let parada = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let passadaEmCurso: Promise<void> | null = null;
let ultimaAuditoriaDaFalha: number | null = null;

type Origem = "Boot" | "Varredura";

/** A prova de que os arquivos marcados saíram: só as contagens e a origem. */
async function auditarApagadas(origem: Origem, resultado: ResultadoDaVarredura) {
  await createAuditLog({
    userId: null,
    action: "CRON_CLEANUP_RECORDINGS",
    resource: "meeting_recordings",
    status: "success",
    riskLevel: "low",
    details: { ...resultado, origem },
  }).catch(() => {});
}

/** A lixeira vencida (H7d): nunca lança; o erro (o banco fora do ar, por exemplo) vai para o log. */
async function passadaDaLixeira(origem: Origem): Promise<void> {
  try {
    const resultado = await esvaziarLixeiraVencida({ deveParar: () => parada });
    if (resultado.apagadas > 0) {
      console.warn(`[${origem}] Reuniões da lixeira vencida: ${resultado.apagadas} de ${resultado.encontradas} excluídas de vez.`);
      // createAuditLog não lança: a falha da auditoria vai para o log dele.
      await createAuditLog({
        userId: null, action: "CRON_TRASH_PURGED", resource: "meetings", status: "success", riskLevel: "low",
        details: { ...resultado, origem },
      });
    }
  } catch (erro) {
    console.error(`[${origem}] Não foi possível excluir as reuniões da lixeira vencida:`, descreverErroDeBanco(erro));
  }
}

/**
 * O prazo dos 30 dias das linhas de antes de 26/11/2026 (só no boot, ao lado da
 * primeira passada, sem segurá-la): nunca lança; o erro vai para o log. A ordem
 * entre as duas não importa: a linha de antes ainda no prazo tem expires_at no
 * futuro, e nenhuma passada a tira.
 */
async function passadaDoPrazoAntigo(): Promise<void> {
  try {
    const linhas = await tirarOPrazoDosArquivosDeAntes();
    if (linhas > 0) console.warn(`[Boot] Arquivos de reunião com o prazo de 30 dias de antes de 26/11/2026: ${linhas} passaram a ficar até a dona excluir.`);
  } catch (erro) {
    console.error("[Boot] Não foi possível tirar o prazo dos 30 dias dos arquivos de reunião antigos:", descreverErroDeBanco(erro));
  }
}

/** As contas com o prazo de arrependimento vencido: nunca lança; o erro vai para o log. */
async function passadaDasContas(origem: Origem): Promise<void> {
  try {
    const resultado = await excluirContasVencidas(await exigirDb(), { deveParar: () => parada });
    if (resultado.excluidas > 0) {
      console.warn(`[${origem}] Contas com o prazo de arrependimento vencido: ${resultado.excluidas} de ${resultado.encontradas} excluídas de vez.`);
    }
  } catch (erro) {
    console.error(`[${origem}] Não foi possível excluir as contas com o prazo de arrependimento vencido:`, descreverErroDeBanco(erro));
  }
}

/**
 * Os registros de acesso das contas excluídas que passaram dos 6 meses
 * (Marco Civil, art. 15; server/registros-de-acesso.ts): nunca lança; o erro
 * vai para o log, e a passada seguinte tenta de novo.
 */
async function passadaDosRegistrosDeAcesso(origem: Origem): Promise<void> {
  try {
    const apagados = await apagarRegistrosDeAcessoVencidos(await exigirDb());
    if (apagados > 0) console.warn(`[${origem}] Registros de acesso de contas excluídas com mais de 6 meses: ${apagados} apagados.`);
  } catch (erro) {
    console.error(`[${origem}] Não foi possível apagar os registros de acesso vencidos:`, descreverErroDeBanco(erro));
  }
}

async function umaPassada(origem: Origem): Promise<ResultadoDaVarredura | null> {
  try {
    return await passadaDoAudio(origem);
  } finally {
    await passadaDaLixeira(origem);
    await passadaDasContas(origem);
    await passadaDosRegistrosDeAcesso(origem);
  }
}

async function passadaDoAudio(origem: Origem): Promise<ResultadoDaVarredura | null> {
  if (!process.env.STORAGE_BUCKET) return null;
  let resultado: ResultadoDaVarredura;
  try {
    resultado = await limparGravacoesVencidas({ deveParar: () => parada });
  } catch (erro) {
    // O erro sobe (o rodar o registra), mas o que já tinha saído do bucket e do
    // banco nesta passada não pode sumir do registro.
    if (erro instanceof VarreduraInterrompida && erro.resultado.apagadas > 0) {
      console.warn(`[${origem}] Gravações de reunião vencidas: ${erro.resultado.apagadas} apagadas do bucket antes de a passada parar por erro.`);
      await auditarApagadas(origem, erro.resultado);
    }
    throw erro;
  }
  if (resultado.encontradas) {
    console.warn(`[${origem}] Gravações de reunião vencidas: ${resultado.apagadas} de ${resultado.encontradas} apagadas do bucket.`);
  }
  if (resultado.apagadas > 0) await auditarApagadas(origem, resultado);
  if (resultado.encontradas > resultado.apagadas) {
    console.error(`[${origem}] ${resultado.encontradas - resultado.apagadas} gravação(ões) de reunião vencida(s) NÃO saíram do bucket nesta passada; a próxima tenta de novo.`);
    const agora = Date.now();
    if (ultimaAuditoriaDaFalha === null || agora - ultimaAuditoriaDaFalha >= INTERVALO_DA_AUDITORIA_DA_FALHA_MS) {
      ultimaAuditoriaDaFalha = agora;
      await createAuditLog({
        userId: null,
        action: "CRON_CLEANUP_RECORDINGS",
        resource: "meeting_recordings",
        status: "failure",
        riskLevel: "medium",
        details: { ...resultado, origem },
      }).catch(() => {});
    }
  }
  return resultado;
}

/**
 * Liga o laço (no boot do servidor, com banco). Devolve na hora: a primeira
 * passada segue sem ser aguardada, e nenhuma passada rejeita solta, porque uma
 * rejeição sem tratamento derrubaria o processo. Todo erro vira log, e a
 * passada seguinte tenta de novo.
 */
export function iniciarVarreduraDeGravacoes(intervaloMs = INTERVALO_DA_VARREDURA_DE_GRAVACOES_MS): void {
  parada = false;
  const rodar = (origem: Origem) => {
    passadaEmCurso = umaPassada(origem)
      .then(() => undefined, erro => {
        console.error(`[${origem}] Não foi possível limpar as gravações de reunião vencidas:`, descreverErroDeBanco(erro));
      })
      .finally(() => {
        passadaEmCurso = null;
        agendar();
      });
  };
  const agendar = () => {
    if (parada) return;
    timer = setTimeout(() => rodar("Varredura"), intervaloMs);
    timer.unref?.();
  };
  void passadaDoPrazoAntigo();
  rodar("Boot");
}

/**
 * Desligamento: nenhuma passada nova começa, a em curso para antes do próximo
 * áudio (deveParar), e a espera por ela tem teto
 * (ESPERA_DA_PASSADA_NO_DESLIGAMENTO_MS). Diz se havia uma passada em curso e
 * se ela terminou dentro da espera.
 */
export async function pararVarreduraDeGravacoes(esperaMs = ESPERA_DA_PASSADA_NO_DESLIGAMENTO_MS): Promise<{ emCurso: boolean; terminou: boolean }> {
  parada = true;
  clearTimeout(timer);
  const atual = passadaEmCurso;
  if (!atual) return { emCurso: false, terminou: true };
  let prazo: ReturnType<typeof setTimeout> | undefined;
  const terminou = await Promise.race([
    atual.then(() => true),
    new Promise<boolean>(resolver => {
      prazo = setTimeout(() => resolver(false), esperaMs);
      prazo.unref?.();
    }),
  ]);
  clearTimeout(prazo);
  return { emCurso: true, terminou };
}
