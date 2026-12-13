import { DrizzleQueryError, getTableColumns } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.JWT_SECRET ??= "jwt-secret-somente-para-testes";

/**
 * Tarefa do quadro: "Tocar a gravação da reunião no app (playback do áudio)".
 *
 * O áudio já subia, transcrevia e ficava no bucket — mas a API nunca devolvia
 * a gravação, então não havia como ouvir de volta. Junto vinham duas dívidas
 * que só apareciam quando existisse um player:
 *
 *  1. O prazo de 30 dias era decorativo: `expiresAt` era escrito e nunca lido,
 *     e nada apagava o arquivo. A tela prometia "expira automaticamente após
 *     30 dias" enquanto o áudio ficava para sempre.
 *  2. Apagar a reunião não apagava o áudio do bucket — e sem a linha do banco,
 *     ninguém saberia que o objeto continuava lá.
 */

// O áudio de reunião sai com TODAS as versões (no B2, que guarda versões, o
// DELETE simples só esconderia a voz): é o expurgo que estes testes observam. O
// DELETE simples fica dublado só para provar que o áudio nunca passa por ele.
const storageDelete = vi.fn(async () => {});
const apagarAudio = vi.fn(async (_chave: string) => {});
vi.mock("./storage", async importOriginal => ({
  ...await importOriginal<typeof import("./storage")>(),
  storagePut: async () => ({ key: "k", url: "/manus-storage/k" }),
  storageDelete: (...args: unknown[]) => storageDelete(...(args as [string])),
  storageApagarTodasAsVersoes: (...args: unknown[]) => { sequencia.push("bucket"); return apagarAudio(...(args as [string])); },
}));
vi.mock("./_core/llm", () => ({ invokeLLM: async () => ({ choices: [{ message: { content: "{}" } }] }) }));
// As classes de erro vêm do módulo real: meeting-service faz instanceof nelas.
vi.mock("./gemini", async importOriginal => ({
  ...await importOriginal<typeof import("./gemini")>(),
  transcribeWithGemini: async () => ({ text: "", segments: [] }),
}));

const schema = await import("../drizzle/schema");
const { MENSAGEM_ERRO_DE_CONSULTA } = await import("./banco-indisponivel");

const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const tabelas = new Map<unknown, Record<string, unknown>[]>();

/**
 * O WHERE de cada operação, renderizado pelo dialeto do MySQL (sem banco). O
 * fake não executa o predicado, então o escopo por dona só se prova olhando
 * para o SQL E os parâmetros — uma lista de colunas deixava passar `and`→`or`
 * (cita as mesmas colunas e apaga os derivados de todas as reuniões da dona).
 */
type Predicado = { sql: string; params: unknown[] };
const dialeto = new MySqlDialect();
const renderizar = (condicao?: SQL): Predicado => {
  const { sql, params } = condicao ? dialeto.sqlToQuery(condicao) : { sql: "", params: [] };
  return { sql, params };
};
const REUNIAO_DA_DONA = { sql: "(`meetings`.`id` = ? and `meetings`.`owner_id` = ?)", params: ["reuniao-1", "dona-1"] };
const derivadaDaReuniaoDaDona = (tabela: string) => ({ sql: `(\`${tabela}\`.\`meeting_id\` = ? and \`${tabela}\`.\`owner_id\` = ?)`, params: ["reuniao-1", "dona-1"] });

// A pendência da reunião sai pela chave, com a reunião e a dona repetidas no WHERE.
const PENDENCIA_DA_REUNIAO = {
  sql: "(`network_sugestoes`.`id` = ? and (`network_sugestoes`.`meeting_id` = ? and `network_sugestoes`.`owner_id` = ?))",
  params: ["pendencia-1", "reuniao-1", "dona-1"],
};

// `trava`: a pedida na leitura (`.for("update")`); ausente na leitura comum.
type Operacao = { tabela: unknown; trava?: string } & Predicado;
const delecoes: Operacao[] = [];
const tabelasApagadas = () => delecoes.map(operacao => operacao.tabela);
const leituras: Operacao[] = [];
const ordenacoes: unknown[] = [];
const atualizacoes: Array<Operacao & { valores: Record<string, unknown> }> = [];
const predicadoDe = ({ sql, params }: Operacao) => ({ sql, params });
// A ordem de TODAS as escritas: o "deleted" precisa vir antes do primeiro
// delete, e só a sequência prova isso.
const sequencia: string[] = [];
// O n-ésimo DELETE (a partir de 0) que o banco recusa, e com qual erro.
let deleteQueFalha: ((ordem: number) => Error | null) | null = null;

/** where() do drizzle é "thenable": dá para aguardar direto ou encadear. */
const consulta = (linhas: Record<string, unknown>[], leitura?: Operacao) => ({
  limit: async () => linhas,
  // síncrono de propósito: o drizzle encadeia .orderBy(...).limit(...)
  orderBy: (ordem: unknown) => { ordenacoes.push(ordem); return consulta(linhas, leitura); },
  for: (trava: string) => { if (leitura) leitura.trava = trava; return consulta(linhas, leitura); },
  then: (resolver: (valor: Record<string, unknown>[]) => unknown) => resolver(linhas),
});

/**
 * A leitura de uma tabela em que o banco cai: aguardar direto, o limit e o
 * orderBy encadeado rejeitam com o erro, como o driver faria. Cada teste diz a
 * tabela em `falhasNaLeitura`; as outras seguem respondendo.
 */
const falhasNaLeitura = new Map<unknown, unknown>();
const consultaQueFalha = (erro: unknown): Record<string, unknown> => ({
  limit: async () => { throw erro; },
  orderBy: () => consultaQueFalha(erro),
  for: () => consultaQueFalha(erro),
  then: (resolver: (valor: never) => unknown, rejeitar: (motivo: unknown) => unknown) => Promise.reject(erro).then(resolver, rejeitar),
});
/** O erro do driver como ele chega de verdade: DrizzleQueryError com a causa ECONNREFUSED. */
const quedaDoBanco = () => new DrizzleQueryError(
  "select `details` from `audit_logs` where (`audit_logs`.`action` = ? and `audit_logs`.`resourceId` = ?) order by `audit_logs`.`id` desc limit ?",
  ["MEETING_OPEN_LINK_ON", "reuniao-1", 1],
  Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:3306"), { code: "ECONNREFUSED" }),
);

