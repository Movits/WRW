import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { auditLogs, registrosDeAcessoGuardados, sessions, users } from "../drizzle/schema";
import { exigirDb } from "./db";
import { excluirConta } from "./exclusao-de-conta";
import { apagarRegistrosDeAcessoVencidos, guardarRegistrosDeAcesso, PRAZO_DOS_REGISTROS_DE_ACESSO_MS } from "./registros-de-acesso";
import { decryptData } from "./security";

/**
 * Os registros de acesso de uma conta excluída ficam 6 meses (Marco Civil,
 * art. 15), contra o banco de testes: a exclusão copia as sessões e a auditoria
 * com IP dos últimos 6 meses antes de apagá-las, com o e-mail cifrado, e a
 * varredura apaga só o que venceu.
 */

const temBanco = Boolean(process.env.DATABASE_URL);
const DIA = 24 * 60 * 60 * 1000;
const marca = `ra-${Date.now()}`;

describe.skipIf(!temBanco)("registros de acesso guardados por 6 meses (integração)", () => {
  let contaId = 0;
  const email = `${marca}@exemplo.test`;

  beforeAll(async () => {
    const db = await exigirDb();
    const [res] = await db.insert(users).values({
      openId: `${marca}-open`, name: "Conta do teste dos registros", email, role: "silver",
    });
    contaId = Number((res as { insertId: number }).insertId);
    const agora = Date.now();
    await db.insert(sessions).values([
      // Recente: vai para a tabela.
      { userId: contaId, sessionToken: `${marca}-s1`, ipAddress: "203.0.113.7", userAgent: "Navegador A",
        expiresAt: new Date(agora + 30 * DIA), lastActivityAt: new Date(agora - DIA), createdAt: new Date(agora - 10 * DIA) },
      // Aberta há 8 meses, sem uso há 7: fora dos 6 meses, não vai.
      { userId: contaId, sessionToken: `${marca}-s2`, ipAddress: "203.0.113.8", userAgent: "Navegador B",
        expiresAt: new Date(agora - 100 * DIA), lastActivityAt: new Date(agora - 210 * DIA), createdAt: new Date(agora - 240 * DIA) },
    ]);
    await db.insert(auditLogs).values([
      { userId: contaId, action: "LOGIN", resource: "auth", status: "success", ipAddress: "203.0.113.7", userAgent: "Navegador A", createdAt: new Date(agora - 2 * DIA) },
      // Sem IP: não é registro de acesso.
      { userId: contaId, action: "PROFILE_UPDATED", resource: "profile", status: "success", ipAddress: null, createdAt: new Date(agora - 2 * DIA) },
      // Velho demais.
      { userId: contaId, action: "LOGIN", resource: "auth", status: "success", ipAddress: "203.0.113.9", createdAt: new Date(agora - 300 * DIA) },
    ]);
  });

  afterAll(async () => {
    if (!temBanco) return;
    const db = await exigirDb();
    await db.delete(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, contaId));
    await db.delete(sessions).where(eq(sessions.userId, contaId));
    await db.delete(auditLogs).where(eq(auditLogs.userId, contaId));
    await db.delete(users).where(eq(users.id, contaId));
  });

  it("a exclusão guarda as sessões e a auditoria com IP dos últimos 6 meses, com o e-mail cifrado, e apaga os originais", async () => {
    const db = await exigirDb();
    const antes = Date.now();
    const relatorio = await excluirConta(db, { id: contaId, openId: `${marca}-open`, email }, {
      apagarArquivo: async () => {}, revogarGoogle: async () => "sem-conexao" as const, registrarRevogacaoDaVoz: async () => false,
    });
    expect(relatorio.passos).toContainEqual({ nome: "registros_de_acesso_guardados (6 meses, INSERT)", linhas: 2 });

    const guardados = await db.select().from(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, contaId));
    expect(guardados.map(g => [g.origem, g.acao, g.ipAddress]).sort()).toEqual([
      ["auditoria", "LOGIN", "203.0.113.7"],
      ["sessao", null, "203.0.113.7"],
    ]);
    for (const g of guardados) {
      expect(g.emailCifrado).not.toContain(email);
      expect(decryptData(g.emailCifrado as string)).toBe(email);
      // 6 meses depois do último momento do acesso.
      expect(g.apagarEm).toBe(Math.max(g.ocorridoEm, g.ultimoUsoEm ?? 0) + PRAZO_DOS_REGISTROS_DE_ACESSO_MS);
      expect(g.apagarEm).toBeGreaterThan(antes + 150 * DIA);
    }

    expect(await db.select().from(sessions).where(eq(sessions.userId, contaId))).toEqual([]);
    expect(await db.select().from(users).where(eq(users.id, contaId))).toEqual([]);
  });

  it("a cópia refeita (exclusão que caiu no meio) não duplica o que já foi guardado", async () => {
    const db = await exigirDb();
    const agora = Date.now();
    // Os originais já saíram na primeira exclusão; um acesso que não tinha sido guardado ainda existe.
    await db.insert(auditLogs).values({
      userId: contaId, action: "LOGIN", resource: "auth", status: "success", ipAddress: "203.0.113.10", createdAt: new Date(agora - 3 * DIA),
    });
    expect(await guardarRegistrosDeAcesso(db, { id: contaId, email }, agora)).toBe(1);
    // De novo, sem nada novo: nada entra.
    expect(await guardarRegistrosDeAcesso(db, { id: contaId, email }, agora)).toBe(0);
    await db.delete(auditLogs).where(eq(auditLogs.userId, contaId));
    const guardados = await db.select().from(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, contaId));
    expect(guardados.map(g => g.ipAddress).sort()).toEqual(["203.0.113.10", "203.0.113.7", "203.0.113.7"]);
    // Fica como o primeiro teste deixou, para a varredura abaixo.
    await db.delete(registrosDeAcessoGuardados).where(and(eq(registrosDeAcessoGuardados.contaId, contaId), eq(registrosDeAcessoGuardados.ipAddress, "203.0.113.10")));
  });

  it("a varredura apaga só o que passou dos 6 meses", async () => {
    const db = await exigirDb();
    const guardados = await db.select().from(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, contaId));
    const maisCedo = Math.min(...guardados.map(g => g.apagarEm));
    const maisTarde = Math.max(...guardados.map(g => g.apagarEm));

    // Ainda no prazo: nada sai.
    await apagarRegistrosDeAcessoVencidos(db, maisCedo - 1);
    expect(await db.select().from(registrosDeAcessoGuardados).where(inArray(registrosDeAcessoGuardados.id, guardados.map(g => g.id)))).toHaveLength(2);

    // Passado o prazo de todas: saem todas.
    await apagarRegistrosDeAcessoVencidos(db, maisTarde + 1);
    expect(await db.select().from(registrosDeAcessoGuardados).where(eq(registrosDeAcessoGuardados.contaId, contaId))).toEqual([]);
  });
});
