import { describe, expect, it, vi } from "vitest";

process.env.JWT_SECRET ??= "jwt-secret-somente-para-testes";

const {
  comPrazo, destinatariasDoPedido, hashDoEmail, jaContaNaJanela, juncaoApagouUmResumo, linkDaReuniao, PRAZO_DA_RESEND_MS, reenvioQueCabe, reuniaoSemGravacao,
  separarPeloQueJaHa,
} = await import("./resumo-por-email");
type LinhaQueNaoSaiu = import("./resumo-por-email").LinhaQueNaoSaiu;
const {
  DESTINATARIAS_POR_ENVIO_MAX,
  EMAILS_DIGITADOS_POR_ENVIO_MAX,
  JANELA_DOS_TETOS_MS,
  MENSAGEM_RESUMO_POR_EMAIL_DEMAIS,
  MENSAGEM_RESUMO_POR_EMAIL_EMAIL_INVALIDO,
  MENSAGEM_RESUMO_POR_EMAIL_FORA_DA_AGENDA,
  MENSAGEM_RESUMO_POR_EMAIL_SEM_DESTINATARIA,
  MENSAGEM_RESUMO_POR_EMAIL_SEM_EMAIL_DA_DONA,
  PENDENTE_PRESO_MS,
  TENTATIVAS_POR_EMAIL_MAX,
} = await import("@shared/resumo-por-email");

/**
 * Quem recebe o resumo por e-mail (H22), sem banco: a regra que junta a dona,
 * as participantes da agenda e os e-mails digitados. O banco, a Resend dublada,
 * os tetos e a auditoria estão em resumo-por-email.integracao.test.ts.
 */

const AGENDA = ["Ana@Exemplo.invalid", "caio@exemplo.invalid"];
const contexto = { emailDaDona: "glenda@exemplo.invalid", daAgenda: AGENDA };
const pedido = (extra: Partial<{ paraMim: boolean; participantes: string[]; outros: string[] }> = {}) => ({
  paraMim: false, participantes: [] as string[], outros: [] as string[], ...extra,
});
const recusa = (funcao: () => unknown) => {
  try {
    funcao();
  } catch (erro) {
    return erro as { code?: string; message?: string };
  }
  throw new Error("era para recusar");
};