/**
 * select(projeção) devolve só as colunas pedidas, com o nome dado na projeção,
 * como o banco faria; select() devolve a linha inteira. Assim o que a lista e o
 * detalhe escolhem se prova pelo que chega à tela, e não pela forma da chamada.
 */
const projetar = (tabela: unknown, projecao: Record<string, unknown> | undefined, linhas: Record<string, unknown>[]) => {
  if (!projecao) return linhas;
  const chavePorColuna = new Map<unknown, string>(
    Object.entries(getTableColumns(tabela as typeof schema.meetings)).map(([chave, coluna]) => [coluna, chave]),
  );
  return linhas.map(linha => Object.fromEntries(
    Object.entries(projecao).map(([nome, coluna]) => [nome, linha[chavePorColuna.get(coluna) ?? ""]]),
  ));
};

const fakeDb = {
  select: (projecao?: Record<string, unknown>) => {
    const ondeDe = (tabela: unknown) => (condicao?: SQL) => {
      const leitura: Operacao = { tabela, ...renderizar(condicao) };
      leituras.push(leitura);
      if (falhasNaLeitura.has(tabela)) return consultaQueFalha(falhasNaLeitura.get(tabela));
      return consulta(projetar(tabela, projecao, tabelas.get(tabela) ?? []), leitura);
    };
    // A varredura junta a reunião (LEFT JOIN) para pular a que está em
    // 'processing', e a lista junta o contato e o contexto para os nomes (H7c);
    // o fake não executa o JOIN nem o predicado: devolve as linhas da tabela e
    // guarda o WHERE renderizado, como nas outras leituras. O JOIN encadeia.
    const comJuncao = (tabela: unknown): Record<string, unknown> => ({ where: ondeDe(tabela), leftJoin: () => comJuncao(tabela) });
    return {
      from: (tabela: unknown) => comJuncao(tabela),
    };
  },
  delete: (tabela: unknown) => ({
    where: async (condicao?: SQL) => {
      const ordem = delecoes.length;
      delecoes.push({ tabela, ...renderizar(condicao) });
      sequencia.push("delete");
      const erro = deleteQueFalha?.(ordem);
      if (erro) throw erro;
    },
  }),
  // O mysql2 devolve [ResultSetHeader, campos]; aqui a linha "existe" se a
  // tabela simulada tem alguma — é como o fake responde "não é dela".
  update: (tabela: unknown) => ({
    set: (valores: Record<string, unknown>) => ({
      where: async (condicao?: SQL) => {
        atualizacoes.push({ tabela, valores, ...renderizar(condicao) });
        sequencia.push("update");
        return [{ affectedRows: (tabelas.get(tabela) ?? []).length }];
      },
    }),
  }),
  insert: () => ({ values: async () => {} }),
};
vi.mock("./db", () => ({ exigirDb: async () => fakeDb as never, getDb: async () => fakeDb as never }));

const servico = await import("./meeting-service");

// Depois do import do serviço, e não antes: importar meeting-service (com o SDK
// do bucket) passa de 1 s com a máquina ocupada, e a gravação "dentro do prazo"
// (AGORA + 1000) chegava vencida ao teste.
const AGORA = Date.now();

const REUNIAO = { id: "reuniao-1", ownerId: "dona-1", title: "Reunião", status: "ready", consentGranted: true, createdAt: AGORA - 1000 };
const gravacaoCom = (expiresAt: number) => ({
  id: "grav-1", meetingId: "reuniao-1", ownerId: "dona-1",
  storageKey: "meetings/dona-1/reuniao-1/recording_abc.webm",
  storageUrl: "/manus-storage/meetings/dona-1/reuniao-1/recording_abc.webm",
  mimeType: "audio/webm", sizeBytes: 12345, durationSeconds: 92,
  expiresAt, createdAt: AGORA,
});

beforeEach(() => {
  tabelas.clear();
  falhasNaLeitura.clear();
  delecoes.length = 0;
  leituras.length = 0;
  ordenacoes.length = 0;
  atualizacoes.length = 0;
  sequencia.length = 0;
  deleteQueFalha = null;
  // mockReset (não mockClear): um mockRejectedValueOnce não consumido por um
  // teste vazaria para o próximo e o faria falhar por motivo errado.
  storageDelete.mockReset();
  storageDelete.mockImplementation(async () => {});
  apagarAudio.mockReset();
  apagarAudio.mockImplementation(async () => {});
  tabelas.set(schema.meetings, [REUNIAO]);
  tabelas.set(schema.networkSugestoes, [{ id: "pendencia-1", meetingId: "reuniao-1", ownerId: "dona-1" }]);
  tabelas.set(schema.meetingTranscripts, []);
  tabelas.set(schema.meetingEntities, []);
  tabelas.set(schema.meetingContactSuggestions, []);
  tabelas.set(schema.meetingRecordings, []);
});

