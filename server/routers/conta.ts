// A conta da própria dona: hoje só a exclusão.
//
// Desde 28/11/2026 (pedido do Roberto) a exclusão tem prazo de arrependimento:
// o procedimento daqui GRAVA O PEDIDO (desativa a conta e a guarda por 30 dias,
// com o "por que você está saindo"), e a exclusão definitiva roda no fim do
// prazo, pela varredura (server/exclusao-adiada.ts). Entrar de novo dentro do
// prazo desfaz o pedido. As três travas abaixo seguem valendo para o pedido.
//
// O cartão "Não existe caminho para excluir os dados de uma usuária" pedia o
// caminho que faltava: até aqui a única forma de sair da plataforma era pedir
// para alguém rodar SQL à mão no Aiven. O que este procedimento faz de
// diferente de um DELETE solto está em `server/exclusao-de-conta.ts`; o que
// está AQUI é a autorização, e ela tem três travas, nesta ordem:
//
// 1. A palavra digitada tem de ser o e-mail da própria conta. Não é segurança
//    (quem está logada sabe o próprio e-mail): é a trava contra o clique sem
//    querer, e é independente de idioma — uma palavra traduzida em 10 JSONs
//    nunca casaria com uma constante do servidor.
// 2. A SENHA é conferida de novo, com bcrypt, como no login. Sessão roubada não
//    apaga a vida de ninguém. Conta sem senha (login por provedor externo) é
//    recusada com instrução, não com erro genérico.
// 3. A última administradora não pode se apagar. Sem nenhuma conta
//    {admin, president, gold} a plataforma fica sem moderação de oportunidade,
//    sem painel e sem quem conceda Ouro — um estado do qual não se sai pela
//    interface.
//
// Tentativa de senha errada é registrada e, passando de LIMITE_DE_TENTATIVAS na
// janela, o procedimento fecha: o limite por minuto da API (por conta, ver
// server/_core/limite-de-requisicoes.ts) não serve de nada aqui, porque este
// endpoint responde "senha certa/errada" para quem já tem a sessão.

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { protectedProcedure, router } from "../_core/trpc";
import { exigirDb } from "../db";
import { createAuditLog } from "../security";
import { getRequestIp } from "../password-reset-security";
import { auditLogs, users } from "../../drizzle/schema";
import { COMENTARIO_DE_SAIDA_MAX, MOTIVOS_DE_SAIDA } from "@shared/exclusao-de-conta";
import { ACAO_EXCLUSAO, ACAO_PEDIDO, impedimentosDaSaida, pedirExclusao, RecusaDoPedido } from "../exclusao-adiada";

export { ACAO_EXCLUSAO, ACAO_PEDIDO };
export const ACAO_EXCLUSAO_RECUSADA = "ACCOUNT_DELETE_FAILED";
export const LIMITE_DE_TENTATIVAS = 5;
export const JANELA_DE_TENTATIVAS_MS = 15 * 60 * 1000;

/** Os papéis que enxergam o painel de governança (o mesmo trio de `_procedures.ts`). */
export const PAPEIS_DE_GOVERNANCA = ["admin", "president", "gold"] as const;

/**
 * O que a dona tem de digitar para confirmar. O e-mail da própria conta quando
 * existe; a palavra fixa quando a conta veio de provedor externo sem e-mail.
 * Pura, para o teste e o client concordarem sem copiar a regra.
 */
export const PALAVRA_DE_CONFIRMACAO = "EXCLUIR";

// O registro da exclusão definitiva saiu para server/exclusao-adiada.ts, que a
// roda no fim do prazo; os nomes continuam exportados daqui para quem já os lia.
export { TETO_DE_CHAVES_NA_AUDITORIA, pastaDaChave, impressaoDaChave, chavesParaAuditoria } from "../exclusao-adiada";

export function confirmacaoEsperada(email: string | null | undefined): string {
  const limpo = (email ?? "").trim();
  return limpo ? limpo.toLowerCase() : PALAVRA_DE_CONFIRMACAO;
}

export function confirmacaoConfere(email: string | null | undefined, digitado: string): boolean {
  return digitado.trim().toLowerCase() === confirmacaoEsperada(email).toLowerCase();
}

