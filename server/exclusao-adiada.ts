// A exclusão da conta com prazo de arrependimento (pedido do Roberto de
// 28/11/2026): até ali a exclusão confirmada era imediata, e um engano levava
// os contatos, as reuniões e o resto sem volta. Agora é ADIADA, como a lixeira
// das reuniões (server/lixeira-de-reunioes.ts):
//
// - **Pedir** (`pedirExclusao`, chamado por conta.pedirExclusaoDaConta depois
//   das três travas do router) desativa a conta (`isActive = false`, que tira a
//   conta de toda consulta de terceiros e recusa a sessão), grava
//   `users.exclusao_pedida_em`, derruba as sessões, grava o "por que você está
//   saindo" em `saidas_da_conta` (sem a conta) e ACCOUNT_DELETION_REQUESTED, numa
//   transação. Nada sai do banco nem do bucket.
// - **Cancelar** é entrar de novo dentro do prazo, por qualquer porta (senha,
//   Google ou chave de acesso): conferida a credencial, `cancelarNaEntrada`
//   reativa a conta, apaga a marca, grava ACCOUNT_DELETION_CANCELLED e deixa um
//   aviso no sino. A conta desativada pela equipe (sem a marca) segue recusada.
// - **Vencido o prazo**, a varredura das gravações (server/varredura-de-gravacoes.ts)
//   chama `excluirContasVencidas`, que toma cada conta (a marca vira 0, que
//   nenhuma entrada reativa) e roda a exclusão definitiva de sempre
//   (`excluirConta`, server/exclusao-de-conta.ts), com o mesmo registro
//   ACCOUNT_DELETED de antes.
//
// Saldo na plataforma ainda não existe. Quando existir, a dona tem de sacar
// antes de pedir: a recusa entra em `impedimentosDaSaida`, que o router já
// consulta antes de gravar o pedido.

import { createHash } from "node:crypto";
import { and, asc, eq, gt, isNotNull, lte } from "drizzle-orm";
import { auditLogs, platformNotifications, saidasDaConta, sessions, users } from "../drizzle/schema";
import { PRAZO_DE_ARREPENDIMENTO_MS, excluiEm, type MotivoDeSaida } from "@shared/exclusao-de-conta";
import { excluirConta, type Db } from "./exclusao-de-conta";
import { createAuditLog, linhasAlcancadas } from "./security";
import { ehErroDeBancoIndisponivel } from "./banco-indisponivel";

export const ACAO_PEDIDO = "ACCOUNT_DELETION_REQUESTED";
export const ACAO_CANCELAMENTO = "ACCOUNT_DELETION_CANCELLED";
export const ACAO_EXCLUSAO = "ACCOUNT_DELETED";

/** Quantas contas vencidas cada passada da varredura exclui, no máximo. */
export const CONTAS_VENCIDAS_POR_PASSADA = 10;

/** O valor da marca da conta que a varredura tomou para excluir: nenhuma entrada a reativa. */
export const MARCA_EM_EXCLUSAO = 0;

/** Erro de negócio do pedido, com o código tRPC que o router repassa. */
export class RecusaDoPedido extends Error {
  constructor(readonly codigoTrpc: "CONFLICT" | "PRECONDITION_FAILED", mensagem: string) {
    super(mensagem);
    this.name = "RecusaDoPedido";
  }
}

/**
 * O que precisa ser resolvido antes de pedir a saída, em frases para a dona.
 * Hoje nada. Quando houver saldo na plataforma, a recusa "saque o saldo antes de
 * sair" entra aqui (o dinheiro não pode ficar preso numa conta que vai sumir), e
 * o router já recusa o pedido com ela.
 */
export async function impedimentosDaSaida(_db: Db, _conta: { id: number }): Promise<string[]> {
  return [];
}

const DIA_MS = 24 * 60 * 60 * 1000;

/** O começo do dia (UTC) do pedido: o que `saidas_da_conta.pedido_em` guarda. */
export function diaDoPedido(agora: number): number {
  return agora - (agora % DIA_MS);
}

export type ProvaDoPedido = { ipAddress: string; userAgent: string | null | undefined };

function prova(p: ProvaDoPedido) {
  return { ipAddress: p.ipAddress.split(",")[0].trim().substring(0, 45), userAgent: p.userAgent ? p.userAgent.substring(0, 500) : null };
}

