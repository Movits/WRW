import { getTableName, type Table } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.ENTIDADES_HMAC_KEY = "chave-hmac-das-entidades-so-para-testes-0123456789";
  process.env.VAULT_ENCRYPTION_KEY = "chave-do-cofre-so-para-testes-0123456789abcdef";
});

/**
 * Os três ajustes jurídicos da base das associações (pedidos da Cris de 26/11,
 * decisões do Roberto de 28/11), sem banco:
 *
 * a) o aviso aos associados 15 dias antes da carga: a regra pura
 *    (`conferirAvisoDaCarga`) e as duas travas do servidor (`iniciarImportacao`
 *    e o bloco do aplicar), com o ensaio livre;
 * b) o MEI: a detecção pela coluna e pelos 11 dígitos no fim da razão social,
 *    o nome "MEI · atividade", a razão social só cifrada e nunca no nome do
 *    contato nem nos itens, e a planilha antiga só com `nome`;
 * c) o "sim" da empresa no aceite do pedido: quem disse sim e por qual meio,
 *    obrigatórios, gravados no pedido e na auditoria, e fora das leituras de
 *    quem pediu.
 *
 * O banco é um dublê que responde por tabela e guarda o que foi gravado; as
 * linhas devolvidas seguem os tipos do schema (`$inferSelect`).
 */

type Linha = Record<string, unknown>;
type Gravado = { tabela: string; valores: Linha | Linha[] };

const banco = vi.hoisted(() => ({
  /** O que cada SELECT devolve, por tabela (a função recebe as colunas pedidas e o que já foi gravado). */
  respostas: {} as Record<string, (colunas: Record<string, unknown> | undefined, gravados: Array<{ tabela: string; valores: unknown }>) => unknown[]>,
  selects: [] as Array<{ tabela: string; colunas: Record<string, unknown> | undefined }>,
  inserts: [] as Array<{ tabela: string; valores: unknown }>,
  updates: [] as Array<{ tabela: string; valores: unknown }>,
  transacoes: 0,
}));

function nomeDa(tabela: unknown) {
  return getTableName(tabela as Table);
}

function consulta(colunas?: Record<string, unknown>) {
  let tabela = "";
  const cadeia: Record<string, unknown> = {
    from(t: unknown) { tabela = nomeDa(t); banco.selects.push({ tabela, colunas }); return cadeia; },
    innerJoin() { return cadeia; }, leftJoin() { return cadeia; }, where() { return cadeia; },
    orderBy() { return cadeia; }, groupBy() { return cadeia; }, limit() { return cadeia; }, offset() { return cadeia; },
    for() { return cadeia; },
    then(ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) {
      const resposta = banco.respostas[tabela];
      return Promise.resolve(resposta ? resposta(colunas, banco.inserts) : []).then(ok, falha);
    },
  };
  return cadeia;
}

const dubleDoBanco = {
  select: (colunas?: Record<string, unknown>) => consulta(colunas),
  insert: (t: unknown) => ({
    values: (valores: unknown) => {
      banco.inserts.push({ tabela: nomeDa(t), valores });
      return Promise.resolve([{ insertId: 9, affectedRows: Array.isArray(valores) ? valores.length : 1 }]);
    },
  }),
  update: (t: unknown) => ({
    set: (valores: unknown) => ({
      where: () => { banco.updates.push({ tabela: nomeDa(t), valores }); return Promise.resolve([{ affectedRows: 1 }]); },
    }),
  }),
  delete: () => ({ where: () => Promise.resolve([{ affectedRows: 0 }]) }),
  transaction: async (fn: (tx: unknown) => unknown) => { banco.transacoes += 1; return fn(dubleDoBanco); },
};

vi.mock("./db", () => ({ exigirDb: async () => dubleDoBanco }));
// O índice de cruzamento tem a própria suíte; aqui ele só não pode faltar.
vi.mock("./indice-de-cruzamento", () => ({ indexarContatos: async () => {} }));

