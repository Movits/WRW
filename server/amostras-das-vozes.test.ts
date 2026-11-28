import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * As amostras das vozes já rotuladas (a continuidade das vozes entre as partes
 * da reunião). Não fala com a internet nem com o bucket: o fetch e as
 * dependências do corte são trocados.
 */
const ambiente = vi.hoisted(() => ({ ENV: { llmApiKey: "chave-de-teste-que-nunca-sai-daqui" } }));
vi.mock("./_core/env", () => ambiente);

const { argumentosDaParteEmMp3 } = await import("./conversao-do-audio");
const { cortarAmostrasDasVozes } = await import("./amostras-das-vozes");
const {
  AMOSTRAS_DE_VOZ_POR_PARTE, contextoParaAProxima, escolherAmostrasDasVozes, promptDaFatia, TEXTO_DA_AMOSTRA_DA_VOZ, TEXTO_DO_TRECHO_COM_AMOSTRA,
  textoDaAmostraDaVoz, transcreverFatia,
} = await import("./transcricao-de-fatia");

type Seg = { inicio: number; fim: number; falante: string; texto: string; lacuna?: true };
const fala = (inicio: number, fim: number, falante: string): Seg => ({ inicio, fim, falante, texto: "fala" });

describe("a escolha da amostra de cada voz", () => {
  it("é a fala mais longa da voz, sem ninguém por cima, sem o primeiro meio segundo, com até 10 s e o tempo contado da parte", () => {
    const parte = { seq: 2, inicioSegundos: 1200 };
    const amostras = escolherAmostrasDasVozes([
      fala(1200, 1206, "F1"),
      fala(1210, 1240, "F1"), // a mais longa do F1
      fala(1241, 1248, "F2"),
      fala(1250, 1290, "F2"), // a mais longa do F2, mas o F3 fala por cima
      fala(1270, 1272, "F3"),
    ], parte, []);
    expect(amostras).toEqual([
      { rotulo: "F1", seq: 2, inicio: 10.5, duracao: 10 },
      { rotulo: "F2", seq: 2, inicio: 41.5, duracao: 6.5 },
    ]);
  });

  it("a fala curta (menos de 5 s), a lacuna, o rótulo inválido, a voz que já tem amostra e a da dona não dão amostra", () => {
    const amostras = escolherAmostrasDasVozes([
      fala(0, 4.9, "F3"),
      { inicio: 10, fim: 60, falante: "", texto: "", lacuna: true },
      fala(100, 120, "Helena"),
      fala(130, 150, "F2"),
      fala(160, 180, "F1"),
    ], { seq: 0, inicioSegundos: 0 }, [{ rotulo: "F2", seq: 0, inicio: 1, duracao: 9 }], ["F1"]);
    expect(amostras).toEqual([]);
  });

  it(`vão no máximo ${AMOSTRAS_DE_VOZ_POR_PARTE} vozes, contando as que já tinham`, () => {
    const jaTem = Array.from({ length: AMOSTRAS_DE_VOZ_POR_PARTE - 1 }, (_, i) => ({ rotulo: `F${i + 1}`, seq: 0, inicio: 0, duracao: 10 }));
    const amostras = escolherAmostrasDasVozes([fala(0, 10, "F9"), fala(20, 30, "F8")], { seq: 1, inicioSegundos: 0 }, jaTem);
    expect(amostras.map(a => a.rotulo)).toEqual(["F8"]);
  });

  it("o contexto guarda a amostra já escolhida e soma as vozes novas; sem a parte, só leva adiante as de antes", () => {
    const anterior = contextoParaAProxima([fala(0, 20, "F1")], undefined, { seq: 0, inicioSegundos: 0 });
    expect(anterior.amostras).toEqual([{ rotulo: "F1", seq: 0, inicio: 0.5, duracao: 10 }]);
    const seguinte = contextoParaAProxima([fala(600, 640, "F1"), fala(650, 660, "F2")], anterior, { seq: 1, inicioSegundos: 600 });
    expect(seguinte.amostras).toEqual([{ rotulo: "F1", seq: 0, inicio: 0.5, duracao: 10 }, { rotulo: "F2", seq: 1, inicio: 50.5, duracao: 9.5 }]);
    expect(contextoParaAProxima([fala(700, 720, "F3")], seguinte).amostras).toEqual(seguinte.amostras);
    // Contexto sem amostra fica sem a chave, como o de antes.
    expect(contextoParaAProxima([fala(0, 2, "F1")])).not.toHaveProperty("amostras");
  });

  it("com a amostra da dona, o rótulo dela não leva amostra de voz", () => {
    const ctx = contextoParaAProxima([fala(0, 20, "F1"), fala(30, 50, "F2")], { falantes: ["F1"], ultimasFalas: [], amostras: [{ rotulo: "F1", seq: 0, inicio: 0, duracao: 10 }] }, {
      seq: 1, inicioSegundos: 0, semAmostra: ["F1"],
    });
    expect(ctx.amostras?.map(a => a.rotulo)).toEqual(["F2"]);
  });
});