describe("Playback — a API entrega a gravação para a tela poder tocar", () => {
  it("gravação dentro do prazo volta com endereço, duração e validade", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 10 * 24 * 60 * 60 * 1000)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording?.url).toBe("/manus-storage/meetings/dona-1/reuniao-1/recording_abc.webm");
    expect(dados?.recording?.durationSeconds).toBe(92);
    expect(dados?.recording?.mimeType).toBe("audio/webm");
    expect(dados?.recordingExpired).toBe(false);
  });

  it("o endereço é o do proxy autenticado, nunca o do bucket", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording?.url.startsWith("/manus-storage/")).toBe(true);
  });

  it("a chave do bucket NÃO vai para a tela", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).not.toHaveProperty("storageKey");
  });

  it("reunião sem áudio devolve nada, sem alarde", async () => {
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).toBeNull();
    expect(dados?.recordingExpired).toBe(false);
    expect(dados?.recordingDeletionPending).toBe(false);
    expect(apagarAudio).not.toHaveBeenCalled();
    expect(storageDelete).not.toHaveBeenCalled();
  });

  it("a gravação lida é a da reunião DA dona (meeting_id E owner_id) — como a reunião, a transcrição, as entidades e as sugestões", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    await servico.getPrivateMeeting("dona-1", "reuniao-1");
    const porTabela = (tabela: unknown) => leituras.filter(operacao => operacao.tabela === tabela).map(predicadoDe);
    // A leitura da reunião deixa de fora a da lixeira (H7d), que é "não encontrada".
    expect(porTabela(schema.meetings)).toEqual([{ sql: "(`meetings`.`id` = ? and `meetings`.`owner_id` = ? and `meetings`.`trashed_at` is null)", params: ["reuniao-1", "dona-1"] }]);
    expect(porTabela(schema.meetingTranscripts)).toEqual([derivadaDaReuniaoDaDona("meeting_transcripts")]);
    expect(porTabela(schema.meetingEntities)).toEqual([derivadaDaReuniaoDaDona("meeting_entities")]);
    expect(porTabela(schema.meetingContactSuggestions)).toEqual([derivadaDaReuniaoDaDona("meeting_contact_suggestions")]);
    expect(porTabela(schema.meetingRecordings)).toEqual([derivadaDaReuniaoDaDona("meeting_recordings")]);
  });

  it("a transcrição e as sugestões continuam vindo como antes", async () => {
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados).toHaveProperty("transcript");
    expect(dados).toHaveProperty("entities");
    expect(dados).toHaveProperty("suggestions");
  });
});

// H8c, revisão do pacote 4b: o botão "Baixar o áudio" segue o audioParaBaixar
// do detalhe, que conta as partes com o áudio no bucket (também as que falharam
// na IA, que o player não toca), no mesmo tempo da preparação do download.
describe("Baixar o áudio — o detalhe diz o que se baixa, também quando nada toca", () => {
  const parte = (seq: number, extra: Record<string, unknown> = {}) => ({
    id: `parte-${seq}`, meetingId: "reuniao-1", ownerId: "dona-1", seq, status: "transcribed", lastError: null,
    storageKey: `meetings/dona-1/reuniao-1/partes/${seq}.webm`, storageUrl: `/manus-storage/meetings/dona-1/reuniao-1/partes/${seq}.webm`,
    mimeType: "audio/webm", durationMs: 600_000, offsetMs: seq * 600_000, expiresAt: AGORA + TTL_MS, ...extra,
  });
  const emPartes = (status: string, partes: Array<Record<string, unknown>>) => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, status, audioPipeline: "slices" }]);
    tabelas.set(schema.meetingAudioSlices, partes);
  };

  it("a reunião que falhou inteira na IA: nada toca, mas o áudio guardado se baixa (a parte que nunca subiu fica de fora)", async () => {
    emPartes("failed", [
      parte(0, { status: "failed", lastError: "IA_INDISPONIVEL", offsetMs: null }),
      parte(1, { status: "failed", lastError: "TENTATIVAS_ESGOTADAS", offsetMs: null }),
      parte(2, { status: "failed", lastError: "NAO_RECEBIDA", offsetMs: null, durationMs: 300_000 }),
    ]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).toBeNull();
    expect(dados?.audioParaBaixar).toEqual({ duracaoSegundos: 1200, expiresAt: AGORA + TTL_MS });
  });

  it("com partes que tocam, a que falhou na IA no fim entra na duração do arquivo, e não na do player", async () => {
    emPartes("ready", [parte(0), parte(1, { status: "failed", lastError: "IA_RECUSOU", offsetMs: null, expiresAt: AGORA + TTL_MS - 5 })]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording?.durationSeconds).toBe(600);
    expect(dados?.audioParaBaixar).toEqual({ duracaoSegundos: 1200, expiresAt: AGORA + TTL_MS - 5 });
  });

  it("sem parte nenhuma com o áudio no bucket: nada a baixar", async () => {
    emPartes("failed", [parte(0, { status: "failed", lastError: "AUDIO_AUSENTE" }), parte(1, { status: "uploading" })]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).toBeNull();
    expect(dados?.audioParaBaixar).toBeNull();
  });

  it("o envio único: a gravação inteira, com o prazo dela", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.audioParaBaixar).toEqual({ duracaoSegundos: 92, expiresAt: AGORA + 1000 });
  });
});

describe("Leitura — processing_error legado com o SQL do driver não chega à tela", () => {
  // Antes de mensagemDaFalha, a mensagem do DrizzleQueryError ia inteira para
  // a coluna: há linhas assim em produção, com o INSERT e os parâmetros
  // (nome, telefone, e-mail das pessoas da reunião). Limpar a coluna depende
  // do Roberto; até lá, quem LÊ mascara — nos dois caminhos que chegam à tela.
  const legado = "Failed query: insert into `meeting_contact_suggestions` (`full_name`, `email`) values (?, ?)\nparams: Ana Souza,ana@vinhosdosul.com";

  it("getPrivateMeeting devolve a frase neutra no lugar do SQL", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, status: "failed", processingError: legado }]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.meeting.processingError).toBe(MENSAGEM_ERRO_DE_CONSULTA);
    expect(JSON.stringify(dados)).not.toContain("ana@vinhosdosul.com");
    expect(JSON.stringify(dados)).not.toContain("Failed query");
  });

  it("listPrivateMeetings também: a lista vai inteira para o navegador", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, status: "failed", processingError: legado }, { ...REUNIAO, id: "reuniao-2" }]);
    const lista = await servico.listPrivateMeetings("dona-1");
    expect(lista.map(reuniao => reuniao.processingError)).toEqual([MENSAGEM_ERRO_DE_CONSULTA, undefined]);
    expect(JSON.stringify(lista)).not.toContain("Failed query");
  });

  it("frase para a dona, o código ERRO_INTERROMPIDO e null passam inteiros", () => {
    expect(servico.processingErrorSeguro("Arquivo de áudio inválido.")).toBe("Arquivo de áudio inválido.");
    expect(servico.processingErrorSeguro(servico.CODIGO_ERRO_INTERROMPIDO)).toBe("ERRO_INTERROMPIDO");
    expect(servico.processingErrorSeguro(null)).toBeNull();
  });
});

