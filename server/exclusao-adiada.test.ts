import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A exclusão com prazo de arrependimento (server/exclusao-adiada.ts), sem banco:
 * quem pode voltar, a varredura que toma a conta antes de excluir e o registro
 * ACCOUNT_DELETED do fim do prazo (que até 28/11/2026 nascia no router, e cujos
 * testes de privacidade vieram de conta-exclusao-autorizacao.test.ts). O banco
 * de verdade está em exclusao-adiada.integracao.test.ts.
 */

const auditoria: Array<Record<string, unknown>> = [];
vi.mock("./security", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createAuditLog: async (params: Record<string, unknown>) => { auditoria.push(params); },
}));

import { PRAZO_DE_ARREPENDIMENTO_MS, dentroDoPrazoDeArrependimento, excluiEm } from "@shared/exclusao-de-conta";
import {
  ACAO_EXCLUSAO, MARCA_EM_EXCLUSAO, TETO_DE_CHAVES_NA_AUDITORIA,
  excluirContasVencidas, impressaoDaChave, pastaDaChave, podeVoltar, diaDoPedido,
} from "./exclusao-adiada";

const AGORA = Date.UTC(2026, 11, 28, 12);

const RELATORIO = {
  passos: [{ nome: "users.id + users.openId", linhas: 1 }],
  arquivosApagados: 2,
  arquivosComFalha: [] as string[],
  linhasApagadas: 31,
  googleAgenda: "sem-conexao" as const,
};

/**
 * O banco da varredura: a leitura das vencidas devolve `contas`, e o UPDATE que
 * toma a conta alcança uma linha, salvo para os ids em `jaReativadas` (a entrada
 * que chegou antes).
 */
function bancoDaVarredura(contas: Array<{ id: number; openId: string; email: string | null }>, jaReativadas: number[] = []) {
  const tomadas: unknown[] = [];
  let proxima = 0;
  const db = {
    select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => contas }) }) }) }),
    update: () => ({
      set: (valores: unknown) => ({
        where: async () => {
          tomadas.push(valores);
          const conta = contas[proxima++];
          return [{ affectedRows: conta && jaReativadas.includes(conta.id) ? 0 : 1 }];
        },
      }),
    }),
  };
  return { db: db as never, tomadas };
}

beforeEach(() => { auditoria.length = 0; });

describe("o motivo da saída guarda só o dia", () => {
  it("pedido_em é o começo do dia (UTC), não o instante que o audit do pedido tem", () => {
    const instante = Date.UTC(2026, 11, 1, 15, 42, 7, 123);
    expect(diaDoPedido(instante)).toBe(Date.UTC(2026, 11, 1));
    expect(diaDoPedido(Date.UTC(2026, 11, 1))).toBe(Date.UTC(2026, 11, 1));
  });
});