/**
 * Grava o pedido de exclusão. Só alcança a conta ATIVA e sem pedido: dois
 * pedidos ao mesmo tempo (duas abas) gravam um só, e o outro é CONFLICT.
 */
export async function pedirExclusao(
  db: Db,
  conta: { id: number; openId: string },
  saida: { motivo: MotivoDeSaida; comentario?: string | null },
  provaDoPedido: ProvaDoPedido,
  agora = Date.now(),
): Promise<{ excluiEm: number }> {
  await db.transaction(async tx => {
    const marcada = await tx.update(users).set({ isActive: false, exclusaoPedidaEm: agora })
      .where(and(eq(users.id, conta.id), eq(users.openId, conta.openId), eq(users.isActive, true)));
    if (linhasAlcancadas(marcada) !== 1) {
      throw new RecusaDoPedido("CONFLICT", "A exclusão desta conta já foi pedida.");
    }
    await tx.update(sessions).set({ isActive: false }).where(eq(sessions.userId, conta.id));
    const comentario = saida.comentario?.trim() || null;
    // Só o dia (UTC): com o instante exato, o pedido_em ligaria o motivo ao audit do pedido, que tem a conta.
    await tx.insert(saidasDaConta).values({ motivo: saida.motivo, comentario, pedidoEm: diaDoPedido(agora) });
    await tx.insert(auditLogs).values({
      userId: conta.id, action: ACAO_PEDIDO, resource: "conta",
      // Só o motivo (código) e o prazo: o comentário fica em saidas_da_conta, sem a conta.
      details: { motivo: saida.motivo, excluiEm: excluiEm(agora) },
      ...prova(provaDoPedido), status: "success", riskLevel: "high",
    });
  });
  return { excluiEm: excluiEm(agora) };
}

/** O executor da entrada: o banco ou a transação dela. */
type Executor = Pick<Db, "update" | "insert">;

/**
 * A conta está desativada só pelo pedido de exclusão, ainda dentro do prazo?
 * É a pergunta das portas de entrada ANTES de conferir a credencial, para não
 * recusar como "conta desativada" quem pode voltar.
 */
export function podeVoltar(conta: { isActive: boolean; exclusaoPedidaEm?: number | null }, agora = Date.now()): boolean {
  return !conta.isActive && typeof conta.exclusaoPedidaEm === "number" && conta.exclusaoPedidaEm > agora - PRAZO_DE_ARREPENDIMENTO_MS;
}

/**
 * Desfaz o pedido na entrada, DEPOIS de a credencial conferir. Devolve se a
 * conta foi reativada. O UPDATE leva o prazo no WHERE: a conta que a varredura
 * já tomou (marca 0) ou que venceu não volta, e a desativada pela equipe (sem a
 * marca) também não.
 */
export async function cancelarNaEntrada(executor: Executor, userId: number, agora = Date.now()): Promise<boolean> {
  const reativada = await executor.update(users).set({ isActive: true, exclusaoPedidaEm: null })
    .where(and(
      eq(users.id, userId), eq(users.isActive, false),
      isNotNull(users.exclusaoPedidaEm), gt(users.exclusaoPedidaEm, agora - PRAZO_DE_ARREPENDIMENTO_MS),
    ));
  if (linhasAlcancadas(reativada) !== 1) return false;
  await executor.insert(auditLogs).values({
    userId, action: ACAO_CANCELAMENTO, resource: "conta", status: "success", riskLevel: "medium",
  });
  await executor.insert(platformNotifications).values({
    userId, type: "system", isRead: false,
    title: "A exclusão da sua conta foi cancelada",
    body: "Você entrou de novo dentro dos 30 dias, e sua conta voltou como estava. Se ainda quiser sair, peça a exclusão outra vez no seu perfil.",
  });
  return true;
}

// ─── O registro da exclusão definitiva ───────────────────────────────────────

/**
 * Quantas entradas de arquivo cabem no registro de auditoria. Existe teto porque
 * `audit_logs.details` é uma coluna JSON numa linha só: uma conta com milhares
 * de mídias e um bucket fora do ar geraria um registro que o driver não grava —
 * e auditoria que falha em gravar é auditoria que não existe (`createAuditLog`
 * engole o erro de propósito, para a falha dela nunca derrubar a exclusão). O
 * teto é generoso para o caso real (um punhado de objetos) e a contagem
 * completa continua em `arquivosComFalha`.
 */
