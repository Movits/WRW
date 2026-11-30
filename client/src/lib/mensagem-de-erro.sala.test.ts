import { afterEach, describe, expect, it } from "vitest";
import i18n, { CODIGOS } from "@/i18n";
import { RECUSAS_DA_SALA } from "@shared/sala-de-video";
import { mensagemDeErroParaTela } from "./mensagem-de-erro";

/**
 * As recusas da sala de vídeo saem do servidor como CÓDIGO
 * (shared/sala-de-video.ts, V1), e a tela as traduz (V2). Com o i18n de verdade
 * e nos 10 idiomas: cada código tem a frase dele, nunca a chave nem o código cru.
 */
const t = (chave: string, opcoes?: Record<string, unknown>) => i18n.t(chave, opcoes);
const doServidor = (codigo: string) => ({ message: codigo, data: { code: "PRECONDITION_FAILED" } });

afterEach(async () => { await i18n.changeLanguage("pt-BR"); });

describe("as recusas da sala viram frase traduzida", () => {
  it.each(CODIGOS)("em %s, cada código tem a frase dele", async idioma => {
    await i18n.changeLanguage(idioma);
    const codigos = Object.values(RECUSAS_DA_SALA);
    const frases = new Set<string>();
    for (const codigo of codigos) {
      const frase = mensagemDeErroParaTela(doServidor(codigo), t);
      expect(frase, codigo).not.toContain("SALA_");
      expect(frase, codigo).not.toMatch(/^salaDeVideo\./);
      frases.add(frase);
    }
    expect(frases.size).toBe(codigos.length);
  });

  it("em português, as frases dizem o que fazer e usam o vocabulário do time", () => {
    expect(mensagemDeErroParaTela(doServidor(RECUSAS_DA_SALA.salaCheia), t)).toBe("A sala está cheia. Tente de novo quando alguém sair.");
    expect(mensagemDeErroParaTela(doServidor(RECUSAS_DA_SALA.soPrataOuAcima), t)).toBe("Só contas Prata ou acima abrem salas de vídeo.");
  });
});