describe("o prazo de arrependimento", () => {
  it("são 30 dias desde o pedido", () => {
    expect(PRAZO_DE_ARREPENDIMENTO_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(excluiEm(AGORA)).toBe(AGORA + PRAZO_DE_ARREPENDIMENTO_MS);
  });

  it("dentro do prazo volta; no último milissegundo não; a marca 0 (a varredura tomou) nunca", () => {
    expect(dentroDoPrazoDeArrependimento(AGORA, AGORA + PRAZO_DE_ARREPENDIMENTO_MS - 1)).toBe(true);
    expect(dentroDoPrazoDeArrependimento(AGORA, AGORA + PRAZO_DE_ARREPENDIMENTO_MS)).toBe(false);
    expect(dentroDoPrazoDeArrependimento(MARCA_EM_EXCLUSAO, 1)).toBe(false);
    expect(dentroDoPrazoDeArrependimento(null, AGORA)).toBe(false);
  });

  it("só a conta desativada PELO PEDIDO pode voltar pela entrada; a desativada pela equipe, não", () => {
    expect(podeVoltar({ isActive: false, exclusaoPedidaEm: AGORA }, AGORA + 1000)).toBe(true);
    expect(podeVoltar({ isActive: false, exclusaoPedidaEm: null }, AGORA)).toBe(false);
    expect(podeVoltar({ isActive: false, exclusaoPedidaEm: AGORA }, AGORA + PRAZO_DE_ARREPENDIMENTO_MS)).toBe(false);
    expect(podeVoltar({ isActive: false, exclusaoPedidaEm: MARCA_EM_EXCLUSAO }, AGORA)).toBe(false);
    // Conta ativa não "volta": entra como sempre.
    expect(podeVoltar({ isActive: true, exclusaoPedidaEm: null }, AGORA)).toBe(false);
  });
});

describe("a varredura do fim do prazo", () => {
  it("toma cada conta (marca 0) antes de excluir e passa id, openId e e-mail à exclusão de sempre", async () => {
    const excluir = vi.fn().mockResolvedValue(RELATORIO);
    const { db, tomadas } = bancoDaVarredura([{ id: 7, openId: "open-7", email: "dona@exemplo.com" }]);
    const resultado = await excluirContasVencidas(db, { agora: AGORA, excluir });
    expect(tomadas).toEqual([{ exclusaoPedidaEm: MARCA_EM_EXCLUSAO }]);
    expect(excluir).toHaveBeenCalledWith(db, { id: 7, openId: "open-7", email: "dona@exemplo.com" });
    expect(resultado).toEqual({ encontradas: 1, excluidas: 1, falhas: 0 });
  });

  it("a conta que a entrada reativou antes de a varredura tomá-la não é excluída", async () => {
    const excluir = vi.fn().mockResolvedValue(RELATORIO);
    const { db } = bancoDaVarredura([
      { id: 7, openId: "open-7", email: null },
      { id: 8, openId: "open-8", email: null },
    ], [7]);
    const resultado = await excluirContasVencidas(db, { agora: AGORA, excluir });
    expect(excluir).toHaveBeenCalledTimes(1);
    expect(excluir.mock.calls[0][1]).toMatchObject({ id: 8 });
    expect(resultado).toEqual({ encontradas: 2, excluidas: 1, falhas: 0 });
  });

  it("a conta cuja exclusão falha não trava as outras: vai ao log, sem o registro de excluída", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const excluir = vi.fn().mockRejectedValueOnce(new Error("DELETE recusado")).mockResolvedValueOnce(RELATORIO);
    const { db } = bancoDaVarredura([
      { id: 7, openId: "open-7", email: null },
      { id: 8, openId: "open-8", email: null },
    ]);
    const resultado = await excluirContasVencidas(db, { agora: AGORA, excluir });
    expect(resultado).toEqual({ encontradas: 2, excluidas: 1, falhas: 1 });
    expect(auditoria.filter(linha => linha.action === ACAO_EXCLUSAO).map(linha => linha.userId)).toEqual([8]);
    expect(JSON.stringify(erro.mock.calls)).toContain("conta 7 falhou");
    erro.mockRestore();
  });

  it("o banco fora do ar para a passada (e sobe), em vez de virar falha de uma conta", async () => {
    const queda = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    const excluir = vi.fn().mockRejectedValue(queda);
    const { db } = bancoDaVarredura([
      { id: 7, openId: "open-7", email: null },
      { id: 8, openId: "open-8", email: null },
    ]);
    await expect(excluirContasVencidas(db, { agora: AGORA, excluir })).rejects.toBe(queda);
    expect(excluir).toHaveBeenCalledTimes(1);
  });

  it("o servidor saindo para a passada entre uma conta e outra", async () => {
    const excluir = vi.fn().mockResolvedValue(RELATORIO);
    const { db } = bancoDaVarredura([{ id: 7, openId: "open-7", email: null }]);
    await excluirContasVencidas(db, { agora: AGORA, excluir, deveParar: () => true });
    expect(excluir).not.toHaveBeenCalled();
  });

  it("o registro da exclusão não guarda nome nem e-mail, e diz que veio do fim do prazo", async () => {
    const { db } = bancoDaVarredura([{ id: 7, openId: "open-7", email: "Dona@Exemplo.com" }]);
    await excluirContasVencidas(db, { agora: AGORA, excluir: vi.fn().mockResolvedValue(RELATORIO) });
    const registro = auditoria.find(linha => linha.action === ACAO_EXCLUSAO);
    expect(registro).toMatchObject({ userId: 7, status: "success", riskLevel: "high", resource: "conta" });
    const serializado = JSON.stringify(registro!.details);
    expect(serializado).not.toContain("Dona");
    expect(serializado.toLowerCase()).not.toContain("exemplo.com");
    expect(serializado).toContain("linhasApagadas");
    expect((registro!.details as Record<string, unknown>).origem).toBe("fim_do_prazo_de_arrependimento");
  });

  it("arquivo que o bucket recusou, ou o token da Google que a Google não revogou, viram failure", async () => {
    for (const relatorio of [
      { ...RELATORIO, arquivosComFalha: ["sivc/7/9/rg.png"] },
      { ...RELATORIO, googleAgenda: "falhou" as const },
    ]) {
      auditoria.length = 0;
      const { db } = bancoDaVarredura([{ id: 7, openId: "open-7", email: null }]);
      await excluirContasVencidas(db, { agora: AGORA, excluir: vi.fn().mockResolvedValue(relatorio) });
      expect(auditoria.find(linha => linha.action === ACAO_EXCLUSAO)).toMatchObject({ status: "failure" });
    }
  });

  it("a conexão revogada, nenhuma ou mantida para outra conta não muda o sucesso do registro", async () => {
    for (const googleAgenda of ["revogada", "sem-conexao", "mantida-para-outra-conta"] as const) {
      auditoria.length = 0;
      const { db } = bancoDaVarredura([{ id: 7, openId: "open-7", email: null }]);
      await excluirContasVencidas(db, { agora: AGORA, excluir: vi.fn().mockResolvedValue({ ...RELATORIO, googleAgenda }) });
      const registro = auditoria.find(linha => linha.action === ACAO_EXCLUSAO);
      expect(registro).toMatchObject({ status: "success" });
      expect((registro!.details as Record<string, unknown>).googleAgenda).toBe(googleAgenda);
    }
  });
});