describe("Lista e detalhe — escolhem as colunas, e o controle da fila não vai ao navegador", () => {
  // A migração 0014 pôs em `meetings` a reserva da fila de transcrição
  // (attempts, locked_until, lock_token). Com select() da linha inteira, ela ia
  // para o navegador em meetings.list e meetings.get. A linha simulada tem TODAS
  // as colunas do schema (inclusive as que vierem depois), para a projeção ser
  // provada pelo que chega à tela.
  const CONTROLE_DA_FILA = ["attempts", "lockedUntil", "lockToken"];
  const NA_TELA = [
    "id", "ownerId", "title", "contactId", "contextId", "status", "consentGranted",
    "consentAt", "language", "processingError", "createdAt", "updatedAt",
    // Como o áudio chegou e quantas partes a gravação teve (D1): o andamento na tela.
    "audioPipeline", "expectedSlices",
    // Os nomes das vozes (H3): a lista e o detalhe são só da dona.
    "speakerNames",
    // De onde a reunião veio: a de documento (H12) troca o player pelo texto do
    // documento, e no vídeo do YouTube (H13) vem a URL dele, para a marca da
    // lista e o bloco do vídeo no lugar da gravação. São só da dona.
    "origem", "sourceUrl",
    // Os detalhes (H7c): as etiquetas e o "Onde foi", só da dona.
    "etiquetas", "ondeFoi",
    // A pasta (H7d), só da dona: a lista filtra e agrupa por ela.
    "folderId",
  ];
  // A lista leva também o nome do contato e o do contexto (a busca na tela, H7b),
  // e o detalhe, o contato e o contexto com o nome (o painel dos detalhes, H7c),
  // lidos só da rede da dona. E o sim ou não de a dona ter editado a
  // transcrição (H18: a junção avisa que as correções não passam), sem o texto.
  const SO_NA_LISTA = ["contatoNome", "contextoNome", "transcricaoEditada"];
  const SO_NO_DETALHE = ["contato", "contexto"];
  const linhaCompleta = () => ({
    ...Object.fromEntries(Object.keys(getTableColumns(schema.meetings)).map(chave => [chave, `valor-de-${chave}`])),
    ...REUNIAO,
    processingError: null,
    attempts: 2,
    lockedUntil: AGORA + 60_000,
    lockToken: "ficha-da-fila-0123",
  });

  it("a linha simulada tem mesmo as colunas de controle", () => {
    for (const coluna of CONTROLE_DA_FILA) expect(linhaCompleta()).toHaveProperty(coluna);
  });

  it("a lista manda só as colunas escolhidas, sem a reserva da fila", async () => {
    tabelas.set(schema.meetings, [linhaCompleta()]);
    const lista = await servico.listPrivateMeetings("dona-1");
    expect(lista).toHaveLength(1);
    for (const coluna of CONTROLE_DA_FILA) expect(lista[0]).not.toHaveProperty(coluna);
    expect(JSON.stringify(lista)).not.toContain("ficha-da-fila-0123");
    expect(Object.keys(lista[0]).sort()).toEqual([...NA_TELA, ...SO_NA_LISTA].sort());
    expect(lista[0]).toMatchObject({ id: "reuniao-1", title: "Reunião", status: "ready", createdAt: AGORA - 1000 });
  });

  it("o detalhe também, mais o token do link aberto, que só a dona recebe, se o link mostra os nomes das vozes (H3b), e se pede senha e leva o áudio (H23)", async () => {
    tabelas.set(schema.meetings, [{ ...linhaCompleta(), shareToken: "token-do-link-aberto", sharePasswordHash: "scrypt$hash-da-senha", shareAudio: false }]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    for (const coluna of CONTROLE_DA_FILA) expect(dados?.meeting).not.toHaveProperty(coluna);
    expect(JSON.stringify(dados)).not.toContain("ficha-da-fila-0123");
    // O hash da senha e o freio da força bruta ficam no servidor: a tela recebe só os dois sim ou não.
    for (const coluna of ["sharePasswordHash", "sharePasswordFailures", "sharePasswordFailedAt", "sharePasswordLockedUntil", "shareAudio", "speakerAccounts", "speakerMerges"]) {
      expect(dados?.meeting).not.toHaveProperty(coluna);
    }
    expect(JSON.stringify(dados)).not.toContain("hash-da-senha");
    expect(Object.keys(dados!.meeting).sort()).toEqual([...NA_TELA, ...SO_NO_DETALHE, "shareToken", "linkMostraNomes", "linkComSenha", "linkComAudio",
      // As vozes como a dona as vê e a conta ligada a cada uma (H3c): speaker_accounts e speaker_merges não saem crus.
      "vozes", "contasDasVozes"].sort());
    expect(dados?.meeting).toMatchObject({
      id: "reuniao-1", title: "Reunião", status: "ready", shareToken: "token-do-link-aberto", linkMostraNomes: false, linkComSenha: true, linkComAudio: false,
    });
  });

  it("sem link, o detalhe diz que não há senha, ainda que a linha guarde um hash (H23)", async () => {
    tabelas.set(schema.meetings, [{ ...linhaCompleta(), shareToken: null, sharePasswordHash: "scrypt$hash-da-senha", shareAudio: true }]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.meeting).toMatchObject({ shareToken: null, linkComSenha: false, linkComAudio: true });
  });

  it("com o link ligado, linkMostraNomes vem da última confirmação da dona na auditoria: só a versão 2 mostra os nomes (H3b)", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, shareToken: "token-do-link-aberto" }]);
    tabelas.set(schema.auditLogs, [{ details: { autorizacaoDasPessoas: true, versaoDaAutorizacao: 2 } }]);
    expect((await servico.getPrivateMeeting("dona-1", "reuniao-1"))?.meeting.linkMostraNomes).toBe(true);
    // A leitura é a da ação de ligar o link daquela reunião, depois de a reunião ser da dona.
    const lidasNaAuditoria = leituras.filter(operacao => operacao.tabela === schema.auditLogs).map(predicadoDe);
    expect(lidasNaAuditoria).toEqual([{ sql: "(`audit_logs`.`action` = ? and `audit_logs`.`resourceId` = ?)", params: ["MEETING_OPEN_LINK_ON", "reuniao-1"] }]);

    // A linha de antes da H3b, sem a versão, vale 1.
    tabelas.set(schema.auditLogs, [{ details: { autorizacaoDasPessoas: true } }]);
    expect((await servico.getPrivateMeeting("dona-1", "reuniao-1"))?.meeting.linkMostraNomes).toBe(false);
  });

  // Ao contrário do storage, que não derruba a leitura da reunião (abaixo, na
  // retenção), a auditoria fora do ar derruba: um linkMostraNomes falso no lugar
  // do erro faria o painel mandar a dona desligar o link e compartilhar de novo,
  // trocando sem motivo o endereço que ela já mandou.
  it("o banco cai na leitura da auditoria: o detalhe sobe o erro, e não diz à dona que o link não mostra os nomes (H3b)", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, shareToken: "token-do-link-aberto" }]);
    tabelas.set(schema.auditLogs, [{ details: { autorizacaoDasPessoas: true, versaoDaAutorizacao: 2 } }]);
    const queda = quedaDoBanco();
    falhasNaLeitura.set(schema.auditLogs, queda);
    await expect(servico.getPrivateMeeting("dona-1", "reuniao-1")).rejects.toBe(queda);
    expect(leituras.some(operacao => operacao.tabela === schema.auditLogs)).toBe(true);
  });

  it("sem link, linkMostraNomes é falso e a auditoria nem é lida", async () => {
    tabelas.set(schema.auditLogs, [{ details: { versaoDaAutorizacao: 2 } }]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.meeting.linkMostraNomes).toBe(false);
    expect(leituras.some(operacao => operacao.tabela === schema.auditLogs)).toBe(false);
  });

  it("a lista não leva o token do link aberto", async () => {
    tabelas.set(schema.meetings, [{ ...linhaCompleta(), shareToken: "token-do-link-aberto" }]);
    const lista = await servico.listPrivateMeetings("dona-1");
    expect(JSON.stringify(lista)).not.toContain("token-do-link-aberto");
  });
});

