import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET ??= "jwt-secret-somente-para-testes";
});

/**
 * As três travas de `conta.pedirExclusaoDaConta` (server/routers/conta.ts),
 * rodadas de verdade pelo `createCaller`: a palavra digitada, a senha e a última
 * administradora. Desde 28/11/2026 o procedimento só GRAVA O PEDIDO (a conta fica
 * 30 dias guardada): o pedido é testado em `exclusao-adiada.test.ts`, o que apaga
 * em `exclusao-de-conta.test.ts`; aqui `pedirExclusao` é dublê, e metade destes
 * testes prova que ele NÃO foi chamado.
 *
 * Por que cada uma existe:
 * - sem conferir a senha, uma sessão roubada (ou um notebook aberto) apaga a
 *   rede de contatos inteira de uma membra, sem volta;
 * - sem a palavra digitada, o botão vira clique sem querer;
 * - sem a trava da última administradora, a plataforma fica sem moderação de
 *   oportunidade e sem painel, um estado do qual não se sai pela interface.
 */

const excluirContaFalso = vi.fn();
const auditoria: Array<Record<string, unknown>> = [];

vi.mock("./exclusao-adiada", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  pedirExclusao: (...args: unknown[]) => excluirContaFalso(...args),
}));

vi.mock("./security", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createAuditLog: async (params: Record<string, unknown>) => { auditoria.push(params); },
}));

const compararSenha = vi.fn();
vi.mock("bcryptjs", () => ({
  compare: (...args: unknown[]) => compararSenha(...args),
  default: { compare: (...args: unknown[]) => compararSenha(...args) },
}));

let tentativasNaJanela = 0;
let outrasAdministradoras = 1;

vi.mock("./db", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  exigirDb: async () => fakeDb,
}));

import { appRouter } from "./routers";
import { COOKIE_NAME } from "../shared/const";
import type { TrpcContext } from "./_core/context";
import { auditLogs, users } from "../drizzle/schema";
import {
  ACAO_EXCLUSAO_RECUSADA, LIMITE_DE_TENTATIVAS,
  confirmacaoConfere, confirmacaoEsperada,
} from "./routers/conta";
import { RecusaDoPedido } from "./exclusao-adiada";

const fakeDb = {
  select: () => ({
    from: (tabela: unknown) => ({
      where: async () => {
        if (tabela === auditLogs) return [{ total: tentativasNaJanela }];
        if (tabela === users) return [{ total: outrasAdministradoras }];
        return [];
      },
    }),
  }),
} as never;

type Usuaria = NonNullable<TrpcContext["user"]>;

function contexto(sobrescreve: Partial<Usuaria> = {}) {
  const cookiesLimpos: string[] = [];
  const user = {
    id: 7,
    openId: "open-7",
    email: "Dona@Exemplo.com",
    name: "Dona",
    passwordHash: "$2a$hash",
    role: "silver",
    loginMethod: "email",
    emailVerified: true,
    isActive: true,
    isVerified: true,
    onboardingCompleted: true,
    country: "BR",
    company: null,
    position: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    ...sobrescreve,
  } as Usuaria;
  const ctx: TrpcContext = {
    user,
    req: { protocol: "https", headers: {}, ip: "203.0.113.9" } as TrpcContext["req"],
    res: { clearCookie: (nome: string) => { cookiesLimpos.push(nome); } } as unknown as TrpcContext["res"],
  };
  return { ctx, cookiesLimpos, caller: appRouter.createCaller(ctx) };
}

const EXCLUI_EM = Date.UTC(2026, 11, 28);

beforeEach(() => {
  excluirContaFalso.mockReset();
  excluirContaFalso.mockResolvedValue({ excluiEm: EXCLUI_EM });
  compararSenha.mockReset();
  compararSenha.mockResolvedValue(true);
  auditoria.length = 0;
  tentativasNaJanela = 0;
  outrasAdministradoras = 1;
});

describe("a palavra digitada (trava 1)", () => {
  it("o e-mail confere sem ligar para maiúsculas nem espaços", () => {
    expect(confirmacaoConfere("Dona@Exemplo.com", "  dona@exemplo.com ")).toBe(true);
    expect(confirmacaoConfere("Dona@Exemplo.com", "dona@exemplo.co")).toBe(false);
  });

  it("conta sem e-mail confirma pela palavra fixa, e ela não é traduzida", () => {
    expect(confirmacaoEsperada(null)).toBe("EXCLUIR");
    expect(confirmacaoConfere(null, "excluir")).toBe(true);
    expect(confirmacaoConfere("   ", "EXCLUIR")).toBe(true);
    expect(confirmacaoConfere(null, "delete")).toBe(false);
  });

  it("confirmação errada não apaga nada e nem confere a senha", async () => {
    const { caller } = contexto();
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "certa", confirmacao: "sim" }))
      .rejects.toThrow(/digite exatamente/i);
    expect(excluirContaFalso).not.toHaveBeenCalled();
    expect(compararSenha).not.toHaveBeenCalled();
    expect(auditoria).toHaveLength(0);
  });
});