const { entidadeMembros, entidades, importacoesDeEntidade, pedidosPelaEntidade, privateContacts } = await import("../drizzle/schema");
const { iniciarImportacao, listarMembros, processarBloco } = await import("./entidades");
const { anotarConexoesComEntidade, contatoPeloPedido, decidirPedido } = await import("./pedidos-pela-entidade");
const { cifrar, decifrar } = await import("./entidades-cofre");
const { descricaoDoCnae } = await import("./cnae");
const {
  cargaLiberadaEm, conferirAvisoDaCarga, diaDeHoje, lerDiaDoAviso, lerSimOuNao, mapearCabecalho, terminaComCpf, validarLinha,
} = await import("../shared/entidades");
type ConexaoParaQuemPergunta = import("./network-registro").ConexaoParaQuemPergunta;

const DIA = 86_400_000;
/** 28/11/2026 ao meio-dia de Brasília (15h UTC). */
const AGORA = Date.UTC(2026, 10, 28, 15);
const CNPJ = "11.222.333/0001-81";
const CPF = "52998224725";

const ENTIDADE: typeof entidades.$inferSelect = {
  id: 1, ownerId: "conta-da-entidade", nome: "Associação Teste", tipo: "associacao", pais: "BR",
  convenioEstado: "ativo", convenioInicio: null, convenioFim: null, convenioReferencia: null,
  mostrarNomeNoMatch: true, disponivelPorPadrao: true, conviteHash: null, conviteCifrado: null, conviteGeradoEm: null,
  createdAt: 1, updatedAt: 1,
};

beforeEach(() => {
  banco.respostas = {}; banco.selects = []; banco.inserts = []; banco.updates = []; banco.transacoes = 0;
});
afterEach(() => vi.clearAllMocks());

// ─── a) O aviso aos associados ───────────────────────────────────────────────

describe("o aviso aos associados 15 dias antes da carga (regra pura)", () => {
  it("o dia de hoje é o de Brasília: às 22h de 27/11 em Brasília ainda é 27/11", () => {
    expect(diaDeHoje(Date.UTC(2026, 10, 28, 1))).toBe(Date.UTC(2026, 10, 27));
    expect(diaDeHoje(AGORA)).toBe(Date.UTC(2026, 10, 28));
  });

  it("lê só aaaa-mm-dd de uma data real", () => {
    expect(lerDiaDoAviso("2026-11-13")).toBe(Date.UTC(2026, 10, 13));
    expect(lerDiaDoAviso("2026-02-30")).toBeNull();
    expect(lerDiaDoAviso("13/11/2026")).toBeNull();
    expect(lerDiaDoAviso("")).toBeNull();
    expect(lerDiaDoAviso(undefined)).toBeNull();
  });

  it("sem data, com data no futuro, sem a prova ou antes dos 15 dias: recusa; no dia 15, libera", () => {
    expect(conferirAvisoDaCarga({ provaDoAvisoGuardada: true }, AGORA)).toMatchObject({ ok: false, codigo: "AVISO_AUSENTE" });
    expect(conferirAvisoDaCarga({ avisoAosAssociadosEm: "2026-11-29", provaDoAvisoGuardada: true }, AGORA)).toMatchObject({ ok: false, codigo: "AVISO_NO_FUTURO" });
    expect(conferirAvisoDaCarga({ avisoAosAssociadosEm: "2026-11-01" }, AGORA)).toMatchObject({ ok: false, codigo: "PROVA_DO_AVISO_AUSENTE" });
    expect(conferirAvisoDaCarga({ avisoAosAssociadosEm: "2026-11-14", provaDoAvisoGuardada: true }, AGORA))
      .toEqual({ ok: false, codigo: "AVISO_RECENTE", liberadaEm: Date.UTC(2026, 10, 29) });
    expect(conferirAvisoDaCarga({ avisoAosAssociadosEm: "2026-11-13", provaDoAvisoGuardada: true }, AGORA))
      .toEqual({ ok: true, diaDoAviso: Date.UTC(2026, 10, 13), liberadaEm: Date.UTC(2026, 10, 28) });
    // O aviso de hoje mesmo vale como data, mas só libera daqui a 15 dias.
    expect(conferirAvisoDaCarga({ avisoAosAssociadosEm: "2026-11-28", provaDoAvisoGuardada: true }, AGORA)).toMatchObject({ codigo: "AVISO_RECENTE" });
    expect(cargaLiberadaEm(Date.UTC(2026, 10, 13))).toBe(Date.UTC(2026, 10, 13) + 15 * DIA);
  });
});