describe("Retenção — os 30 dias deixam de ser promessa e viram ação", () => {
  it("gravação vencida não é servida, e o arquivo sai do bucket com todas as versões", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).toBeNull();
    expect(dados?.recordingExpired).toBe(true);
    expect(dados?.recordingDeletionPending).toBe(false);
    expect(apagarAudio).toHaveBeenCalledWith("meetings/dona-1/reuniao-1/recording_abc.webm");
    expect(storageDelete).not.toHaveBeenCalled();
    expect(tabelasApagadas()).toContain(schema.meetingRecordings);
  });

  it("o storage fora do ar não derruba a leitura da reunião, e a tela NÃO diz que o áudio foi apagado: diz que está saindo", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    apagarAudio.mockRejectedValueOnce(new Error("bucket fora do ar"));
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.meeting).toBeTruthy();
    expect(dados?.recording).toBeNull();
    expect(dados?.recordingExpired).toBe(false);
    expect(dados?.recordingDeletionPending).toBe(true);
  });

  it("bucket falhou: a LINHA fica, senão o áudio some do banco e vive no bucket para sempre", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    apagarAudio.mockRejectedValueOnce(new Error("bucket fora do ar"));
    await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(tabelasApagadas()).not.toContain(schema.meetingRecordings);
  });

  it("reunião em 'processing' (o reprocesso pode estar lendo o áudio): o vencido só deixa de ser servido, e a varredura o tira depois", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, status: "processing" }]);
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados).toMatchObject({ recording: null, recordingExpired: false, recordingDeletionPending: true });
    expect(apagarAudio).not.toHaveBeenCalled();
    expect(tabelasApagadas()).not.toContain(schema.meetingRecordings);
  });

  it("depois de descartada, a tela continua sabendo que EXPIROU — não vira 'nunca houve áudio'", async () => {
    // sem linha, mas a reunião é mais velha que o prazo
    tabelas.set(schema.meetings, [{ ...REUNIAO, createdAt: AGORA - TTL_MS - 1 }]);
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recording).toBeNull();
    expect(dados?.recordingExpired).toBe(true);
  });

  it("reunião recente sem áudio não é confundida com expirada", async () => {
    const dados = await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(dados?.recordingExpired).toBe(false);
  });

  it("a leitura da gravação é ordenada: sem unique por reunião, a escolha não pode ficar ao acaso", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    await servico.getPrivateMeeting("dona-1", "reuniao-1");
    expect(ordenacoes.length).toBeGreaterThan(0);
  });
});