describe("a senha (trava 2)", () => {
  it("senha errada registra a tentativa e não apaga nada", async () => {
    compararSenha.mockResolvedValue(false);
    const { caller } = contexto();
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "errada", confirmacao: "dona@exemplo.com" }))
      .rejects.toThrow("Senha incorreta.");
    expect(excluirContaFalso).not.toHaveBeenCalled();
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ action: ACAO_EXCLUSAO_RECUSADA, status: "failure", userId: 7 });
  });

  it("conta sem senha é recusada com instrução, não com erro genérico", async () => {
    const { caller } = contexto({ passwordHash: null });
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "x", confirmacao: "dona@exemplo.com" }))
      .rejects.toThrow(/Esqueci minha senha/);
    expect(excluirContaFalso).not.toHaveBeenCalled();
  });

  it("passando do limite de tentativas, fecha antes de conferir a senha", async () => {
    tentativasNaJanela = LIMITE_DE_TENTATIVAS;
    const { caller } = contexto();
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "certa", confirmacao: "dona@exemplo.com" }))
      .rejects.toThrow(/Muitas tentativas/);
    expect(compararSenha).not.toHaveBeenCalled();
    expect(excluirContaFalso).not.toHaveBeenCalled();
  });
});

describe("a última administradora (trava 3)", () => {
  it("presidenta sozinha não se apaga", async () => {
    outrasAdministradoras = 0;
    const { caller } = contexto({ role: "president" });
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "certa", confirmacao: "dona@exemplo.com" }))
      .rejects.toThrow(/últim[oa] administrador/);
    expect(excluirContaFalso).not.toHaveBeenCalled();
  });

  it("com outra administradora no ar, a presidenta pode sair", async () => {
    outrasAdministradoras = 1;
    const { caller } = contexto({ role: "president" });
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "certa", confirmacao: "dona@exemplo.com" }))
      .resolves.toMatchObject({ sucesso: true });
  });

  it("membra comum sozinha no papel não é barrada (a trava é só da governança)", async () => {
    outrasAdministradoras = 0;
    const { caller } = contexto({ role: "silver" });
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "nao_uso", senha: "certa", confirmacao: "dona@exemplo.com" }))
      .resolves.toMatchObject({ sucesso: true });
  });
});

describe("o caminho feliz: grava o pedido, nada sai na hora", () => {
  it("passa a conta, o motivo e o comentário ao pedido, limpa o cookie e devolve o fim do prazo", async () => {
    const { caller, cookiesLimpos } = contexto();
    const resposta = await caller.conta.pedirExclusaoDaConta({
      motivo: "privacidade", comentario: "  quero pensar  ", senha: "certa", confirmacao: "DONA@exemplo.com",
    });
    expect(excluirContaFalso).toHaveBeenCalledTimes(1);
    const [, conta, saida, prova] = excluirContaFalso.mock.calls[0];
    expect(conta).toEqual({ id: 7, openId: "open-7" });
    expect(saida).toEqual({ motivo: "privacidade", comentario: "  quero pensar  " });
    expect(prova).toMatchObject({ ipAddress: "203.0.113.9" });
    expect(resposta).toEqual({ sucesso: true, excluiEm: EXCLUI_EM });
    expect(cookiesLimpos).toEqual([COOKIE_NAME]);
  });

  it("motivo fora da lista fechada é recusado antes de tudo", async () => {
    const { caller } = contexto();
    await expect(caller.conta.pedirExclusaoDaConta({
      motivo: "qualquer" as never, senha: "certa", confirmacao: "dona@exemplo.com",
    })).rejects.toThrow();
    expect(excluirContaFalso).not.toHaveBeenCalled();
    expect(compararSenha).not.toHaveBeenCalled();
  });

  it("o pedido repetido (duas abas) vira CONFLICT, e o cookie fica", async () => {
    excluirContaFalso.mockRejectedValue(new RecusaDoPedido("CONFLICT", "A exclusão desta conta já foi pedida."));
    const { caller, cookiesLimpos } = contexto();
    await expect(caller.conta.pedirExclusaoDaConta({ motivo: "outro", senha: "certa", confirmacao: "dona@exemplo.com" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(cookiesLimpos).toEqual([]);
  });
});

describe("requisitosDaExclusao (o que a tela pergunta antes de oferecer o botão)", () => {
  it("diz o que digitar, se há senha e se ela é a última administradora", async () => {
    outrasAdministradoras = 0;
    const { caller } = contexto({ role: "gold" });
    await expect(caller.conta.requisitosDaExclusao()).resolves.toEqual({
      confirmacaoEsperada: "dona@exemplo.com",
      temSenha: true,
      ultimaAdministradora: true,
    });
  });

  it("membra comum nunca é última administradora, mesmo sem nenhuma no ar", async () => {
    outrasAdministradoras = 0;
    const { caller } = contexto({ role: "bronze", email: null, passwordHash: null });
    await expect(caller.conta.requisitosDaExclusao()).resolves.toEqual({
      confirmacaoEsperada: "EXCLUIR",
      temSenha: false,
      ultimaAdministradora: false,
    });
  });
});

// ══ conta de governança DESATIVADA não conta como governança viva ════════════
// Achado da revisão adversarial de 12/09, confirmado por dois verificadores: a
// contagem filtrava só por papel. Com uma única administradora ATIVA e outra
// desativada, a trava liberava — e a plataforma ficava sem ninguém que
// conseguisse entrar para moderar, porque conta inativa é recusada no login e
// reativá-la exige um procedimento de admin.
describe("a trava da última administradora olha quem está ATIVA", () => {
  it("as duas consultas de governança filtram isActive", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync(new URL("./routers/conta.ts", import.meta.url), "utf8");
    const contagens = fonte.split("inArray(users.role");
    expect(contagens.length - 1, "esperava duas contagens de governança").toBe(2);
    for (const trecho of contagens.slice(1)) {
      const janela = trecho.slice(0, 400);
      expect(janela).toContain("eq(users.isActive, true)");
    }
  });
});
