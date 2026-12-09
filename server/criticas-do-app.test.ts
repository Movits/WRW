import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.JWT_SECRET ??= "jwt-secret-somente-para-testes";

/**
 * O "Mandar crítica" (server/criticas-do-app.ts e routers/criticas.ts), sem
 * banco: o aparelho sai do User-Agent do pedido, a tela perde a consulta e o
 * que parece token, o texto vazio é recusado, o teto por conta devolve a vaga
 * quando o banco falha, toda conta logada manda e só a staff (admin e
 * presidente) lê.
 */

const inseridas = vi.hoisted(() => [] as unknown[]);
const linhasDaLista = vi.hoisted(() => ({ atual: [] as unknown[] }));
const falharNoInsert = vi.hoisted(() => ({ atual: null as Error | null }));

const bancoFalso = vi.hoisted(() => {
  const consulta = {
    from: () => consulta,
    leftJoin: () => consulta,
    where: () => consulta,
    orderBy: () => consulta,
    limit: async () => linhasDaLista.atual,
  };
  return {
    insert: () => ({
      values: async (valores: unknown) => {
        if (falharNoInsert.atual) throw falharNoInsert.atual;
        inseridas.push(valores);
      },
    }),
    select: () => consulta,
  };
});

vi.mock("./db", async original => ({
  ...(await original<typeof import("./db")>()),
  exigirDb: async () => bancoFalso,
}));

const { aparelhoDoNavegador, telaDaCritica, CRITICAS_POR_JANELA, CRITICAS_POR_PAGINA, TRECHO_ESCONDIDO } = await import("@shared/criticas-do-app");
const { mandarCritica, tetoDeCriticas } = await import("./criticas-do-app");
const { criticasRouter } = await import("./routers/criticas");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; moto g82 5G) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

function ctx(role: string, userAgent?: string, id = 7) {
  return {
    user: { id, openId: `u-${id}`, email: "t@local", role, onboardingCompleted: true },
    req: { headers: userAgent ? { "user-agent": userAgent } : {}, socket: {} },
    res: { cookie: () => {} },
  } as never;
}

beforeEach(() => {
  inseridas.length = 0;
  linhasDaLista.atual = [];
  falharNoInsert.atual = null;
  tetoDeCriticas.esquecer();
});

describe("o aparelho, pelo User-Agent", () => {
  it("iPhone, Android e computador", () => {
    expect(aparelhoDoNavegador(IPHONE)).toBe("iphone");
    expect(aparelhoDoNavegador(ANDROID)).toBe("android");
    expect(aparelhoDoNavegador(WINDOWS)).toBe("computador");
  });

  it("sem User-Agent, ou um que não diz o aparelho, conta como computador", () => {
    expect(aparelhoDoNavegador(null)).toBe("computador");
    expect(aparelhoDoNavegador("")).toBe("computador");
    expect(aparelhoDoNavegador("curl/8.5.0")).toBe("computador");
  });
});

describe("a tela de onde a crítica saiu", () => {
  it("fica só o caminho: sem consulta e sem âncora", () => {
    expect(telaDaCritica("/gravar")).toBe("/gravar");
    expect(telaDaCritica("/reunioes?pasta=3#topo")).toBe("/reunioes");
    expect(telaDaCritica("/meu-network-inteligente")).toBe("/meu-network-inteligente");
  });

  it("o trecho que parece token vira reticências; o id de reunião (UUID) fica", () => {
    expect(telaDaCritica("/r/Tk3xQa_9ZpL2wErT7yUiOp4AsDfGh1Jk")).toBe(`/r/${TRECHO_ESCONDIDO}`);
    expect(telaDaCritica("/convite/3f9a0c1d2e4b5a6978c0d1e2f3a4b5c6")).toBe(`/convite/${TRECHO_ESCONDIDO}`);
    expect(telaDaCritica("/reunioes/8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b")).toBe("/reunioes/8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b");
  });

  it("o que não é caminho do site é recusado", () => {
    expect(telaDaCritica("https://outro.site/gravar")).toBeNull();
    expect(telaDaCritica("//outro.site")).toBeNull();
    expect(telaDaCritica("gravar")).toBeNull();
    expect(telaDaCritica("")).toBeNull();
    expect(telaDaCritica("/com espaço")).toBeNull();
  });

  it("o caminho longo é cortado em 200 caracteres", () => {
    expect(telaDaCritica(`/${"a".repeat(500)}`)).toHaveLength(200);
  });
});