describe("o aviso no servidor: iniciarImportacao e o bloco do aplicar", () => {
  const entrada = { modo: "aplicar" as const, arquivoSha256: "a".repeat(64), totalLinhas: 2 };

  it("o aplicar sem data, sem a caixa, com data futura ou antes dos 15 dias é recusado antes de tocar no banco", async () => {
    const casos: Array<[Partial<Parameters<typeof iniciarImportacao>[2]>, string]> = [
      [{}, "AVISO_AUSENTE"],
      [{ avisoAosAssociadosEm: "2026-11-01" }, "PROVA_DO_AVISO_AUSENTE"],
      [{ avisoAosAssociadosEm: "2026-11-01", provaDoAvisoGuardada: false }, "PROVA_DO_AVISO_AUSENTE"],
      [{ avisoAosAssociadosEm: "2026-12-01", provaDoAvisoGuardada: true }, "AVISO_NO_FUTURO"],
      [{ avisoAosAssociadosEm: "2026-11-14", provaDoAvisoGuardada: true }, "AVISO_RECENTE"],
    ];
    for (const [aviso, codigo] of casos) {
      await expect(iniciarImportacao(ENTIDADE, 5, { ...entrada, ...aviso }, AGORA))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: codigo });
    }
    expect(banco.transacoes).toBe(0);
    expect(banco.inserts).toEqual([]);
  });

  it("no dia 15 o aplicar começa, e a data do aviso e a prova ficam na importação e na auditoria", async () => {
    await iniciarImportacao(ENTIDADE, 5, { ...entrada, avisoAosAssociadosEm: "2026-11-13", provaDoAvisoGuardada: true }, AGORA);
    const importacao = banco.inserts.find(i => i.tabela === "importacoes_de_entidade")!.valores as typeof importacoesDeEntidade.$inferInsert;
    expect(importacao).toMatchObject({ modo: "aplicar", avisoAosAssociadosEm: Date.UTC(2026, 10, 13), provaDoAvisoGuardada: true });
    const auditoria = banco.inserts.find(i => i.tabela === "audit_logs")!.valores as { details: Record<string, unknown> };
    expect(auditoria.details).toMatchObject({ avisoAosAssociadosEm: "2026-11-13", provaDoAvisoGuardada: true });
  });

  it("o ensaio continua livre, sem aviso nenhum", async () => {
    await iniciarImportacao(ENTIDADE, 5, { ...entrada, modo: "ensaio" }, AGORA);
    expect(banco.inserts.find(i => i.tabela === "importacoes_de_entidade")!.valores)
      .toMatchObject({ modo: "ensaio", avisoAosAssociadosEm: null, provaDoAvisoGuardada: false });
  });

  it("segunda trava: o bloco do aplicar recusa a importação gravada sem o aviso em dia", async () => {
    banco.respostas.importacoes_de_entidade = () => [importacaoGravada({ avisoAosAssociadosEm: null, provaDoAvisoGuardada: false })];
    await expect(processarBloco(ENTIDADE, { importacaoId: 1, inicio: 0, linhas: [{ documento: CNPJ, nome: "Empresa Um" }] }, AGORA))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "AVISO_AUSENTE" });
    banco.respostas.importacoes_de_entidade = () => [importacaoGravada({ avisoAosAssociadosEm: Date.UTC(2026, 10, 20), provaDoAvisoGuardada: true })];
    await expect(processarBloco(ENTIDADE, { importacaoId: 1, inicio: 0, linhas: [{ documento: CNPJ, nome: "Empresa Um" }] }, AGORA))
      .rejects.toMatchObject({ message: "AVISO_RECENTE" });
    expect(banco.inserts).toEqual([]);
  });
});