export const TETO_DE_CHAVES_NA_AUDITORIA = 200;

/**
 * A PASTA da chave: tudo menos o nome do arquivo. É a parte que o servidor monta
 * sozinho, só com ids — `deal-rooms/<sala>`, `sivc/<id>/<verificação>`,
 * `contexts/<openId>/<contexto>`, `contacts/<openId>`,
 * `meetings/<openId>/<reunião>` — e por isso é a parte que pode ser escrita.
 */
export function pastaDaChave(chave: string): string {
  const corte = chave.lastIndexOf("/");
  return corte > 0 ? chave.slice(0, corte) : "(raiz do bucket)";
}

/**
 * A impressão digital da chave: o SHA-256 dela, cortado em 16 dígitos. Serve
 * para ACHAR o objeto sem escrever o nome dele — quem for limpar o bucket lista
 * a pasta, calcula o mesmo hash de cada chave que encontrar lá e apaga as que
 * baterem. Não é segredo, é identificação: duas chaves diferentes na mesma pasta
 * têm impressões diferentes, e é disso que o serviço precisa.
 */
export function impressaoDaChave(chave: string): string {
  return createHash("sha256").update(chave).digest("hex").slice(0, 16);
}

/**
 * O pedaço do registro de auditoria que diz O QUE ficou no bucket — pasta,
 * quantos objetos em cada uma e a impressão digital de cada chave. Nunca a chave
 * inteira.
 *
 * Duas revisões, duas correções. A primeira (15/09) mostrou que a contagem
 * sozinha não serve: contagem não apaga arquivo, e quem for limpar o bucket à
 * mão depois precisa saber ONDE está o objeto — nesse momento as linhas do banco
 * que apontavam para cada um já saíram junto com a conta. A segunda (o revisor,
 * no mesmo dia) mostrou que a lista de chaves cruas, que entrou como remédio,
 * carrega dado pessoal: o comentário anterior afirmava que a chave "não carrega
 * nome nem e-mail", e isso é FALSO para três dos cinco prefixos, porque o nome
 * do arquivo enviado vira parte da chave —
 * `deal-rooms/<sala>/<carimbo>-<nome do arquivo>` (routers/dealRoom.ts),
 * `sivc/<id>/<verificação>/<carimbo>-<nome do arquivo>` (routers/sivc.ts) e
 * `contexts/<openId>/<contexto>/<nome do arquivo>` (routers/contexts.ts).
 * "rg-ana-souza.jpg" diz o documento e a pessoa; um contrato anexado na sala diz
 * as duas partes. `audit_logs` é imutável por desenho e sobrevive à conta, então
 * gravar isso seria deixar dado pessoal da usuária no banco DEPOIS de ela pedir
 * a exclusão — exatamente o que esta rota existe para impedir.
 *
 * Pelo lado seguro, então: a pasta (só ids) fica escrita, o nome do arquivo vira
 * hash. O serviço continua possível — listar a pasta, hashear, comparar — e o
 * registro não vaza conteúdo. A chave inteira ainda existe no `console.error` do
 * processo (server/exclusao-de-conta.ts), que é log operacional de curta vida,
 * não registro permanente em banco.
 */
export function chavesParaAuditoria(chaves: string[]): Record<string, unknown> {
  if (!chaves.length) return {};
  const porPasta = new Map<string, number>();
  for (const chave of chaves) {
    const pasta = pastaDaChave(chave);
    porPasta.set(pasta, (porPasta.get(pasta) ?? 0) + 1);
  }
  const pastas: [string, number][] = [];
  porPasta.forEach((arquivos, pasta) => pastas.push([pasta, arquivos]));
  pastas.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const pastasGravadas = pastas.slice(0, TETO_DE_CHAVES_NA_AUDITORIA);
  const impressoes = chaves.slice(0, TETO_DE_CHAVES_NA_AUDITORIA).map(impressaoDaChave);
  return {
    pastasQueFicaramNoBucket: pastasGravadas.map(([pasta, arquivos]) => ({ pasta, arquivos })),
    impressoesDasChaves: impressoes,
    ...(pastas.length > pastasGravadas.length ? { pastasOmitidas: pastas.length - pastasGravadas.length } : {}),
    ...(chaves.length > impressoes.length ? { chavesOmitidas: chaves.length - impressoes.length } : {}),
  };
}