// O comportamento da varredura contra o banco (o LEFT JOIN, quais estados ela
// pula, a paginação, as partes, o ponteiro sem reunião) está em
// server/retencao-do-audio.integracao.test.ts. Aqui, sem banco, o que se prova
// é o caminho de cada linha (expurgo antes da linha) e o WHERE que a protege.
describe("Retenção — a varredura faz os 30 dias valerem sem depender de alguém abrir a tela", () => {
  it("apaga o arquivo (todas as versões) e só então a linha das gravações vencidas", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    const resultado = await servico.limparGravacoesVencidas();
    expect(resultado).toEqual({ encontradas: 1, apagadas: 1 });
    expect(apagarAudio).toHaveBeenCalledWith("meetings/dona-1/reuniao-1/recording_abc.webm");
    expect(tabelasApagadas()).toEqual([schema.meetingRecordings]);
    expect(delecoes[0]).toMatchObject({ sql: "`meeting_recordings`.`id` = ?", params: ["grav-1"] });
    expect(sequencia).toEqual(["bucket", "delete"]);
  });

  it("bucket falhou: conta como não apagada e a linha permanece para a próxima rodada", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    apagarAudio.mockRejectedValueOnce(new Error("bucket fora do ar"));
    const resultado = await servico.limparGravacoesVencidas();
    expect(resultado).toEqual({ encontradas: 1, apagadas: 0 });
    expect(tabelasApagadas()).not.toContain(schema.meetingRecordings);
  });

  it("o bucket NEGOU a permissão: é erro do sistema, com a chave no log de erro; a recusa comum é aviso, também com a chave", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA - 1)]);
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      apagarAudio.mockRejectedValueOnce(Object.assign(new Error("Access Denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }));
      expect(await servico.limparGravacoesVencidas()).toEqual({ encontradas: 1, apagadas: 0 });
      expect(erro).toHaveBeenCalledTimes(1);
      expect(String(erro.mock.calls[0][0])).toContain("NEGOU a permissão");
      expect(String(erro.mock.calls[0][0])).toContain("meetings/dona-1/reuniao-1/recording_abc.webm");
      expect(aviso).not.toHaveBeenCalled();

      apagarAudio.mockRejectedValueOnce(new Error("socket hang up"));
      await servico.limparGravacoesVencidas();
      expect(aviso).toHaveBeenCalledTimes(1);
      expect(String(aviso.mock.calls[0][0])).toContain("meetings/dona-1/reuniao-1/recording_abc.webm");
      expect(erro).toHaveBeenCalledTimes(1);
    } finally {
      erro.mockRestore();
      aviso.mockRestore();
    }
  });

  it("o banco cai no meio da passada: o erro sobe como VarreduraInterrompida, com o que já tinha saído e a causa", async () => {
    tabelas.set(schema.meetingRecordings, [
      gravacaoCom(AGORA - 1),
      { ...gravacaoCom(AGORA - 1), id: "grav-2", storageKey: "meetings/dona-1/reuniao-1/recording_def.webm" },
    ]);
    const queda = Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST" });
    deleteQueFalha = ordem => (ordem === 1 ? queda : null);

    const erro = await servico.limparGravacoesVencidas().catch(falha => falha);

    expect(erro).toBeInstanceOf(servico.VarreduraInterrompida);
    expect(erro.resultado).toEqual({ encontradas: 2, apagadas: 1 });
    expect(erro.cause).toBe(queda);
  });

  it("o WHERE não sai apagando a base inteira: só o vencido (expires_at <= agora) e fora de 'processing', ou o áudio sem reunião", async () => {
    tabelas.set(schema.meetingRecordings, []);
    const antes = Date.now();
    await servico.limparGravacoesVencidas();
    const depois = Date.now();
    const leitura = leituras.find(operacao => operacao.tabela === schema.meetingRecordings);
    expect(leitura?.sql).toBe(
      "(`meeting_recordings`.`id` > ? and (`meetings`.`id` is null or `meetings`.`status` = ? or (`meeting_recordings`.`expires_at` <= ? and `meetings`.`status` <> ?)))",
    );
    const [depoisDe, excluida, prazo, emProcessamento] = leitura!.params;
    expect([depoisDe, excluida, emProcessamento]).toEqual(["", "deleted", "processing"]);
    expect(Number(prazo)).toBeGreaterThanOrEqual(antes);
    expect(Number(prazo)).toBeLessThanOrEqual(depois);
  });
});