describe("o prompt com as amostras", () => {
  it("diz quais rótulos têm amostra e pede a comparação pelo som; sem amostra, nada muda", () => {
    const comAmostras = promptDaFatia({ idioma: "pt-BR", duracaoSegundos: 600, anterior: { falantes: ["F1", "F2"], ultimasFalas: [] }, amostrasDasVozes: ["F1", "F2"] });
    expect(comAmostras).toContain('Antes do trecho vão AMOSTRAS de vozes já identificadas nos trechos anteriores, cada uma com o rótulo dela ("F1", "F2")');
    expect(comAmostras).toContain("pelo som");
    expect(comAmostras).toContain("Vozes já identificadas: F1, F2");
    expect(promptDaFatia({ idioma: "pt-BR", duracaoSegundos: 600 })).not.toContain("AMOSTRAS");
  });
});

describe("o pedido com as amostras", () => {
  let fetchOriginal: typeof globalThis.fetch;
  let pedidos: Array<Record<string, any>> = [];
  beforeEach(() => {
    fetchOriginal = globalThis.fetch;
    pedidos = [];
    vi.stubEnv("LLM_AUDIO_MODEL", "gemini-3.5-flash");
    globalThis.fetch = (async (_entrada: RequestInfo | URL, init?: RequestInit) => {
      pedidos.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"segmentos":[]}' }] } }] }), { status: 200 });
    }) as typeof globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = fetchOriginal;
    vi.unstubAllEnvs();
  });

  it("a amostra da dona vem primeiro, depois a de cada voz com o rótulo dela, e o trecho por último", async () => {
    await transcreverFatia({
      audio: Buffer.from("trecho"), mimeType: "audio/mpeg", idioma: "pt-BR", inicioSegundos: 600, duracaoSegundos: 600, ultimaTentativa: false,
      anterior: { falantes: ["F1", "F2", "F3"], ultimasFalas: [] },
      amostraDaVoz: { audio: Buffer.from("dona"), mimeType: "audio/webm" },
      amostrasDasVozes: [{ rotulo: "F2", audio: Buffer.from("voz-2"), mimeType: "audio/mpeg" }, { rotulo: "F3", audio: Buffer.from("voz-3"), mimeType: "audio/mpeg" }],
    });
    const partes = pedidos[0].contents[0].parts;
    expect(partes.slice(1)).toEqual([
      { text: TEXTO_DA_AMOSTRA_DA_VOZ },
      { inline_data: { mime_type: "audio/webm", data: Buffer.from("dona").toString("base64") } },
      { text: textoDaAmostraDaVoz("F2") },
      { inline_data: { mime_type: "audio/mp3", data: Buffer.from("voz-2").toString("base64") } },
      { text: textoDaAmostraDaVoz("F3") },
      { inline_data: { mime_type: "audio/mp3", data: Buffer.from("voz-3").toString("base64") } },
      { text: TEXTO_DO_TRECHO_COM_AMOSTRA },
      { inline_data: { mime_type: "audio/mp3", data: Buffer.from("trecho").toString("base64") } },
    ]);
    expect(partes[0].text).toContain('("F2", "F3")');
  });
});