describe("mandar: toda conta logada", () => {
  it("grava o texto sem os espaços das pontas, a tela limpa, o aparelho do pedido e a hora", async () => {
    const caller = criticasRouter.createCaller(ctx("bronze", ANDROID));
    const resposta = await caller.mandar({ texto: "  O botão de gravar some no celular.  ", tela: "/gravar?emPartes=1" });
    expect(resposta.aparelho).toBe("android");
    expect(inseridas).toHaveLength(1);
    expect(inseridas[0]).toEqual({
      userId: 7,
      texto: "O botão de gravar some no celular.",
      tela: "/gravar",
      aparelho: "android",
      criadaEm: resposta.recebidaEm,
    });
  });

  it("o aparelho vem do User-Agent do pedido, não do que a tela diria", async () => {
    await criticasRouter.createCaller(ctx("silver", IPHONE)).mandar({ texto: "Texto da crítica", tela: "/agenda" });
    expect((inseridas[0] as { aparelho: string }).aparelho).toBe("iphone");
  });

  it("texto vazio, curto demais ou tela que não é do site: BAD_REQUEST, sem gravar", async () => {
    const caller = criticasRouter.createCaller(ctx("gold", WINDOWS));
    await expect(caller.mandar({ texto: "   ", tela: "/gravar" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.mandar({ texto: "ok", tela: "/gravar" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.mandar({ texto: "x".repeat(2001), tela: "/gravar" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.mandar({ texto: "Crítica válida", tela: "https://outro.site" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(inseridas).toHaveLength(0);
  });

  it(`passa de ${CRITICAS_POR_JANELA} na janela: TOO_MANY_REQUESTS; a conta vizinha segue`, async () => {
    const caller = criticasRouter.createCaller(ctx("silver", WINDOWS, 7));
    for (let i = 0; i < CRITICAS_POR_JANELA; i++) await caller.mandar({ texto: `Crítica ${i}`, tela: "/dashboard" });
    await expect(caller.mandar({ texto: "Mais uma", tela: "/dashboard" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await criticasRouter.createCaller(ctx("silver", WINDOWS, 8)).mandar({ texto: "Da vizinha", tela: "/dashboard" });
    expect(inseridas).toHaveLength(CRITICAS_POR_JANELA + 1);
  });

  it("o banco falha: o erro sobe e a vaga do teto volta", async () => {
    falharNoInsert.atual = new Error("banco caiu");
    await expect(mandarCritica({ userId: 9, texto: "Crítica", tela: "/gravar", userAgent: null })).rejects.toThrow("banco caiu");
    falharNoInsert.atual = null;
    for (let i = 0; i < CRITICAS_POR_JANELA; i++) {
      await mandarCritica({ userId: 9, texto: `Crítica ${i}`, tela: "/gravar", userAgent: null });
    }
    expect(inseridas).toHaveLength(CRITICAS_POR_JANELA);
  });
});

describe("listar: só a staff (plataformaProcedure)", () => {
  it("Ouro, Prata e Bronze levam FORBIDDEN, antes de ler", async () => {
    linhasDaLista.atual = [{ id: 1 }];
    for (const role of ["gold", "silver", "bronze"]) {
      await expect(criticasRouter.createCaller(ctx(role)).listar()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("admin e presidente leem: o nome do perfil vence o da conta; a página seguinte só existe com mais linhas", async () => {
    const linha = (id: number) => ({
      id, texto: `Crítica ${id}`, tela: "/gravar", aparelho: "iphone", criadaEm: 1_765_000_000_000 - id,
      userId: 3, nomeDaConta: "Conta", email: "a@b.c", nomeDoPerfil: id === 1 ? "Ana" : "  ",
    });
    linhasDaLista.atual = [linha(1), linha(2)];
    for (const role of ["admin", "president"]) {
      const { criticas, proxima } = await criticasRouter.createCaller(ctx(role)).listar();
      expect(proxima).toBeNull();
      expect(criticas.map(c => c.quem.nome)).toEqual(["Ana", "Conta"]);
      expect(criticas[0]).toMatchObject({ id: 1, texto: "Crítica 1", tela: "/gravar", aparelho: "iphone", quem: { id: 3, email: "a@b.c" } });
    }

    linhasDaLista.atual = Array.from({ length: CRITICAS_POR_PAGINA + 1 }, (_, i) => linha(i + 1));
    const pagina = await criticasRouter.createCaller(ctx("admin")).listar();
    expect(pagina.criticas).toHaveLength(CRITICAS_POR_PAGINA);
    expect(pagina.proxima).toEqual({ id: CRITICAS_POR_PAGINA, criadaEm: 1_765_000_000_000 - CRITICAS_POR_PAGINA });
  });
});
