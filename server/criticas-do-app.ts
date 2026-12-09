import { TRPCError } from "@trpc/server";
import { and, desc, eq, lt, or } from "drizzle-orm";
import { criticasDoApp, userProfiles, users } from "../drizzle/schema";
import {
  aparelhoDoNavegador,
  CRITICAS_POR_JANELA,
  CRITICAS_POR_PAGINA,
  JANELA_DAS_CRITICAS_MS,
  telaDaCritica,
  TEXTO_DA_CRITICA_MAX,
  TEXTO_DA_CRITICA_MIN,
  type AparelhoDaCritica,
} from "@shared/criticas-do-app";
import { criarTeto } from "./assistente-de-texto";
import { exigirDb } from "./db";

/**
 * O "Mandar crítica" (pedido da Glenda em 11/11/2026, item U4 da auditoria).
 *
 * Quem está logada manda uma crítica de qualquer tela; ela vira uma linha de
 * `criticas_do_app` com a tela (só o caminho, sem consulta nem token), o
 * aparelho (do User-Agent, lido aqui e não mandado pela tela) e a data. A
 * administração lê na aba "Críticas" do Painel Ouro (`listarCriticas`, só a
 * staff, por plataformaProcedure no router).
 *
 * O "áudio curto" do pedido é o "Gravar áudio" que os campos livres já têm
 * (AssistenteDeTexto): a fala vira texto no campo e o áudio não fica guardado.
 */

type Banco = Awaited<ReturnType<typeof exigirDb>>;

/** Teto por conta, em memória, como o do ditado: basta à instância única. */
export const tetoDeCriticas = criarTeto(
  CRITICAS_POR_JANELA,
  JANELA_DAS_CRITICAS_MS,
  "Muitas críticas em sequência. Aguarde alguns minutos e tente de novo.",
);

export type NovaCritica = {
  userId: number;
  texto: string;
  tela: string;
  userAgent: string | null;
};

export async function mandarCritica(nova: NovaCritica, db?: Banco, agora = Date.now()) {
  const texto = nova.texto.trim();
  if (texto.length < TEXTO_DA_CRITICA_MIN || texto.length > TEXTO_DA_CRITICA_MAX) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Escreva a crítica antes de mandar." });
  }
  const tela = telaDaCritica(nova.tela);
  if (!tela) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Tela de origem inválida." });
  }
  const aparelho = aparelhoDoNavegador(nova.userAgent);
  // A vaga sai antes do banco; se o banco falhar, ela volta.
  const liberar = tetoDeCriticas.reservar(String(nova.userId));
  try {
    const banco = db ?? await exigirDb();
    await banco.insert(criticasDoApp).values({ userId: nova.userId, texto, tela, aparelho, criadaEm: agora });
  } catch (erro) {
    liberar();
    throw erro;
  }
  return { recebidaEm: agora, aparelho };
}

export type CursorDasCriticas = { criadaEm: number; id: number };

export type CriticaNaLista = {
  id: number;
  texto: string;
  tela: string;
  aparelho: AparelhoDaCritica | string;
  criadaEm: number;
  quem: { id: number; nome: string | null; email: string | null };
};

/** As críticas, da mais nova para a mais antiga, de 30 em 30 (cursor). */
export async function listarCriticas(antes?: CursorDasCriticas, db?: Banco) {
  const banco = db ?? await exigirDb();
  const linhas = await banco.select({
    id: criticasDoApp.id,
    texto: criticasDoApp.texto,
    tela: criticasDoApp.tela,
    aparelho: criticasDoApp.aparelho,
    criadaEm: criticasDoApp.criadaEm,
    userId: criticasDoApp.userId,
    nomeDaConta: users.name,
    email: users.email,
    nomeDoPerfil: userProfiles.displayName,
  }).from(criticasDoApp)
    .leftJoin(users, eq(users.id, criticasDoApp.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, criticasDoApp.userId))
    .where(antes
      ? or(
          lt(criticasDoApp.criadaEm, antes.criadaEm),
          and(eq(criticasDoApp.criadaEm, antes.criadaEm), lt(criticasDoApp.id, antes.id)),
        )
      : undefined)
    .orderBy(desc(criticasDoApp.criadaEm), desc(criticasDoApp.id))
    .limit(CRITICAS_POR_PAGINA + 1);
  const pagina = linhas.slice(0, CRITICAS_POR_PAGINA);
  const ultima = pagina[pagina.length - 1];
  return {
    criticas: pagina.map((linha): CriticaNaLista => ({
      id: linha.id,
      texto: linha.texto,
      tela: linha.tela,
      aparelho: linha.aparelho,
      criadaEm: Number(linha.criadaEm),
      quem: {
        id: linha.userId,
        nome: linha.nomeDoPerfil?.trim() || linha.nomeDaConta?.trim() || null,
        email: linha.email ?? null,
      },
    })),
    proxima: linhas.length > CRITICAS_POR_PAGINA && ultima ? { criadaEm: Number(ultima.criadaEm), id: ultima.id } : null,
  };
}