export const contaRouter = router({
  /**
   * O que a tela precisa saber ANTES de oferecer o botão: o que digitar, se a
   * conta tem senha para conferir e se ela é a última administradora. Assim o
   * aviso aparece na tela em vez de virar erro depois de digitar tudo.
   */
  requisitosDaExclusao: protectedProcedure.query(async ({ ctx }) => {
    const db = await exigirDb();
    const [outras] = await db.select({ total: sql<number>`COUNT(*)` })
      .from(users)
      .where(and(
        inArray(users.role, [...PAPEIS_DE_GOVERNANCA]),
        // Conta desativada não governa nada: ela não entra (o
        // `sdk.authenticateRequest` recusa conta inativa), e a que pediu a
        // exclusão só volta se entrar de novo dentro dos 30 dias. Sem este
        // filtro, a última administradora ATIVA sai achando que deixou outra
        // no lugar.
        eq(users.isActive, true),
        sql`${users.id} <> ${ctx.user.id}`,
      ));
    const souGovernanca = (PAPEIS_DE_GOVERNANCA as readonly string[]).includes(ctx.user.role);
    return {
      confirmacaoEsperada: confirmacaoEsperada(ctx.user.email),
      temSenha: Boolean(ctx.user.passwordHash),
      ultimaAdministradora: souGovernanca && Number(outras?.total ?? 0) === 0,
    };
  }),

  /**
   * Pede a exclusão da conta. Nada sai na hora: a conta é desativada e guardada
   * por 30 dias (server/exclusao-adiada.ts). As sessões caem, o cookie sai e a
   * resposta diz o dia em que a exclusão definitiva acontece.
   */
  pedirExclusaoDaConta: protectedProcedure
    .input(z.object({
      senha: z.string().min(1).max(200),
      confirmacao: z.string().min(1).max(320),
      motivo: z.enum(MOTIVOS_DE_SAIDA),
      comentario: z.string().max(COMENTARIO_DE_SAIDA_MAX).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await exigirDb();
      const ipAddress = getRequestIp(ctx.req.headers["x-forwarded-for"], ctx.req.ip);
      const userAgent = ctx.req.headers["user-agent"];

      const inicioDaJanela = new Date(Date.now() - JANELA_DE_TENTATIVAS_MS);
      const [tentativas] = await db.select({ total: sql<number>`COUNT(*)` })
        .from(auditLogs)
        .where(and(
          eq(auditLogs.userId, ctx.user.id),
          eq(auditLogs.action, ACAO_EXCLUSAO_RECUSADA),
          sql`${auditLogs.createdAt} >= ${inicioDaJanela}`,
        ));
      if (Number(tentativas?.total ?? 0) >= LIMITE_DE_TENTATIVAS) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Muitas tentativas de exclusão. Espere 15 minutos e tente de novo.",
        });
      }

      // Trava 1: a confirmação digitada. Erro de digitação não vira tentativa
      // registrada — só a senha errada vira.
      if (!confirmacaoConfere(ctx.user.email, input.confirmacao)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Para confirmar, digite exatamente: ${confirmacaoEsperada(ctx.user.email)}`,
        });
      }

      // Trava 2: a senha. Sem hash não há o que conferir, e apagar tudo sem
      // conferir nada é justamente o que este procedimento não pode fazer.
      if (!ctx.user.passwordHash) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Esta conta não tem senha cadastrada. Use \"Esqueci minha senha\" para criar uma e depois volte para excluir a conta.",
        });
      }
      const bcrypt = await import("bcryptjs");
      const senhaConfere = await bcrypt.compare(input.senha, ctx.user.passwordHash);
      if (!senhaConfere) {
        await createAuditLog({
          userId: ctx.user.id,
          action: ACAO_EXCLUSAO_RECUSADA,
          resource: "conta",
          ipAddress,
          userAgent,
          status: "failure",
          riskLevel: "medium",
        });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Senha incorreta." });
      }

      // Trava 3: a última administradora.
      const souGovernanca = (PAPEIS_DE_GOVERNANCA as readonly string[]).includes(ctx.user.role);
      if (souGovernanca) {
        const [outras] = await db.select({ total: sql<number>`COUNT(*)` })
          .from(users)
          .where(and(
            inArray(users.role, [...PAPEIS_DE_GOVERNANCA]),
            eq(users.isActive, true),
            sql`${users.id} <> ${ctx.user.id}`,
          ));
        if (Number(outras?.total ?? 0) === 0) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Você é o último administrador da plataforma. Promova outro membro a Ouro antes de excluir sua conta.",
          });
        }
      }

      // O que precisa ser resolvido antes de sair (hoje nada; um dia, o saldo a sacar).
      const impedimentos = await impedimentosDaSaida(db, ctx.user);
      if (impedimentos.length) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: impedimentos.join(" ") });
      }

      let resultado: { excluiEm: number };
      try {
        resultado = await pedirExclusao(
          db,
          { id: ctx.user.id, openId: ctx.user.openId },
          { motivo: input.motivo, comentario: input.comentario },
          { ipAddress, userAgent },
        );
      } catch (erro) {
        if (erro instanceof RecusaDoPedido) throw new TRPCError({ code: erro.codigoTrpc, message: erro.message });
        throw erro;
      }

      // As sessões caíram no pedido, então o JWT do navegador já não resolve;
      // o cookie sai também para a próxima requisição não chegar como "sessão
      // inválida" e sim como visitante.
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });

      return { sucesso: true as const, excluiEm: resultado.excluiEm };
    }),
});