// ══ o que ficou no bucket precisa estar LOCALIZÁVEL, sem virar dado pessoal ══
// Duas revisões de 15/09, nesta ordem.
//
// A primeira: a auditoria gravava só `arquivosComFalha: 2`. Contagem não apaga
// arquivo — quando alguém for limpar o bucket à mão, dias depois e obrigada a
// isso por LGPD, as linhas que diziam ONDE o objeto está já saíram junto com a
// conta, e o único outro lugar em que as chaves aparecem é o console.error do
// processo, que no Render se perde na rolagem do log.
//
// A segunda, do revisor: a lista de chaves CRUAS, que entrou como remédio,
// carrega dado pessoal. O nome do arquivo enviado vira parte da chave em
// deal-rooms, sivc e contexts, e `audit_logs` é imutável e sobrevive à conta —
// então "rg-frente-ana-souza.jpg" ficaria escrito no banco para sempre DEPOIS
// de a dona pedir a exclusão. Daí o formato de hoje: a pasta (só ids) escrita,
// o nome do arquivo virando impressão digital. Dá para achar o objeto (listar a
// pasta, hashear, comparar) e não dá para ler o que ele é.
describe("a auditoria localiza o que ficou no bucket sem escrever o nome do arquivo", () => {
  // Uma chave de cada prefixo em que o nome do arquivo é escolhido por gente:
  // documento de identidade, contrato da sala e mídia de contexto.
  const CHAVES = [
    "sivc/7/9/1757000000000-rg-frente-ana-souza.jpg",
    "deal-rooms/12/1757000001000-Contrato_Ana_Souza_assinado.pdf",
    "contexts/open-7/44/almoco-com-ana-souza.jpg",
  ];

  async function detalhesDaExclusao(arquivosComFalha: string[]) {
    const { db } = bancoDaVarredura([{ id: 7, openId: "open-7", email: "dona@exemplo.com" }]);
    await excluirContasVencidas(db, { agora: AGORA, excluir: vi.fn().mockResolvedValue({ ...RELATORIO, arquivosComFalha }) });
    return auditoria.find(linha => linha.action === ACAO_EXCLUSAO)?.details as Record<string, unknown>;
  }

  it("o nome do arquivo NÃO entra no registro — nem o da dona, nem o do documento", async () => {
    const detalhes = await detalhesDaExclusao(CHAVES);
    const serializado = JSON.stringify(detalhes);
    for (const vazamento of ["rg-frente", "Contrato", "Ana_Souza", "ana-souza", "almoco", ".pdf", ".jpg"]) {
      expect(serializado).not.toContain(vazamento);
    }
    expect(serializado.toLowerCase()).not.toContain("exemplo.com");
  });

  it("a pasta e a contagem ficam escritas: é por onde a limpeza começa", async () => {
    const detalhes = await detalhesDaExclusao(CHAVES);
    expect(detalhes.arquivosComFalha).toBe(3);
    expect(detalhes.pastasQueFicaramNoBucket).toEqual([
      { pasta: "contexts/open-7/44", arquivos: 1 },
      { pasta: "deal-rooms/12", arquivos: 1 },
      { pasta: "sivc/7/9", arquivos: 1 },
    ]);
    expect(detalhes.chavesOmitidas).toBeUndefined();
    expect(detalhes.pastasOmitidas).toBeUndefined();
  });

  it("a impressão digital identifica O OBJETO: duas chaves da MESMA pasta não se confundem", async () => {
    // A pasta de uma sala guarda documento das DUAS pontas (routers/dealRoom.ts):
    // apagar a pasta inteira levaria o arquivo da contraparte. Quem limpa precisa
    // escolher um objeto por vez, e é a impressão que diz qual.
    const daSala = ["deal-rooms/12/1757000001000-meu.pdf", "deal-rooms/12/1757000002000-dela.pdf"];
    const detalhes = await detalhesDaExclusao(daSala);
    expect(detalhes.pastasQueFicaramNoBucket).toEqual([{ pasta: "deal-rooms/12", arquivos: 2 }]);
    const impressoes = detalhes.impressoesDasChaves as string[];
    expect(impressoes).toEqual(daSala.map(impressaoDaChave));
    expect(new Set(impressoes).size).toBe(2);
    for (const impressao of impressoes) expect(impressao).toMatch(/^[0-9a-f]{16}$/);
  });

  it("a impressão é estável: quem listar o bucket depois chega ao mesmo valor", () => {
    expect(impressaoDaChave(CHAVES[0])).toBe(impressaoDaChave(CHAVES[0]));
    expect(impressaoDaChave(CHAVES[0])).not.toBe(impressaoDaChave(CHAVES[1]));
    expect(pastaDaChave("deal-rooms/12/1757000001000-Contrato.pdf")).toBe("deal-rooms/12");
    // Chave sem barra nenhuma não vira nome de arquivo escrito por engano.
    expect(pastaDaChave("legado.jpg")).toBe("(raiz do bucket)");
  });

  it("sem falha nenhuma, nada disso aparece no registro", async () => {
    const detalhes = await detalhesDaExclusao([]);
    expect(detalhes.arquivosComFalha).toBe(0);
    expect("pastasQueFicaramNoBucket" in detalhes).toBe(false);
    expect("impressoesDasChaves" in detalhes).toBe(false);
  });

  it("muitos objetos na mesma pasta: as impressões são cortadas no teto, e o registro conta as que faltam", async () => {
    const muitas = Array.from({ length: TETO_DE_CHAVES_NA_AUDITORIA + 7 }, (_, i) => `contacts/open-7/foto-${i}.jpg`);
    const detalhes = await detalhesDaExclusao(muitas);
    expect(detalhes.arquivosComFalha).toBe(muitas.length);
    expect(detalhes.impressoesDasChaves).toHaveLength(TETO_DE_CHAVES_NA_AUDITORIA);
    expect(detalhes.chavesOmitidas).toBe(7);
    // A contagem da pasta olha TODAS as chaves, não só as que couberam.
    expect(detalhes.pastasQueFicaramNoBucket).toEqual([{ pasta: "contacts/open-7", arquivos: muitas.length }]);
    expect(detalhes.pastasOmitidas).toBeUndefined();
  });

  it("muitas pastas diferentes: a lista de pastas também é cortada, e diz quantas ficaram de fora", async () => {
    const muitas = Array.from({ length: TETO_DE_CHAVES_NA_AUDITORIA + 3 }, (_, i) => `contexts/open-7/${i}/midia.jpg`);
    const detalhes = await detalhesDaExclusao(muitas);
    expect(detalhes.pastasQueFicaramNoBucket).toHaveLength(TETO_DE_CHAVES_NA_AUDITORIA);
    expect(detalhes.pastasOmitidas).toBe(3);
    expect(detalhes.chavesOmitidas).toBe(3);
  });
});
