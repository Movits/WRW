import { z } from "zod";
import { TELA_DA_CRITICA_MAX, TEXTO_DA_CRITICA_MAX } from "@shared/criticas-do-app";
import { protectedProcedure, router } from "../_core/trpc";
import { listarCriticas, mandarCritica } from "../criticas-do-app";
import { plataformaProcedure } from "./_procedures";

/**
 * O "Mandar crítica" do menu (pedido da Glenda em 11/11/2026). Mandar é de
 * toda conta logada; ler é só da staff (admin e presidente), como as outras
 * listas que atravessam todas as contas no Painel Ouro: Ouro sem cargo leva
 * FORBIDDEN. As regras moram em server/criticas-do-app.ts.
 */
export const criticasRouter = router({
  mandar: protectedProcedure
    .input(z.object({
      texto: z.string().max(TEXTO_DA_CRITICA_MAX * 2),
      // A tela manda window.location.pathname; o servidor limpa (telaDaCritica).
      tela: z.string().max(TELA_DA_CRITICA_MAX * 10),
    }))
    .mutation(({ ctx, input }) => {
      const agente = ctx.req.headers["user-agent"];
      return mandarCritica({
        userId: ctx.user.id,
        texto: input.texto,
        tela: input.tela,
        userAgent: typeof agente === "string" ? agente : null,
      });
    }),

  listar: plataformaProcedure
    .input(z.object({
      antes: z.object({ criadaEm: z.number().int().nonnegative(), id: z.number().int().positive() }).optional(),
    }).optional())
    .query(({ input }) => listarCriticas(input?.antes)),
});