function importacaoGravada(extra: Partial<typeof importacoesDeEntidade.$inferSelect> = {}): typeof importacoesDeEntidade.$inferSelect {
  return {
    id: 1, ownerId: ENTIDADE.ownerId, entidadeId: ENTIDADE.id, arquivoSha256: "a".repeat(64), modo: "aplicar", estado: "em_andamento",
    totalLinhas: 10, linhasProcessadas: 0, criados: 0, atualizados: 0, recusados: 0, comAviso: 0, porCodigo: {},
    iniciadaEm: AGORA - 1000, concluidaEm: null, avisoAosAssociadosEm: Date.UTC(2026, 10, 1), provaDoAvisoGuardada: true,
    ...extra,
  };
}

// ─── b) MEI ──────────────────────────────────────────────────────────────────

describe("MEI na planilha (regra pura)", () => {
  it("a coluna mei aceita sim e não nas formas combinadas, e o resto é null", () => {
    for (const sim of ["sim", "S", "x", "TRUE", "1", " Sim "]) expect(lerSimOuNao(sim), sim).toBe(true);
    for (const nao of ["não", "nao", "N", "false", "0", "NÃO"]) expect(lerSimOuNao(nao), nao).toBe(false);
    expect(lerSimOuNao("talvez")).toBeNull();
  });

  it("11 dígitos no fim da razão social, com ou sem pontuação, são CPF; 14 dígitos (CNPJ) não", () => {
    expect(terminaComCpf(`MARIA DA SILVA ${CPF}`)).toBe(true);
    expect(terminaComCpf("MARIA DA SILVA 529.982.247-25")).toBe(true);
    expect(terminaComCpf(`MARIA DA SILVA${CPF}`)).toBe(true);
    expect(terminaComCpf("PADARIA 11222333000181")).toBe(false);
    expect(terminaComCpf("PADARIA BOA LTDA")).toBe(false);
  });

  it("o cabeçalho separa razão social, nome fantasia e MEI; uma das três colunas de nome basta", () => {
    expect(mapearCabecalho(["CNPJ", "Razão Social", "Nome Fantasia", "MEI"]))
      .toEqual({ ok: true, colunas: { documento: 0, razao_social: 1, nome_fantasia: 2, mei: 3 }, ignoradas: [] });
    expect(mapearCabecalho(["CNPJ", "Fantasia"])).toMatchObject({ ok: true, colunas: { nome_fantasia: 1 } });
    expect(mapearCabecalho(["CNPJ", "UF"])).toEqual({ ok: false, codigo: "FALTA_COLUNA", coluna: "nome" });
  });

  it("MEI pelos 11 dígitos: a linha NÃO é recusada, e o nome é 'MEI · atividade da CNAE'", () => {
    const r = validarLinha({ documento: CNPJ, razao_social: `MARIA DA SILVA ${CPF}`, cnae_principal: "1091-1/02" }, 2, "BR", AGORA, { descricaoDoCnae });
    if (!r.ok) throw new Error(r.recusa);
    expect(r.valida).toMatchObject({ mei: true, razaoSocial: `MARIA DA SILVA ${CPF}`, nome: `MEI · ${descricaoDoCnae("1091102")}` });
    expect(r.valida.nome).not.toMatch(/MARIA|52998224725/);
    expect(r.avisos).toContain("MEI_SEM_NOME_FANTASIA");
  });

  it("MEI pela coluna: com nome fantasia, ele é o nome; sem CNAE nem fantasia, o nome é 'MEI'", () => {
    const comFantasia = validarLinha({ documento: CNPJ, razao_social: "JOANA LIMA", nome_fantasia: "Doces da Jo", mei: "sim" }, 2, "BR", AGORA);
    expect(comFantasia).toMatchObject({ ok: true, valida: { mei: true, nome: "Doces da Jo", razaoSocial: "JOANA LIMA" } });
    const soMei = validarLinha({ documento: CNPJ, razao_social: "JOANA LIMA", mei: "x" }, 2, "BR", AGORA);
    expect(soMei).toMatchObject({ ok: true, valida: { mei: true, nome: "MEI" } });
    // "não" na coluna não desfaz o CPF no fim da razão social.
    const naoMasComCpf = validarLinha({ documento: CNPJ, razao_social: `JOANA LIMA ${CPF}`, mei: "não" }, 2, "BR", AGORA);
    expect(naoMasComCpf).toMatchObject({ ok: true, valida: { mei: true, nome: "MEI" } });
    const valorEstranho = validarLinha({ documento: CNPJ, razao_social: "Padaria Boa Ltda", mei: "talvez" }, 2, "BR", AGORA);
    expect(valorEstranho).toMatchObject({ ok: true, valida: { mei: false, nome: "Padaria Boa Ltda" }, avisos: expect.arrayContaining(["MEI_INVALIDO"]) });
  });

  it("fora do MEI: o nome fantasia se houver, senão a razão social; nada fica para cifrar", () => {
    expect(validarLinha({ documento: CNPJ, razao_social: "Padaria Boa Ltda", nome_fantasia: "Pão Bom" }, 2, "BR", AGORA))
      .toMatchObject({ ok: true, valida: { mei: false, nome: "Pão Bom", razaoSocial: null } });
    expect(validarLinha({ documento: CNPJ, razao_social: "Padaria Boa Ltda" }, 2, "BR", AGORA))
      .toMatchObject({ ok: true, valida: { mei: false, nome: "Padaria Boa Ltda", razaoSocial: null } });
  });

  it("planilha antiga só com 'nome' segue igual; o 'nome' com CPF no fim vira MEI e some", () => {
    const antiga = validarLinha({ documento: CNPJ, nome: "Padaria Pão Bom", o_que_tem: "Pães" }, 2, "BR", AGORA);
    expect(antiga).toMatchObject({ ok: true, valida: { mei: false, nome: "Padaria Pão Bom", razaoSocial: null, tenho: ["Pães"] } });
    const antigaMei = validarLinha({ documento: CNPJ, nome: `MARIA DA SILVA ${CPF}` }, 2, "BR", AGORA);
    expect(antigaMei).toMatchObject({ ok: true, valida: { mei: true, nome: "MEI", razaoSocial: `MARIA DA SILVA ${CPF}` } });
    expect(validarLinha({ documento: CNPJ }, 2, "BR", AGORA)).toEqual({ ok: false, recusa: "NOME_AUSENTE" });
  });

  it("o item que repete a razão social do MEI (sem o CPF) sai, e o item com o CPF também", () => {
    const r = validarLinha({
      documento: CNPJ, razao_social: `MARIA DA SILVA ${CPF}`, nome_fantasia: "Doces da Maria",
      o_que_tem: "Bolos caseiros; Maria da Silva confeitaria; CPF 529.982.247-25 para nota; Doces da Maria delivery",
    }, 2, "BR", AGORA);
    if (!r.ok) throw new Error(r.recusa);
    expect(r.valida.tenho).toEqual(["Bolos caseiros"]);
    expect(r.avisos).toContain("ITEM_COM_NOME");
  });
});

