import { describe, expect, it } from "vitest";
import { VERSOES_DO_AVISO_DA_SALA, versaoVigenteDoAvisoDaSala } from "@shared/aviso-da-sala";
import { TEXTO_POR_VERSAO, textoDoAvisoDaSala } from "./texto-do-aviso-da-sala";

/**
 * Versão e texto do aviso da sala entram juntos. Uma versão sem texto liberaria
 * no servidor uma entrada que a tela não consegue mostrar, e um texto sem
 * versão poderia aparecer sem ter sido aprovado.
 */
const t = (chave: string) => `[${chave}]`;

describe("o texto do aviso da sala", () => {
  it("cada versão tem o seu texto, e não sobra texto sem versão", () => {
    expect(Object.keys(TEXTO_POR_VERSAO).sort()).toEqual([...VERSOES_DO_AVISO_DA_SALA].sort());
    for (const versao of VERSOES_DO_AVISO_DA_SALA) {
      expect(textoDoAvisoDaSala(versao, t)).toMatch(/^\[salaDeVideo\./);
      // O tamanho de meeting_room_presences.notice_version.
      expect(versao.length).toBeLessThanOrEqual(16);
    }
  });

  it("sem versão, ou com uma que esta página não conhece, não há o que aceitar", () => {
    expect(textoDoAvisoDaSala(null, t)).toBeNull();
    expect(textoDoAvisoDaSala("versao-que-nao-existe", t)).toBeNull();
    // Até o texto da Cris chegar, é o caso de todo mundo que não é a dona.
    if (!VERSOES_DO_AVISO_DA_SALA.length) expect(textoDoAvisoDaSala(versaoVigenteDoAvisoDaSala(), t)).toBeNull();
  });
});