describe("destinatariasDoPedido", () => {
  it("a dona pelo e-mail da conta, a participante com a grafia da agenda, o digitado aparado", () => {
    expect(destinatariasDoPedido(pedido({ paraMim: true, participantes: ["ana@exemplo.INVALID"], outros: ["  zeca@exemplo.invalid "] }), contexto)).toEqual([
      { email: "glenda@exemplo.invalid", origem: "dona" },
      { email: "Ana@Exemplo.invalid", origem: "participante" },
      { email: "zeca@exemplo.invalid", origem: "digitado" },
    ]);
  });

  it("ninguém recebe duas vezes: a primeira origem vence, sem diferença de caixa", () => {
    const lista = destinatariasDoPedido(pedido({
      paraMim: true, participantes: ["caio@exemplo.invalid", "CAIO@exemplo.invalid"], outros: ["GLENDA@exemplo.invalid", "Caio@Exemplo.invalid", "zeca@exemplo.invalid", "Zeca@exemplo.invalid"],
    }), contexto);
    expect(lista).toEqual([
      { email: "glenda@exemplo.invalid", origem: "dona" },
      { email: "caio@exemplo.invalid", origem: "participante" },
      { email: "zeca@exemplo.invalid", origem: "digitado" },
    ]);
  });

  it("participante fora da agenda é recusada: a tela não põe e-mail solto pelo caminho das participantes", () => {
    expect(recusa(() => destinatariasDoPedido(pedido({ participantes: ["intrusa@exemplo.invalid"] }), contexto)))
      .toMatchObject({ code: "BAD_REQUEST", message: MENSAGEM_RESUMO_POR_EMAIL_FORA_DA_AGENDA });
  });

  it.each([
    ["sem o @", "zeca.exemplo.invalid"],
    ["com acento", "joão@exemplo.com.br"],
    ["com ponto no fim (o teclado do iPhone)", "ana@exemplo.com."],
    ["com vírgula (dois e-mails num campo)", "a@exemplo.invalid,b@exemplo.invalid"],
    ["com quebra de linha (cabeçalho injetado)", "a@exemplo.invalid\nbcc: b@exemplo.invalid"],
  ])("e-mail digitado inválido (%s): BAD_REQUEST", (_caso, email) => {
    expect(recusa(() => destinatariasDoPedido(pedido({ outros: [email] }), contexto)))
      .toMatchObject({ code: "BAD_REQUEST", message: MENSAGEM_RESUMO_POR_EMAIL_EMAIL_INVALIDO });
  });

  it(`até ${EMAILS_DIGITADOS_POR_ENVIO_MAX} e-mails digitados por envio, contando sem repetir`, () => {
    const dez = Array.from({ length: EMAILS_DIGITADOS_POR_ENVIO_MAX }, (_, i) => `d${i}@exemplo.invalid`);
    expect(destinatariasDoPedido(pedido({ outros: [...dez, dez[0].toUpperCase()] }), contexto)).toHaveLength(EMAILS_DIGITADOS_POR_ENVIO_MAX);
    expect(recusa(() => destinatariasDoPedido(pedido({ outros: [...dez, "mais@exemplo.invalid"] }), contexto)))
      .toMatchObject({ code: "BAD_REQUEST", message: MENSAGEM_RESUMO_POR_EMAIL_DEMAIS });
  });

  it(`até ${DESTINATARIAS_POR_ENVIO_MAX} pessoas por envio, somando as três origens`, () => {
    const agenda = Array.from({ length: DESTINATARIAS_POR_ENVIO_MAX }, (_, i) => `p${i}@exemplo.invalid`);
    expect(destinatariasDoPedido(pedido({ participantes: agenda }), { ...contexto, daAgenda: agenda })).toHaveLength(DESTINATARIAS_POR_ENVIO_MAX);
    expect(recusa(() => destinatariasDoPedido(pedido({ paraMim: true, participantes: agenda }), { ...contexto, daAgenda: agenda })))
      .toMatchObject({ code: "BAD_REQUEST", message: MENSAGEM_RESUMO_POR_EMAIL_DEMAIS });
  });

  it("ninguém escolhido (e campo digitado só com espaços): BAD_REQUEST", () => {
    expect(recusa(() => destinatariasDoPedido(pedido({ outros: ["   "] }), contexto)))
      .toMatchObject({ code: "BAD_REQUEST", message: MENSAGEM_RESUMO_POR_EMAIL_SEM_DESTINATARIA });
  });

  it("'para mim' com a conta sem e-mail: PRECONDITION_FAILED", () => {
    expect(recusa(() => destinatariasDoPedido(pedido({ paraMim: true }), { ...contexto, emailDaDona: null })))
      .toMatchObject({ code: "PRECONDITION_FAILED", message: MENSAGEM_RESUMO_POR_EMAIL_SEM_EMAIL_DA_DONA });
  });
});

