import { and, eq, gte, isNotNull, lt, or } from "drizzle-orm";
import { auditLogs, registrosDeAcessoGuardados, sessions } from "../drizzle/schema";
import type { exigirDb } from "./db";
import { encryptData } from "./security";

/**
 * Os registros de acesso de uma conta excluída ficam 6 meses (Marco Civil da
 * Internet, Lei 12.965/2014, art. 15; Política de Privacidade, seções 2 e 8).
 *
 * Enquanto a conta existe, eles são as linhas de `sessions` e as de
 * `audit_logs` com IP, que nada apaga. A exclusão da conta apaga as duas
 * tabelas; por isso `excluirConta` chama `guardarRegistrosDeAcesso` antes do
 * plano, e a varredura das gravações chama `apagarRegistrosDeAcessoVencidos`.
 *
 * 184 dias: o período de 6 meses mais longo do calendário (de julho a janeiro)
 * tem 184 dias, então nenhum registro sai antes do mínimo da lei.
 */
export const PRAZO_DOS_REGISTROS_DE_ACESSO_MS = 184 * 24 * 60 * 60 * 1000;

/** Linhas por INSERT: uma conta muito usada tem milhares de linhas de auditoria. */
const LINHAS_POR_INSERT = 500;

type Db = Awaited<ReturnType<typeof exigirDb>>;
type Executor = Pick<Db, "select" | "insert" | "delete">;

function ms(data: Date | null | undefined): number | null {
  return data ? data.getTime() : null;
}

/**
 * Copia para `registros_de_acesso_guardados` as sessões e a auditoria com IP
 * dos últimos 6 meses da conta, com o e-mail cifrado. Devolve quantas linhas
 * entraram. Lança se o banco ou a cifra falharem: sem a cópia, a exclusão não
 * pode apagar os originais.
 */
export async function guardarRegistrosDeAcesso(
  db: Executor,
  conta: { id: number; email: string | null },
  agora: number = Date.now(),
): Promise<number> {
  const desde = new Date(agora - PRAZO_DOS_REGISTROS_DE_ACESSO_MS);

  const sessoes = await db.select({
    ipAddress: sessions.ipAddress,
    userAgent: sessions.userAgent,
    createdAt: sessions.createdAt,
    lastActivityAt: sessions.lastActivityAt,
  }).from(sessions)
    .where(and(eq(sessions.userId, conta.id), or(gte(sessions.lastActivityAt, desde), gte(sessions.createdAt, desde))));

  const auditoria = await db.select({
    action: auditLogs.action,
    ipAddress: auditLogs.ipAddress,
    userAgent: auditLogs.userAgent,
    createdAt: auditLogs.createdAt,
  }).from(auditLogs)
    .where(and(eq(auditLogs.userId, conta.id), isNotNull(auditLogs.ipAddress), gte(auditLogs.createdAt, desde)));

  if (!sessoes.length && !auditoria.length) return 0;

  const emailCifrado = conta.email ? encryptData(conta.email) : null;
  const linhas: (typeof registrosDeAcessoGuardados.$inferInsert)[] = [];
  for (const s of sessoes) {
    const ocorridoEm = ms(s.createdAt) ?? agora;
    const ultimoUsoEm = ms(s.lastActivityAt);
    linhas.push({
      contaId: conta.id, emailCifrado, origem: "sessao", acao: null,
      ipAddress: s.ipAddress, userAgent: s.userAgent,
      ocorridoEm, ultimoUsoEm,
      apagarEm: Math.max(ocorridoEm, ultimoUsoEm ?? 0) + PRAZO_DOS_REGISTROS_DE_ACESSO_MS,
    });
  }
  for (const a of auditoria) {
    const ocorridoEm = ms(a.createdAt) ?? agora;
    linhas.push({
      contaId: conta.id, emailCifrado, origem: "auditoria", acao: a.action,
      ipAddress: a.ipAddress, userAgent: a.userAgent,
      ocorridoEm, ultimoUsoEm: null,
      apagarEm: ocorridoEm + PRAZO_DOS_REGISTROS_DE_ACESSO_MS,
    });
  }
  // A exclusão não é uma transação só: se ela cair depois desta cópia e for
  // refeita, a cópia roda de novo. As linhas já guardadas ficam (os originais
  // podem já ter saído) e só entram as que faltam.
  const jaGuardadas = await db.select({
    origem: registrosDeAcessoGuardados.origem,
    acao: registrosDeAcessoGuardados.acao,
    ipAddress: registrosDeAcessoGuardados.ipAddress,
    ocorridoEm: registrosDeAcessoGuardados.ocorridoEm,
  }).from(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, conta.id));
  const chave = (l: { origem: string; acao: string | null; ipAddress: string | null; ocorridoEm: number }) =>
    `${l.origem}|${l.acao ?? ""}|${l.ipAddress ?? ""}|${l.ocorridoEm}`;
  const vistas = new Set(jaGuardadas.map(chave));
  const novas = linhas.filter(l => {
    const k = chave({ origem: l.origem, acao: l.acao ?? null, ipAddress: l.ipAddress ?? null, ocorridoEm: l.ocorridoEm });
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });

  for (let i = 0; i < novas.length; i += LINHAS_POR_INSERT) {
    await db.insert(registrosDeAcessoGuardados).values(novas.slice(i, i + LINHAS_POR_INSERT));
  }
  return novas.length;
}

/** Apaga as linhas guardadas cujo prazo de 6 meses venceu. Devolve quantas saíram. */
export async function apagarRegistrosDeAcessoVencidos(db: Pick<Db, "delete">, agora: number = Date.now()): Promise<number> {
  const [resultado] = await db.delete(registrosDeAcessoGuardados).where(lt(registrosDeAcessoGuardados.apagarEm, agora));
  return Number((resultado as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}