describe("MEI no servidor: o aplicar grava a razão social só cifrada e nunca no contato", () => {
  it("full_name leva o fantasia ou 'MEI · atividade'; a razão social vai cifrada a entidade_membros; os itens não levam o CPF", async () => {
    banco.respostas.importacoes_de_entidade = () => [importacaoGravada()];
    banco.respostas.entidade_membros = colunas => (colunas && "naBase" in colunas ? [{ naBase: 0 }] : []);
    banco.respostas.private_contacts = (_colunas, gravados) => {
      const contatos = gravados.filter(g => g.tabela === "private_contacts").flatMap(g => g.valores as Array<typeof privateContacts.$inferInsert>);
      return contatos.map((c, i) => ({ id: 100 + i, codigo: c.codigoAnonimo }));
    };
    const r = await processarBloco(ENTIDADE, {
      importacaoId: 1, inicio: 0, linhas: [
        { documento: CNPJ, razao_social: `MARIA DA SILVA ${CPF}`, cnae_principal: "1091-1/02", o_que_tem: `Bolos; Maria da Silva bolos; CPF ${CPF}` },
        { documento: "12.ABC.345/01DE-35", razao_social: "JOANA LIMA", nome_fantasia: "Doces da Jo", mei: "sim" },
      ],
    }, AGORA);
    expect(r).toMatchObject({ criados: 2, recusados: 0 });
    const contatos = banco.inserts.filter(i => i.tabela === "private_contacts").flatMap(i => i.valores as Array<typeof privateContacts.$inferInsert>);
    expect(contatos.map(c => c.fullName)).toEqual([`MEI · ${descricaoDoCnae("1091102")}`, "Doces da Jo"]);
    const membros = banco.inserts.filter(i => i.tabela === "entidade_membros").flatMap(i => i.valores as Array<typeof entidadeMembros.$inferInsert>);
    expect(membros.map(m => m.ehMei)).toEqual([true, true]);
    expect(membros[0].razaoSocialCifrada).not.toContain(CPF);
    expect(decifrar(membros[0].razaoSocialCifrada!)).toBe(`MARIA DA SILVA ${CPF}`);
    expect(decifrar(membros[1].razaoSocialCifrada!)).toBe("JOANA LIMA");
    // Em claro, em lugar nenhum do que foi gravado: nem o CPF nem o nome da pessoa.
    const emClaro = JSON.stringify(banco.inserts.filter(i => i.tabela !== "entidade_membros")) + JSON.stringify(banco.updates);
    expect(emClaro).not.toMatch(/52998224725|MARIA DA SILVA|Maria da Silva|JOANA LIMA/);
    const itens = banco.inserts.filter(i => i.tabela === "contact_assets").flatMap(i => i.valores as Array<{ tagLabel: string }>);
    expect(itens.map(i => i.tagLabel)).toContain("Bolos");
  });
});