describe("comPrazo: a Resend que não responde não prende a dona", () => {
  it("a resposta que chega no prazo vale; a que não chega vira o valor do estouro", async () => {
    vi.useFakeTimers();
    try {
      await expect(comPrazo(Promise.resolve([true]), PRAZO_DA_RESEND_MS, () => [false])).resolves.toEqual([true]);
      const presa = comPrazo(new Promise<boolean[]>(() => {}), PRAZO_DA_RESEND_MS, () => [false]);
      await vi.advanceTimersByTimeAsync(PRAZO_DA_RESEND_MS - 1);
      let resolvida = false;
      void presa.then(() => { resolvida = true; });
      await Promise.resolve();
      expect(resolvida).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(presa).resolves.toEqual([false]);
      // Resolvida no prazo, o relógio sai: nada fica agendado.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("hashDoEmail", () => {
  it("o mesmo hash para o mesmo endereço em qualquer caixa, e nada do endereço nele", () => {
    expect(hashDoEmail(" Ana@Exemplo.invalid ")).toBe(hashDoEmail("ana@exemplo.invalid"));
    expect(hashDoEmail("ana@exemplo.invalid")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDoEmail("ana@exemplo.invalid")).not.toBe(hashDoEmail("bia@exemplo.invalid"));
  });
});

describe("separarPeloQueJaHa: o pedido novo diante do que não saiu nesta reunião", () => {
  const AGORA = 1_800_000_000_000;
  const linha = (extra: Partial<LinhaQueNaoSaiu> & Pick<LinhaQueNaoSaiu, "destinatario">): LinhaQueNaoSaiu => ({
    id: `linha-${extra.destinatario}`, origem: "digitado", idioma: "pt-BR", loteId: "lote-1", status: "falhou", tentativas: 1,
    createdAt: AGORA - 120_000, updatedAt: AGORA - 60_000, ...extra,
  });
  const ana = { email: "Ana@Exemplo.invalid", origem: "participante" as const };
  const bia = { email: "bia@exemplo.invalid", origem: "digitado" as const };

  it("quem tem um e-mail que não saiu o recebe de novo pela mesma linha, sem diferença de caixa; quem não tem ganha linha nova", () => {
    const anterior = linha({ destinatario: "ana@exemplo.invalid" });
    expect(separarPeloQueJaHa([ana, bia], [anterior], AGORA)).toEqual({ novas: [bia], deNovo: [{ destinataria: ana, linha: anterior }], jaSaindo: [] });
  });

  it("a 'pendente' recente está saindo agora: fica de fora; a presa há mais de 5 minutos volta a sair pela mesma linha", () => {
    const saindo = linha({ destinatario: "ana@exemplo.invalid", status: "pendente", updatedAt: AGORA - 60_000 });
    expect(separarPeloQueJaHa([ana], [saindo], AGORA)).toEqual({ novas: [], deNovo: [], jaSaindo: [ana] });
    const presa = linha({ destinatario: "ana@exemplo.invalid", status: "pendente", updatedAt: AGORA - PENDENTE_PRESO_MS - 1 });
    expect(separarPeloQueJaHa([ana], [presa], AGORA).deNovo).toEqual([{ destinataria: ana, linha: presa }]);
  });

  it(`a que já foi tentada ${TENTATIVAS_POR_EMAIL_MAX} vezes não volta: o pedido novo da dona ganha linha nova`, () => {
    const esgotada = linha({ destinatario: "ana@exemplo.invalid", tentativas: TENTATIVAS_POR_EMAIL_MAX });
    expect(separarPeloQueJaHa([ana], [esgotada], AGORA)).toEqual({ novas: [ana], deNovo: [], jaSaindo: [] });
  });

  it("o e-mail da dona para ela mesma e o das outras pessoas são textos diferentes: um não reaproveita o outro", () => {
    const daDona = { email: "glenda@exemplo.invalid", origem: "dona" as const };
    const comoDigitado = linha({ destinatario: "glenda@exemplo.invalid", origem: "digitado" });
    expect(separarPeloQueJaHa([daDona], [comoDigitado], AGORA)).toEqual({ novas: [daDona], deNovo: [], jaSaindo: [] });
    // A participante que antes foi digitada recebe o mesmo texto: reaproveita.
    const digitadaAntes = linha({ destinatario: "ana@exemplo.invalid", origem: "digitado" });
    expect(separarPeloQueJaHa([ana], [digitadaAntes], AGORA).deNovo).toHaveLength(1);
  });
});

// Ressalva da validação da #233 (23/11): o e-mail que volta a sair depois de
// 24 h não contava no teto, porque o teto contava só as linhas nascidas na janela.
describe("jaContaNaJanela e reenvioQueCabe: o que volta a sair e o teto de 24 h", () => {
  const AGORA = 1_800_000_000_000;
  const ANTES = AGORA - JANELA_DOS_TETOS_MS;
  const linha = (id: string, createdAt: number, updatedAt = createdAt) => ({ id, createdAt, updatedAt });

  it("a linha conta se nasceu ou foi tentada nas últimas 24 h; no limite exato, não conta mais", () => {
    expect(jaContaNaJanela(linha("nova", AGORA - 60_000), AGORA)).toBe(true);
    expect(jaContaNaJanela(linha("quase", ANTES + 1), AGORA)).toBe(true);
    expect(jaContaNaJanela(linha("limite", ANTES), AGORA)).toBe(false);
    expect(jaContaNaJanela(linha("velha", ANTES - JANELA_DOS_TETOS_MS), AGORA)).toBe(false);
    // Antiga, mas tentada há pouco: já contou nessa tentativa e não conta de novo.
    expect(jaContaNaJanela(linha("tentada", ANTES - JANELA_DOS_TETOS_MS, AGORA - 60_000), AGORA)).toBe(true);
  });

  it("as que já contam saem sempre, mesmo sem vaga; das outras, saem as que couberem, na ordem recebida", () => {
    const linhas = [linha("velha-1", ANTES - 3), linha("velha-2", ANTES - 2), linha("velha-3", ANTES - 1), linha("de-hoje", AGORA - 60_000)];
    const ids = (vagas: number) => reenvioQueCabe(linhas, vagas, AGORA).map(l => l.id);
    expect(ids(-2)).toEqual(["de-hoje"]);
    expect(ids(0)).toEqual(["de-hoje"]);
    expect(ids(2)).toEqual(["velha-1", "velha-2", "de-hoje"]);
    expect(ids(10)).toEqual(["velha-1", "velha-2", "velha-3", "de-hoje"]);
    expect(reenvioQueCabe(linhas.slice(0, 3), 0, AGORA)).toEqual([]);
  });
});

describe("juncaoApagouUmResumo: a auditoria da junção e o envio automático", () => {
  it("só a auditoria que diz que não havia resumo libera o automático; sem o campo, ou ilegível, conta como sim", () => {
    expect(juncaoApagouUmResumo({ juntadas: ["b"], alvoTinhaResumo: false })).toBe(false);
    expect(juncaoApagouUmResumo({ juntadas: ["b"], alvoTinhaResumo: true })).toBe(true);
    expect(juncaoApagouUmResumo({ juntadas: ["b"] })).toBe(true);
    for (const ilegivel of [null, undefined, "texto", { alvoTinhaResumo: "false" }]) expect(juncaoApagouUmResumo(ilegivel)).toBe(true);
  });
});

/**
 * A junção do Pacote 4c com o 4d: a reunião de documento (H12 e H12b) e a de
 * vídeo do YouTube (H13) não têm gravação. Por ela, o envio liga o link sem o
 * áudio e o e-mail não fala de gravação (resumo-por-email.integracao.test.ts).
 */
describe("reuniaoSemGravacao: a de documento e a de vídeo, pela regra da tela e do link", () => {
  it("o PDF, as fotos de um texto e o vídeo do YouTube não têm gravação", () => {
    expect(reuniaoSemGravacao({ origem: "pdf", sourceUrl: null })).toBe(true);
    expect(reuniaoSemGravacao({ origem: "foto", sourceUrl: null })).toBe(true);
    expect(reuniaoSemGravacao({ origem: "youtube", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })).toBe(true);
  });

  it("a gravada, o arquivo de áudio, a aba e a de antes da origem têm", () => {
    for (const origem of ["gravacao", "arquivo", "aba", null]) expect(reuniaoSemGravacao({ origem, sourceUrl: null }), String(origem)).toBe(false);
  });
});

describe("linkDaReuniao: como o link está, que o texto do e-mail segue (H23)", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  const gravada = { token: TOKEN, senhaDoLink: null, audioDoLink: true, origem: null, sourceUrl: null };

  it("desligado é null; ligado, a senha pelo hash e o áudio só com o true do banco", () => {
    expect(linkDaReuniao({ ...gravada, token: null })).toBeNull();
    expect(linkDaReuniao(gravada)).toEqual({ token: TOKEN, comSenha: false, comAudio: true });
    expect(linkDaReuniao({ ...gravada, senhaDoLink: "hash", audioDoLink: null })).toEqual({ token: TOKEN, comSenha: true, comAudio: false });
  });

  it("sem gravação (documento e vídeo), nunca com o áudio, nem no link antigo, que ficou com o share_audio verdadeiro", () => {
    expect(linkDaReuniao({ ...gravada, origem: "pdf" })).toEqual({ token: TOKEN, comSenha: false, comAudio: false });
    expect(linkDaReuniao({ ...gravada, origem: "foto", senhaDoLink: "hash" })).toEqual({ token: TOKEN, comSenha: true, comAudio: false });
    expect(linkDaReuniao({ ...gravada, origem: "youtube", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })?.comAudio).toBe(false);
  });
});
