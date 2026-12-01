import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "./db";
import { networkSugestoes } from "../drizzle/schema";
import { apagarPendenciasDaReuniao } from "./network-extracao";
import { apagarPelaChave } from "./test/apagar-pela-chave";
import { terminaComALinhaPresa } from "./test/linha-presa";

/**
 * As pendências que saem com a reunião (apagarPendenciasDaReuniao), contra o
 * banco real DE TESTE; sem DATABASE_URL_TESTES, se pula. O que se prova é a
 * trava, que um dublê não tem: a limpeza de uma dona não espera pela linha de
 * OUTRA, e, dentro de uma transação, apaga também a pendência gravada depois
 * da primeira leitura dela.
 */
const temBanco = Boolean(process.env.DATABASE_URL_TESTES);
// O mesmo prefixo, único por execução: no índice (dona, contato), a primeira
// linha depois das da DONA é a da VIZINHA, sem a de outro arquivo no meio.
const PREFIXO = `teste-pendencias-${crypto.randomUUID()}`;
const DONA = `${PREFIXO}-a`;
const VIZINHA = `${PREFIXO}-b`;
const AGORA = Date.now();

type Nova = typeof networkSugestoes.$inferInsert;
const pendencia = (ownerId: string, meetingId: string, extra: Partial<Nova> = {}): Nova => ({
  id: crypto.randomUUID(), ownerId, meetingId, origem: "reuniao", campo: "cargo", valor: "Diretora", createdAt: AGORA, updatedAt: AGORA, ...extra,
});
const banco = async () => (await getDb())!;
const linhasDe = async (ownerId: string) => (await banco())
  .select({ id: networkSugestoes.id, meetingId: networkSugestoes.meetingId, meetingSuggestionId: networkSugestoes.meetingSuggestionId })
  .from(networkSugestoes).where(eq(networkSugestoes.ownerId, ownerId));

describe.skipIf(!temBanco)("Pendências que saem com a reunião (integração)", () => {
  afterEach(async () => {
    await apagarPelaChave(await banco(), networkSugestoes, inArray(networkSugestoes.ownerId, [DONA, VIZINHA]));
  });

  it("não espera pela linha de outra dona, a vizinha no índice, que outra transação está apagando", async () => {
    const db = await banco();
    const daVizinha = pendencia(VIZINHA, crypto.randomUUID());
    await db.insert(networkSugestoes).values(daVizinha);
    // A reunião sem pendência nenhuma é a da junção no deadlock do CI: era
    // procurando o fim da faixa da dona que o UPDATE travava a linha vizinha.
    const terminou = await terminaComALinhaPresa(
      db,
      tx => tx.delete(networkSugestoes).where(eq(networkSugestoes.id, daVizinha.id)),
      () => apagarPendenciasDaReuniao(db, DONA, crypto.randomUUID()),
    );
    expect(terminou).toBe(true);
    expect((await linhasDe(VIZINHA)).map(linha => linha.id)).toEqual([daVizinha.id]);
  });

  it("numa transação que já leu o banco, apaga também a pendência com trecho gravada depois dessa leitura", async () => {
    const db = await banco();
    const reuniao = crypto.randomUUID();
    await db.transaction(async tx => {
      // A primeira leitura comum fixa o retrato da transação (REPEATABLE READ).
      expect(await tx.select({ id: networkSugestoes.id }).from(networkSugestoes).where(eq(networkSugestoes.ownerId, DONA))).toEqual([]);
      await db.insert(networkSugestoes).values(pendencia(DONA, reuniao, { campo: "preciso", trecho: "precisamos de uma transportadora" }));
      await apagarPendenciasDaReuniao(tx, DONA, reuniao);
    });
    expect(await linhasDe(DONA)).toEqual([]);
  });

  it("solta da reunião o que já é do contato e não cita a transcrição, apaga o resto e não toca em outra reunião nem em outra dona", async () => {
    const db = await banco();
    const reuniao = crypto.randomUUID();
    const sugestao = crypto.randomUUID();
    const doContato = pendencia(DONA, reuniao, { contactId: 7, meetingSuggestionId: sugestao });
    const doContatoComTrecho = pendencia(DONA, reuniao, { contactId: 7, campo: "tenho", trecho: "temos galpão" });
    const semContato = pendencia(DONA, reuniao, { meetingSuggestionId: sugestao });
    const deOutraReuniao = pendencia(DONA, crypto.randomUUID(), { trecho: "outra conversa" });
    const daVizinha = pendencia(VIZINHA, reuniao, { trecho: "da vizinha" });
    await db.insert(networkSugestoes).values([doContato, doContatoComTrecho, semContato, deOutraReuniao, daVizinha]);

    await apagarPendenciasDaReuniao(db, DONA, reuniao);

    const ficaram = new Map((await linhasDe(DONA)).map(linha => [linha.id, linha]));
    expect([...ficaram.keys()].sort()).toEqual([doContato.id, deOutraReuniao.id].sort());
    expect(ficaram.get(doContato.id)).toMatchObject({ meetingId: null, meetingSuggestionId: null });
    expect(ficaram.get(deOutraReuniao.id)).toMatchObject({ meetingId: deOutraReuniao.meetingId });
    expect((await linhasDe(VIZINHA)).map(linha => linha.id)).toEqual([daVizinha.id]);
  });
});