describe("MEI no painel: a razão social decifrada só para a própria entidade", () => {
  it("a lista da entidade traz a razão social do MEI decifrada (e só do MEI), e a auditoria conta", async () => {
    banco.respostas.entidade_membros = colunas => (colunas && "total" in colunas ? [{ total: 2 }] : [
      {
        id: 1, codigo: "NW-AB12CD", nome: "MEI · Padaria", tipoDocumento: "cnpj", documentoCifrado: cifrar("11222333000181"),
        estado: "importado", uf: "SP", cnaePrincipal: "1091102", disponivel: true, temContato: 0, ativacaoExpiraEm: null,
        ehMei: true, razaoSocialCifrada: cifrar(`MARIA DA SILVA ${CPF}`),
      },
      {
        id: 2, codigo: "NW-00FF11", nome: "Padaria Boa Ltda", tipoDocumento: "cnpj", documentoCifrado: cifrar("11222333000181"),
        estado: "importado", uf: null, cnaePrincipal: null, disponivel: true, temContato: 0, ativacaoExpiraEm: null,
        ehMei: false, razaoSocialCifrada: null,
      },
    ]);
    const r = await listarMembros(ENTIDADE, 5, {});
    expect(r.membros.map(m => [m.nome, m.razaoSocialMei])).toEqual([["MEI · Padaria", `MARIA DA SILVA ${CPF}`], ["Padaria Boa Ltda", null]]);
    // O nome do contato segue sem a razão social.
    expect(r.membros[0].nome).not.toMatch(/MARIA/);
    const lida = banco.selects.find(s => s.tabela === "entidade_membros" && s.colunas && "razaoSocialCifrada" in s.colunas)!;
    expect(lida.colunas!.razaoSocialCifrada).toBe(entidadeMembros.razaoSocialCifrada);
    const auditoria = banco.inserts.find(i => i.tabela === "audit_logs")!.valores as { action: string; details: Record<string, unknown> };
    expect(auditoria).toMatchObject({ action: "ENTIDADE_MEMBROS_LISTADOS", details: { quantos: 2, razoesSociaisMei: 1 } });
    expect(JSON.stringify(auditoria)).not.toMatch(/MARIA|52998224725/);
  });
});

