import crypto from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";

vi.hoisted(() => { process.env.JWT_SECRET ??= "jwt-secret-somente-para-testes"; });

import bcrypt from "bcryptjs";
import { getDb } from "./db";
import { auditLogs, loginAttempts, platformNotifications, saidasDaConta, sessions, users } from "../drizzle/schema";
import { PRAZO_DE_ARREPENDIMENTO_MS } from "@shared/exclusao-de-conta";
import { loginUser, MENSAGEM_CONTA_DESATIVADA } from "./auth";
import { abrirSessao } from "./sessao";
import {
  ACAO_CANCELAMENTO, ACAO_EXCLUSAO, ACAO_PEDIDO, RecusaDoPedido, excluirContasVencidas, pedirExclusao, diaDoPedido,
} from "./exclusao-adiada";
import { apagarPelaChave } from "./test/apagar-pela-chave";

/**
 * A exclusão com prazo de arrependimento contra um banco real DE TESTE (sem
 * DATABASE_URL_TESTES, se pula): pedir desativa e guarda a conta, derruba as
 * sessões e grava o motivo sem a conta; entrar de novo pela senha dentro dos 30
 * dias desfaz o pedido; a conta desativada pela equipe segue recusada; vencido o
 * prazo, a entrada é recusada e a varredura exclui a conta de vez (a exclusão
 * definitiva de sempre, server/exclusao-de-conta.ts), sem tocar na que ainda
 * está no prazo.
 */

const temBanco = Boolean(process.env.DATABASE_URL_TESTES);
const SENHA = "senha-de-teste";
const DIA = 24 * 60 * 60 * 1000;
const PROVA = { ipAddress: "203.0.113.9", userAgent: "vitest" };

const idsDeContas = new Set<number>();
const emails = new Set<string>();
const comentarios = new Set<string>();

async function db() {
  return (await getDb())!;
}

async function criarConta(ativa = true) {
  const openId = `ea-${crypto.randomUUID()}`;
  const email = `ea-${crypto.randomUUID().slice(0, 8)}@exemplo.test`;
  emails.add(email);
  await (await db()).insert(users).values({
    openId, email, name: "Teste Exclusão", onboardingCompleted: true, isActive: ativa,
    passwordHash: bcrypt.hashSync(SENHA, 4),
  });
  const [conta] = await (await db()).select().from(users).where(eq(users.openId, openId)).limit(1);
  idsDeContas.add(conta.id);
  return conta;
}

const contaDe = async (id: number) => (await (await db()).select().from(users).where(eq(users.id, id)).limit(1))[0] ?? null;
const auditoriaDe = async (userId: number, acao: string) =>
  (await db()).select().from(auditLogs).where(and(eq(auditLogs.userId, userId), eq(auditLogs.action, acao)));
const sessoesAtivas = async (userId: number) =>
  (await db()).select().from(sessions).where(and(eq(sessions.userId, userId), eq(sessions.isActive, true)));

function novoComentario() {
  const comentario = `comentário ${crypto.randomUUID()}`;
  comentarios.add(comentario);
  return comentario;
}

afterAll(async () => {
  if (!temBanco) return;
  const banco = await db();
  const ids = Array.from(idsDeContas);
  if (ids.length) {
    await apagarPelaChave(banco, sessions, inArray(sessions.userId, ids));
    await apagarPelaChave(banco, auditLogs, inArray(auditLogs.userId, ids));
    await apagarPelaChave(banco, platformNotifications, inArray(platformNotifications.userId, ids));
    await apagarPelaChave(banco, users, inArray(users.id, ids));
  }
  if (emails.size) await apagarPelaChave(banco, loginAttempts, inArray(loginAttempts.identifier, Array.from(emails)));
  if (comentarios.size) await apagarPelaChave(banco, saidasDaConta, inArray(saidasDaConta.comentario, Array.from(comentarios)));
});

describe.skipIf(!temBanco)("pedir a exclusão", () => {
  it("desativa e guarda a conta, derruba as sessões e grava o motivo sem a conta", async () => {
    const conta = await criarConta();
    await abrirSessao({ usuaria: conta, ip: PROVA.ipAddress, userAgent: PROVA.userAgent });
    expect(await sessoesAtivas(conta.id)).toHaveLength(1);
    const comentario = novoComentario();
    const antes = Date.now();

    const { excluiEm } = await pedirExclusao(await db(), conta, { motivo: "privacidade", comentario: `  ${comentario}  ` }, PROVA);

    const depois = await contaDe(conta.id);
    expect(depois).toMatchObject({ isActive: false });
    expect(depois!.exclusaoPedidaEm).toBeGreaterThanOrEqual(antes);
    expect(excluiEm).toBe(depois!.exclusaoPedidaEm! + PRAZO_DE_ARREPENDIMENTO_MS);
    expect(await sessoesAtivas(conta.id)).toHaveLength(0);
    const saidas = await (await db()).select().from(saidasDaConta).where(eq(saidasDaConta.comentario, comentario));
    expect(saidas).toEqual([{ id: expect.any(Number), motivo: "privacidade", comentario, pedidoEm: diaDoPedido(depois!.exclusaoPedidaEm!) }]);
    expect(saidas[0].pedidoEm).not.toBe(depois!.exclusaoPedidaEm);
    const [registro] = await auditoriaDe(conta.id, ACAO_PEDIDO);
    expect(registro.details).toEqual({ motivo: "privacidade", excluiEm });
  });

  it("o segundo pedido (outra aba) é CONFLICT e não grava outro motivo", async () => {
    const conta = await criarConta();
    await pedirExclusao(await db(), conta, { motivo: "nao_uso", comentario: novoComentario() }, PROVA);
    const segundo = novoComentario();
    await expect(pedirExclusao(await db(), conta, { motivo: "outro", comentario: segundo }, PROVA))
      .rejects.toBeInstanceOf(RecusaDoPedido);
    expect(await (await db()).select().from(saidasDaConta).where(eq(saidasDaConta.comentario, segundo))).toEqual([]);
    expect(await auditoriaDe(conta.id, ACAO_PEDIDO)).toHaveLength(1);
  });
});