describe("Exclusão — apagar a reunião apaga a VOZ, não só a linha", () => {
  it("o arquivo de áudio sai do bucket, com todas as versões", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    expect(apagarAudio).toHaveBeenCalledWith("meetings/dona-1/reuniao-1/recording_abc.webm");
    expect(storageDelete).not.toHaveBeenCalled();
  });

  it("as TRADUÇÕES da transcrição também saem — senão o conteúdo sobrevive em nove idiomas", async () => {
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    expect(tabelasApagadas()).toContain(schema.meetingTranscriptTranslations);
  });

  it("todo delete da exclusão — e a leitura do áudio — é da reunião DA dona: meeting_id E owner_id, em AND; a linha da gravação sai pelo id, só depois do arquivo", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");

    // As leituras que dizem onde o arquivo está: sem o owner_id, o áudio de uma
    // reunião com o mesmo id de outra dona sairia do bucket.
    expect(leituras.filter(operacao => operacao.tabela === schema.meetingRecordings).map(predicadoDe))
      .toEqual([derivadaDaReuniaoDaDona("meeting_recordings")]);
    expect(leituras.filter(operacao => operacao.tabela === schema.meetingAudioSlices).map(predicadoDe))
      .toEqual([derivadaDaReuniaoDaDona("meeting_audio_slices")]);

    const esperado = new Map<unknown, Predicado>([
      [schema.meetingContactSuggestions, derivadaDaReuniaoDaDona("meeting_contact_suggestions")],
      // Meu Network Inteligente: as pendências tiradas da reunião carregam trechos da transcrição.
      [schema.networkSugestoes, PENDENCIA_DA_REUNIAO],
      [schema.meetingEntities, derivadaDaReuniaoDaDona("meeting_entities")],
      [schema.meetingTranscripts, derivadaDaReuniaoDaDona("meeting_transcripts")],
      [schema.meetingTranscriptTranslations, derivadaDaReuniaoDaDona("meeting_transcript_translations")],
      // O resumo guardado (H4) cita trechos da transcrição; as traduções dele (H11) também saem.
      [schema.meetingSummaryTranslations, derivadaDaReuniaoDaDona("meeting_summary_translations")],
      [schema.meetingSummaryItems, derivadaDaReuniaoDaDona("meeting_summary_items")],
      [schema.meetingSummaries, derivadaDaReuniaoDaDona("meeting_summaries")],
      // As participantes e os convites da reunião (R1b) saem com ela, da reunião DA dona.
      [schema.meetingParticipants, derivadaDaReuniaoDaDona("meeting_participants")],
      // A linha do áudio sai pelo id (e pela dona), e só a do arquivo que saiu.
      // Sem partes nesta reunião, não há DELETE em meeting_audio_slices.
      [schema.meetingRecordings, { sql: "(`meeting_recordings`.`owner_id` = ? and `meeting_recordings`.`id` in (?))", params: ["dona-1", "grav-1"] }],
      [schema.meetings, REUNIAO_DA_DONA],
    ]);
    expect(leituras.filter(operacao => operacao.tabela === schema.networkSugestoes))
      .toEqual([{ tabela: schema.networkSugestoes, ...derivadaDaReuniaoDaDona("network_sugestoes"), trava: "update" }]);
    expect(delecoes).toHaveLength(esperado.size);
    for (const operacao of delecoes) {
      // `or` citaria as mesmas colunas e apagaria os derivados de TODAS as
      // reuniões da dona (ou a reunião de mesmo id de outra dona).
      expect(predicadoDe(operacao)).toEqual(esperado.get(operacao.tabela));
    }
  });

  it("a linha do áudio só sai DEPOIS do bucket (é ela que diz onde o arquivo está); o que a IA gerou sai ANTES, porque não aponta para objeto nenhum", async () => {
    // Antes, a transcrição e o resto esperavam o expurgo de todo o áudio (4 a 5
    // chamadas por arquivo): um deploy no meio deixava a reunião 'deleted' com
    // a transcrição, e nada retomava. O áudio que ficar a varredura retoma.
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    // O k-ésimo "delete" de `sequencia` é delecoes[k].
    const posicaoDoDelete = (tabela: unknown) => {
      const ordem = delecoes.findIndex(operacao => operacao.tabela === tabela);
      return sequencia.flatMap((efeito, posicao) => (efeito === "delete" ? [posicao] : []))[ordem];
    };
    const bucket = sequencia.indexOf("bucket");
    expect(sequencia[0]).toBe("update");
    expect(bucket).toBeGreaterThan(0);
    expect(posicaoDoDelete(schema.meetingRecordings)).toBeGreaterThan(bucket);
    expect(posicaoDoDelete(schema.meetings)).toBeGreaterThan(bucket);
    const derivados = [
      schema.meetingContactSuggestions, schema.networkSugestoes, schema.meetingEntities, schema.meetingTranscripts,
      schema.meetingTranscriptTranslations, schema.meetingSummaryTranslations, schema.meetingSummaryItems, schema.meetingSummaries,
    ];
    for (const tabela of derivados) expect(posicaoDoDelete(tabela)).toBeLessThan(bucket);
  });

  it("a reunião é marcada 'deleted' ANTES do primeiro delete: é o sinal que um processamento em curso lê", async () => {
    // Sem a marca, processMeetingRecording (1–2 min de Gemini e LLM) gravava
    // transcrição e sugestões DEPOIS da exclusão, órfãs e indexáveis pela
    // Memória. O UPDATE também substitui o SELECT de existência: zero linhas
    // é "não é dela".
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);

    await servico.deletePrivateMeeting("dona-1", "reuniao-1");

    expect(sequencia[0]).toBe("update");
    expect(atualizacoes[0].tabela).toBe(schema.meetings);
    expect(atualizacoes[0].valores).toMatchObject({ status: "deleted" });
    expect(typeof atualizacoes[0].valores.updatedAt).toBe("number");
    // id E owner_id, em AND: `or` marcaria 'deleted' toda reunião da dona
    expect(predicadoDe(atualizacoes[0])).toEqual(REUNIAO_DA_DONA);
    // e a linha da reunião só sai por último, depois dos derivados (11: os oito
    // derivados da IA, com as traduções do resumo da H11, as participantes da
    // R1b, a gravação cujo arquivo saiu e a reunião; sem partes, não há DELETE
    // de partes)
    expect(sequencia.filter(operacao => operacao === "delete").length).toBe(11);
    expect(tabelasApagadas().at(-1)).toBe(schema.meetings);
  });

  it("a reunião marcada na agenda (H16a) fica e só perde o ponteiro: UPDATE com owner_id E meeting_id, antes de a linha da reunião sair", async () => {
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    const naAgenda = atualizacoes.filter(operacao => operacao.tabela === schema.agendaReunioes);
    expect(naAgenda).toHaveLength(1);
    expect(naAgenda[0].valores).toMatchObject({ meetingId: null });
    expect(typeof naAgenda[0].valores.updatedAt).toBe("number");
    // `or` soltaria todas as reuniões da agenda da dona, ou a de outra dona com a mesma gravação.
    expect(predicadoDe(naAgenda[0])).toEqual({ sql: "(`agenda_reunioes`.`owner_id` = ? and `agenda_reunioes`.`meeting_id` = ?)", params: ["dona-1", "reuniao-1"] });
    // A agenda não é apagada: nenhum DELETE nela.
    expect(tabelasApagadas()).not.toContain(schema.agendaReunioes);
    // O ponteiro sai antes da linha da reunião, a última a sair.
    expect(sequencia.slice(-2)).toEqual(["update", "delete"]);
  });

  it("os avisos da reunião no sino (H15) saem com ela: só os do gravador, da conta da dona, pelo link da reunião, pela chave, antes de soltar a agenda", async () => {
    tabelas.set(schema.users, [{ id: 7, openId: "dona-1" }]);
    tabelas.set(schema.platformNotifications, [{ id: 41 }]);
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    expect(leituras.find(operacao => operacao.tabela === schema.users)?.params).toEqual(["dona-1"]);
    // Achados numa leitura sem trava e apagados pela chave: o DELETE pela conta
    // travava o intervalo dela no índice e o vão até a vizinha (revisão do
    // pacote do match, 20/11; server/lembretes.ts, apagarAvisosDoEndereco).
    expect(leituras.filter(operacao => operacao.tabela === schema.platformNotifications).map(predicadoDe)).toEqual([{
      sql: "(`platform_notifications`.`userId` = ? and `platform_notifications`.`type` in (?, ?) and `platform_notifications`.`actionUrl` = ?)",
      params: [7, "lembrete", "reuniao_pronta", "/meetings/reuniao-1"],
    }]);
    const avisos = delecoes.filter(operacao => operacao.tabela === schema.platformNotifications);
    expect(avisos.map(predicadoDe)).toEqual([{ sql: "`platform_notifications`.`id` = ?", params: [41] }]);
    // Os avisos, o ponteiro da agenda e, por último, a reunião.
    expect(sequencia.slice(-3)).toEqual(["delete", "update", "delete"]);
    expect(tabelasApagadas().at(-1)).toBe(schema.meetings);
  });

  it("os avisos (H15) e o ponteiro da agenda (H16a) saem antes do expurgo do bucket: a exclusão que para no meio dele não deixa no sino o aviso da reunião excluída", async () => {
    // O expurgo é a parte longa (4 a 5 chamadas ao B2 por áudio): um deploy
    // (SIGTERM) ou o banco que cai no meio dele corta a exclusão. Aqui o banco
    // cai na primeira escrita depois do bucket, a da linha do áudio que saiu.
    tabelas.set(schema.users, [{ id: 7, openId: "dona-1" }]);
    tabelas.set(schema.platformNotifications, [{ id: 41 }]);
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    const queda = quedaDoBanco();
    deleteQueFalha = ordem => (delecoes[ordem].tabela === schema.meetingRecordings ? queda : null);

    await expect(servico.deletePrivateMeeting("dona-1", "reuniao-1")).rejects.toBe(queda);

    // A reunião ficou 'deleted', fora da lista: a dona não a exclui de novo, e
    // nada retoma o aviso (a varredura só retoma o áudio). Ele já tinha saído,
    // e o ponteiro da agenda também.
    expect(tabelasApagadas()).not.toContain(schema.meetings);
    expect(delecoes.filter(operacao => operacao.tabela === schema.platformNotifications)).toHaveLength(1);
    expect(atualizacoes.filter(operacao => operacao.tabela === schema.agendaReunioes)).toHaveLength(1);
    // A k-ésima escrita de um tipo em `sequencia` é a k-ésima da lista dele.
    const posicao = (efeito: "delete" | "update", operacoes: Operacao[], tabela: unknown) =>
      sequencia.flatMap((feito, indice) => (feito === efeito ? [indice] : []))[operacoes.findIndex(operacao => operacao.tabela === tabela)];
    const bucket = sequencia.indexOf("bucket");
    expect(posicao("delete", delecoes, schema.platformNotifications)).toBeLessThan(bucket);
    expect(posicao("update", atualizacoes, schema.agendaReunioes)).toBeLessThan(bucket);
    // E depois do DELETE do resumo, não antes: ele espera o registrarFalha em
    // curso (server/fila-do-resumo.ts), e o aviso que esse gravar sai junto.
    expect(posicao("delete", delecoes, schema.platformNotifications)).toBeGreaterThan(posicao("delete", delecoes, schema.meetingSummaries));
  });

  it("reunião de outra dona não apaga aviso nenhum", async () => {
    tabelas.set(schema.users, [{ id: 7, openId: "dona-1" }]);
    tabelas.set(schema.meetings, []);
    await servico.deletePrivateMeeting("dona-2", "reuniao-1");
    expect(delecoes.filter(operacao => operacao.tabela === schema.platformNotifications)).toHaveLength(0);
  });

  it("reunião de outra dona não solta nada da agenda", async () => {
    tabelas.set(schema.meetings, []);
    await servico.deletePrivateMeeting("dona-2", "reuniao-1");
    expect(atualizacoes.filter(operacao => operacao.tabela === schema.agendaReunioes)).toHaveLength(0);
  });

  it("falha no bucket não impede a reunião de ser excluída, mas a linha da gravação FICA, vencida, como ponteiro para a varredura", async () => {
    tabelas.set(schema.meetingRecordings, [gravacaoCom(AGORA + 1000)]);
    apagarAudio.mockRejectedValueOnce(new Error("bucket fora do ar"));
    const antes = Date.now();
    await expect(servico.deletePrivateMeeting("dona-1", "reuniao-1")).resolves.toBe(true);
    expect(tabelasApagadas()).toContain(schema.meetings);
    expect(tabelasApagadas()).not.toContain(schema.meetingRecordings);
    const ponteiro = atualizacoes.find(operacao => operacao.tabela === schema.meetingRecordings);
    expect(predicadoDe(ponteiro!)).toEqual({ sql: "(`meeting_recordings`.`owner_id` = ? and `meeting_recordings`.`id` in (?))", params: ["dona-1", "grav-1"] });
    expect(Number(ponteiro!.valores.expiresAt)).toBeGreaterThanOrEqual(antes);
    expect(Number(ponteiro!.valores.expiresAt)).toBeLessThanOrEqual(Date.now());
  });

  it("reunião de outra dona não apaga nada", async () => {
    tabelas.set(schema.meetings, []);
    expect(await servico.deletePrivateMeeting("dona-2", "reuniao-1")).toBe(false);
    expect(apagarAudio).not.toHaveBeenCalled();
    expect(storageDelete).not.toHaveBeenCalled();
    expect(tabelasApagadas()).toHaveLength(0);
  });

  it("as próximas ações (H5a) ficam com a dona e se soltam ANTES de qualquer delete: o nome da voz vira texto, e reunião, item e trecho saem", async () => {
    tabelas.set(schema.meetings, [{ ...REUNIAO, speakerNames: { F2: "Carla" } }]);
    tabelas.set(schema.proximasAcoes, [{ id: "acao-1", texto: "{F2} envia a proposta", detalhe: null, responsavel: "{F2}", itemId: "item-1" }]);
    await servico.deletePrivateMeeting("dona-1", "reuniao-1");
    const soltura = atualizacoes.filter(operacao => operacao.tabela === schema.proximasAcoes);
    expect(soltura).toHaveLength(1);
    expect(soltura[0].valores).toEqual({
      texto: "Carla envia a proposta", detalhe: null, responsavel: "Carla", itemId: null, meetingId: null, trecho: null, updatedAt: expect.any(Number),
    });
    expect(predicadoDe(soltura[0])).toEqual({ sql: "(`proximas_acoes`.`id` = ? and `proximas_acoes`.`owner_id` = ?)", params: ["acao-1", "dona-1"] });
    // A ação nunca é apagada, e a soltura vem logo depois da marca 'deleted', antes dos derivados.
    expect(tabelasApagadas()).not.toContain(schema.proximasAcoes);
    expect(sequencia.slice(0, 3)).toEqual(["update", "update", "delete"]);
    expect(atualizacoes[1].tabela).toBe(schema.proximasAcoes);
  });
});