// ─── O fim do prazo ──────────────────────────────────────────────────────────

export type ResultadoDasContasVencidas = { encontradas: number; excluidas: number; falhas: number };

/**
 * Exclui de vez as contas cujo prazo de arrependimento venceu, até `limite` por
 * passada, a mais antiga primeiro. Cada conta é TOMADA antes (a marca vira
 * MARCA_EM_EXCLUSAO, com o prazo vencido e a conta desativada no WHERE): a
 * entrada que chega ao mesmo tempo e reativa a conta primeiro vence, e a
 * varredura a pula; a que chega depois não acha mais o prazo. A exclusão que
 * parar no meio (banco fora, servidor saindo) deixa a marca 0, que é vencida, e
 * a passada seguinte a retoma: `excluirConta` só apaga, então rodar de novo é
 * seguro. O erro de uma conta vai ao log e a passada segue para as outras (uma
 * conta que sempre falha não pode travar as demais); o banco fora do ar sobe e
 * para a passada.
 */
export async function excluirContasVencidas(
  db: Db,
  opcoes: {
    agora?: number;
    limite?: number;
    deveParar?: () => boolean;
    excluir?: typeof excluirConta;
  } = {},
): Promise<ResultadoDasContasVencidas> {
  const corte = (opcoes.agora ?? Date.now()) - PRAZO_DE_ARREPENDIMENTO_MS;
  const excluir = opcoes.excluir ?? excluirConta;
  const vencidas = await db.select({ id: users.id, openId: users.openId, email: users.email }).from(users)
    .where(and(eq(users.isActive, false), isNotNull(users.exclusaoPedidaEm), lte(users.exclusaoPedidaEm, corte)))
    .orderBy(asc(users.exclusaoPedidaEm)).limit(opcoes.limite ?? CONTAS_VENCIDAS_POR_PASSADA);
  let excluidas = 0;
  let falhas = 0;
  for (const conta of vencidas) {
    if (opcoes.deveParar?.()) break;
    const tomada = await db.update(users).set({ exclusaoPedidaEm: MARCA_EM_EXCLUSAO })
      .where(and(
        eq(users.id, conta.id), eq(users.isActive, false),
        isNotNull(users.exclusaoPedidaEm), lte(users.exclusaoPedidaEm, corte),
      ));
    if (linhasAlcancadas(tomada) !== 1) continue;
    let relatorio: Awaited<ReturnType<typeof excluirConta>>;
    try {
      relatorio = await excluir(db, conta);
    } catch (erro) {
      if (ehErroDeBancoIndisponivel(erro)) throw erro;
      falhas += 1;
      console.error(`[ExclusãoAdiada] a exclusão definitiva da conta ${conta.id} falhou; a passada seguinte tenta de novo:`, erro instanceof Error ? erro.message : erro);
      continue;
    }
    // O registro nasce DEPOIS de apagar: o passo de `audit_logs` levaria embora
    // uma linha escrita antes. `details` não guarda nome nem e-mail — contagens,
    // nomes de tabela e, dos objetos que o bucket recusou apagar, a pasta e a
    // impressão digital da chave, nunca a chave inteira (`chavesParaAuditoria`).
    await createAuditLog({
      userId: conta.id,
      action: ACAO_EXCLUSAO,
      resource: "conta",
      details: {
        origem: "fim_do_prazo_de_arrependimento",
        linhasApagadas: relatorio.linhasApagadas,
        arquivosApagados: relatorio.arquivosApagados,
        arquivosComFalha: relatorio.arquivosComFalha.length,
        ...chavesParaAuditoria(relatorio.arquivosComFalha),
        passos: relatorio.passos.map(passo => `${passo.nome}=${passo.linhas}`),
        // A revogação do token da Google Agenda (H16b): "falhou" quer dizer que
        // a Google não confirmou; a conexão saiu do banco assim mesmo.
        googleAgenda: relatorio.googleAgenda,
      },
      // Algo ficou fora do nosso alcance (objeto no bucket, token na Google):
      // o registro diz "failure", sem esconder que a conta saiu.
      status: relatorio.arquivosComFalha.length || relatorio.googleAgenda === "falhou" ? "failure" : "success",
      riskLevel: "high",
    });
    excluidas += 1;
  }
  return { encontradas: vencidas.length, excluidas, falhas };
}