describe.skipIf(!temBanco)("entrar de novo dentro do prazo cancela", () => {
  it("a entrada pela senha reativa a conta, apaga a marca, registra e avisa no sino", async () => {
    const conta = await criarConta();
    await pedirExclusao(await db(), conta, { motivo: "outra_conta", comentario: novoComentario() }, PROVA);

    const entrada = await loginUser({ email: conta.email!, password: SENHA, ip: PROVA.ipAddress, userAgent: PROVA.userAgent });
    expect(entrada.token).toBeTruthy();

    expect(await contaDe(conta.id)).toMatchObject({ isActive: true, exclusaoPedidaEm: null });
    expect(await auditoriaDe(conta.id, ACAO_CANCELAMENTO)).toHaveLength(1);
    const avisos = await (await db()).select().from(platformNotifications).where(eq(platformNotifications.userId, conta.id));
    expect(avisos.map(aviso => aviso.title)).toContain("A exclusão da sua conta foi cancelada");
    expect(await sessoesAtivas(conta.id)).toHaveLength(1);

    // A conta voltou e a varredura não a vê, nem com o relógio muito à frente.
    await excluirContasVencidas(await db(), { agora: Date.now() + 2 * PRAZO_DE_ARREPENDIMENTO_MS, limite: 1000 });
    expect(await contaDe(conta.id)).not.toBeNull();
  });

  it("senha errada não cancela", async () => {
    const conta = await criarConta();
    await pedirExclusao(await db(), conta, { motivo: "outro", comentario: novoComentario() }, PROVA);
    await expect(loginUser({ email: conta.email!, password: "errada", ip: PROVA.ipAddress })).rejects.toThrow(/incorretos/);
    expect(await contaDe(conta.id)).toMatchObject({ isActive: false });
    expect(await auditoriaDe(conta.id, ACAO_CANCELAMENTO)).toHaveLength(0);
  });

  it("a conta desativada pela equipe (sem pedido) segue recusada", async () => {
    const conta = await criarConta(false);
    await expect(loginUser({ email: conta.email!, password: SENHA, ip: PROVA.ipAddress })).rejects.toThrow(MENSAGEM_CONTA_DESATIVADA);
    expect(await contaDe(conta.id)).toMatchObject({ isActive: false, exclusaoPedidaEm: null });
  });
});

describe.skipIf(!temBanco)("vencido o prazo", () => {
  it("a entrada é recusada e a varredura exclui a conta de vez, sem tocar na que está no prazo", async () => {
    const vencida = await criarConta();
    const noPrazo = await criarConta();
    const agora = Date.now();
    await pedirExclusao(await db(), vencida, { motivo: "nao_uso", comentario: novoComentario() }, PROVA, agora - PRAZO_DE_ARREPENDIMENTO_MS - DIA);
    await pedirExclusao(await db(), noPrazo, { motivo: "nao_uso", comentario: novoComentario() }, PROVA, agora - PRAZO_DE_ARREPENDIMENTO_MS + DIA);

    await expect(loginUser({ email: vencida.email!, password: SENHA, ip: PROVA.ipAddress })).rejects.toThrow(MENSAGEM_CONTA_DESATIVADA);
    expect(await contaDe(vencida.id)).toMatchObject({ isActive: false });

    const resultado = await excluirContasVencidas(await db(), { agora, limite: 1000 });
    expect(resultado.excluidas).toBeGreaterThanOrEqual(1);
    expect(await contaDe(vencida.id)).toBeNull();
    const [registro] = await auditoriaDe(vencida.id, ACAO_EXCLUSAO);
    expect(registro).toMatchObject({ resource: "conta" });
    expect((registro.details as Record<string, unknown>).origem).toBe("fim_do_prazo_de_arrependimento");
    // O pedido (ACCOUNT_DELETION_REQUESTED) saiu com o resto da auditoria da conta.
    expect(await auditoriaDe(vencida.id, ACAO_PEDIDO)).toHaveLength(0);

    expect(await contaDe(noPrazo.id)).toMatchObject({ isActive: false });
    expect((await contaDe(noPrazo.id))!.exclusaoPedidaEm).toBeGreaterThan(0);
  });
});