describe("o corte das amostras", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const partes = new Map([[0, { storageKey: "p0", mimeType: "audio/webm" }], [1, { storageKey: "p1", mimeType: "audio/mpeg" }]]);

  it("lê cada parte uma vez, corta cada trecho com uma vaga de ffmpeg e solta a vaga", async () => {
    const ler = vi.fn(async (chave: string) => Buffer.from(chave));
    const cortar = vi.fn(async (bytes: Buffer, _tipo: string, segundos: number, o: { inicioSegundos: number }) => Buffer.from(`${bytes}@${o.inicioSegundos}+${segundos}`));
    const soltar = vi.fn();
    const amostras = await cortarAmostrasDasVozes([
      { rotulo: "F1", seq: 0, inicio: 1.5, duracao: 10 },
      { rotulo: "F2", seq: 0, inicio: 30, duracao: 8 },
      { rotulo: "F3", seq: 1, inicio: 5, duracao: 10 },
    ], partes, { ler, cortar, vaga: async () => soltar });
    expect(ler.mock.calls.map(c => c[0])).toEqual(["p0", "p1"]);
    expect(cortar.mock.calls[0][1]).toBe("audio/webm");
    expect(amostras.map(a => [a.rotulo, String(a.audio), a.mimeType])).toEqual([
      ["F1", "p0@1.5+10", "audio/mpeg"], ["F2", "p0@30+8", "audio/mpeg"], ["F3", "p1@5+10", "audio/mpeg"],
    ]);
    expect(soltar).toHaveBeenCalledTimes(3);
  });

  it("a parte que não se lê, o corte que falha e a parte que sumiu viram amostra a menos, nunca erro", async () => {
    const amostras = await cortarAmostrasDasVozes([
      { rotulo: "F1", seq: 0, inicio: 0, duracao: 10 },
      { rotulo: "F2", seq: 1, inicio: 0, duracao: 10 },
      { rotulo: "F3", seq: 1, inicio: 20, duracao: 10 },
      { rotulo: "F4", seq: 7, inicio: 0, duracao: 10 },
    ], partes, {
      ler: async chave => { if (chave === "p0") throw new Error("bucket fora"); return Buffer.from(chave); },
      cortar: async (_b, _t, _s, o) => { if (o.inicioSegundos === 0) throw new Error("ffmpeg saiu com 1"); return Buffer.from("ok"); },
      vaga: async () => () => {},
    });
    expect(amostras.map(a => a.rotulo)).toEqual(["F3"]);
  });

  it("sem vaga de ffmpeg, para de cortar e segue com as que já tem", async () => {
    let vagas = 1;
    const amostras = await cortarAmostrasDasVozes([
      { rotulo: "F1", seq: 1, inicio: 0, duracao: 10 },
      { rotulo: "F2", seq: 1, inicio: 20, duracao: 10 },
    ], partes, { ler: async () => Buffer.from("a"), cortar: async () => Buffer.from("ok"), vaga: async () => (vagas-- > 0 ? () => {} : null) });
    expect(amostras.map(a => a.rotulo)).toEqual(["F1"]);
  });

  it("o ffmpeg do corte procura o início antes de ler o arquivo, e sem início o comando é o de sempre", () => {
    const comInicio = argumentosDaParteEmMp3("/tmp/p.mp3", 10, 41.5);
    expect(comInicio.indexOf("-ss")).toBeLessThan(comInicio.indexOf("-i"));
    expect(comInicio[comInicio.indexOf("-ss") + 1]).toBe("41.5");
    expect(comInicio[comInicio.indexOf("-t") + 1]).toBe("10");
    expect(argumentosDaParteEmMp3("/tmp/p.mp3", 600)).not.toContain("-ss");
  });
});