// ─── c) O "sim" da empresa ───────────────────────────────────────────────────

describe("o sim da empresa no aceite do pedido", () => {
  const PEDIDO = "8b9d4c1e-2f3a-4b5c-9d6e-7f8a9b0c1d2e";

  function pedidoNoBanco(): Partial<typeof pedidosPelaEntidade.$inferSelect> {
    return { estado: "encaminhado", expiraEm: AGORA + 10 * DIA, membroId: 3 };
  }

  it("aceitar sem quem disse sim ou sem o meio é recusado, antes do banco", async () => {
    const base = { pedidoId: PEDIDO, acao: "aceitar" as const, canal: "email" as const };
    await expect(decidirPedido(ENTIDADE, 5, base, AGORA)).rejects.toMatchObject({ code: "BAD_REQUEST", message: "AUTORIZACAO_AUSENTE" });
    await expect(decidirPedido(ENTIDADE, 5, { ...base, autorizadoPor: "Joana Souza" }, AGORA)).rejects.toMatchObject({ message: "AUTORIZACAO_AUSENTE" });
    await expect(decidirPedido(ENTIDADE, 5, { ...base, autorizadoPorMeio: "whatsapp" }, AGORA)).rejects.toMatchObject({ message: "AUTORIZACAO_AUSENTE" });
    await expect(decidirPedido(ENTIDADE, 5, { ...base, autorizadoPor: " x ", autorizadoPorMeio: "whatsapp" }, AGORA)).rejects.toMatchObject({ message: "AUTORIZACAO_AUSENTE" });
    expect(banco.transacoes).toBe(0);
  });

  it("aceitar com os dois grava quem e o meio no pedido e na auditoria; telefone no nome é escondido", async () => {
    banco.respostas.pedidos_pela_entidade = () => [pedidoNoBanco()];
    banco.respostas.entidade_membros = () => [{ cifrado: cifrar(JSON.stringify({ telefone: null, email: "empresa@exemplo.com" })) }];
    const r = await decidirPedido(ENTIDADE, 5, {
      pedidoId: PEDIDO, acao: "aceitar", canal: "email", autorizadoPor: "  Joana   Souza (11) 98888-7777 ", autorizadoPorMeio: "ficha_de_filiacao",
    }, AGORA);
    expect(r).toEqual({ estado: "aceito" });
    const gravado = banco.updates.find(u => u.tabela === "pedidos_pela_entidade")!.valores as Partial<typeof pedidosPelaEntidade.$inferInsert>;
    expect(gravado).toMatchObject({ estado: "aceito", canal: "email", autorizadoPorMeio: "ficha_de_filiacao", decididoEm: AGORA });
    expect(gravado.autorizadoPor).toMatch(/^Joana Souza/);
    expect(gravado.autorizadoPor).not.toMatch(/98888/);
    const auditoria = banco.inserts.find(i => i.tabela === "audit_logs")!.valores as { action: string; details: Record<string, unknown> };
    expect(auditoria.action).toBe("ENTIDADE_PEDIDO_ACEITAR");
    expect(auditoria.details).toMatchObject({ canal: "email", autorizadoPor: gravado.autorizadoPor, autorizadoPorMeio: "ficha_de_filiacao" });
  });

  it("recusar não pede o sim (a empresa disse não)", async () => {
    banco.respostas.pedidos_pela_entidade = () => [pedidoNoBanco()];
    expect(await decidirPedido(ENTIDADE, 5, { pedidoId: PEDIDO, acao: "recusar" }, AGORA)).toEqual({ estado: "recusado" });
  });

  it("quem pediu não recebe quem autorizou nem o meio: as leituras dele nem selecionam as colunas", async () => {
    const conexao: ConexaoParaQuemPergunta = {
      id: "c1", origem: "NETWORK_NETWORK_MATCH", motivo: null, detalhesVisiveis: true, itens: [], pontuacao: null,
      status: "identificada", apresentacaoEm: null, negociacaoEm: null, fechamentoEm: null, descartadaEm: null,
      fechamentoConfirmadoPorMim: false, statusComissao: "sem_negocio", criadaEm: AGORA - DIA,
      lados: [
        { lado: "a", tipo: "membro", contactId: null, codigoAnonimo: null, meu: true, originador: true, statusComissaoOriginador: null },
        { lado: "b", tipo: "contato", contactId: null, codigoAnonimo: "NW-AB12CD", meu: false, originador: false, statusComissaoOriginador: null },
      ],
    };
    banco.respostas.conexoes_participantes = () => [
      { conexaoId: "c1", lado: "b", tipo: "contato", ownerId: ENTIDADE.ownerId, userId: null, contactId: 7 },
    ];
    banco.respostas.entidade_membros = () => [{
      membroId: 3, contactId: 7, estado: "importado", entidadeId: 1, entidadeOwnerId: ENTIDADE.ownerId, nome: ENTIDADE.nome,
      mostrarNome: true, convenioEstado: "ativo", convenioFim: null,
    }];
    // Mesmo que o banco devolvesse as colunas, elas não podem chegar a quem pediu.
    banco.respostas.pedidos_pela_entidade = () => [{
      id: PEDIDO, conexaoId: "c1", membroId: 3, estado: "aceito", expiraEm: AGORA + DIA, createdAt: AGORA - DIA, decididoEm: AGORA,
      canal: "email", autorizadoPor: "Joana Souza", autorizadoPorMeio: "whatsapp",
    }];
    const [anotada] = await anotarConexoesComEntidade({ id: 42, openId: "quem-pediu" }, [conexao], AGORA);
    expect(anotada.pedidoPelaEntidade).toEqual({ id: PEDIDO, estado: "aceito", criadoEm: AGORA - DIA, expiraEm: AGORA + DIA, decididoEm: AGORA, canal: "email" });
    expect(JSON.stringify(anotada)).not.toMatch(/Joana|whatsapp/);
    // Quem pediu também nunca lê a razão social cifrada do MEI.
    expect(banco.selects.flatMap(s => Object.values(s.colunas ?? {}))).not.toContain(entidadeMembros.razaoSocialCifrada);
    const colunasLidas = banco.selects.filter(s => s.tabela === "pedidos_pela_entidade").flatMap(s => Object.values(s.colunas ?? {}));
    expect(colunasLidas.length).toBeGreaterThan(0);
    expect(colunasLidas).not.toContain(pedidosPelaEntidade.autorizadoPor);
    expect(colunasLidas).not.toContain(pedidosPelaEntidade.autorizadoPorMeio);

    banco.selects = [];
    banco.respostas.pedidos_pela_entidade = () => [{
      estado: "aceito", canal: "email", entidadeId: 1, convenioEstado: "ativo", convenioFim: null, empresa: "Doces da Jo",
      cifrado: cifrar(JSON.stringify({ telefone: null, email: "empresa@exemplo.com" })),
    }];
    const contato = await contatoPeloPedido({ id: 42, openId: "quem-pediu" }, PEDIDO);
    expect(contato).toEqual({ empresa: "Doces da Jo", telefone: null, email: "empresa@exemplo.com" });
    const colunasDoContato = banco.selects.flatMap(s => Object.values(s.colunas ?? {}));
    expect(colunasDoContato).not.toContain(pedidosPelaEntidade.autorizadoPor);
    expect(colunasDoContato).not.toContain(pedidosPelaEntidade.autorizadoPorMeio);
    // A razão social cifrada do MEI também não é lida para quem pediu.
    expect(colunasDoContato).not.toContain(entidadeMembros.razaoSocialCifrada);
  });
});
