import { describe, expect, it } from "vitest";
import { useRoute } from "wouter";
import { renderHook } from "@testing-library/react";
import { ehPaginaDaSala, rotaDaSala, rotaDoVisitanteDaSala, ROTA_DA_SALA, ROTA_DO_VISITANTE_DA_SALA } from "@shared/rotas";
import { acaoDaPagina } from "./pagina-da-sala";

/**
 * A página da sala (V2): que caminhos são dela e quando a página recarrega. O
 * servidor escolhe os cabeçalhos pela mesma ehPaginaDaSala
 * (server/cabecalhos-de-seguranca.test.ts).
 */

const ID = "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";

describe("que caminho é da sala", () => {
  it("o endereço que o app monta é", () => {
    expect(rotaDaSala(ID)).toBe(`${ROTA_DA_SALA}/${ID}`);
    expect(ehPaginaDaSala(rotaDaSala(ID))).toBe(true);
    // Um id estranho vai codificado e não escapa do caminho.
    expect(rotaDaSala("a/b")).toBe("/sala/a%2Fb");
    expect(ehPaginaDaSala(rotaDaSala("a/b"))).toBe(true);
  });

  it("o do visitante também, com o segredo só depois do #", () => {
    const endereco = new URL(rotaDoVisitanteDaSala("A".repeat(32)), "https://wrwglobal.org");
    expect(endereco.pathname).toBe(ROTA_DO_VISITANTE_DA_SALA);
    expect(endereco.search).toBe("");
    expect(endereco.hash).toBe(`#${"A".repeat(32)}`);
    expect(ehPaginaDaSala(endereco.pathname)).toBe(true);
  });

  it("responde igual ao wouter com as duas rotas do App, em todo caminho parecido", () => {
    // Pelo endereço de verdade: a decodificação do wouter entra na conta.
    const doWouter = (caminho: string) => {
      window.history.replaceState(null, "", caminho);
      expect(window.location.pathname).toBe(caminho);
      const { result, unmount } = renderHook(() => [useRoute(`${ROTA_DA_SALA}/:id`)[0], useRoute(ROTA_DO_VISITANTE_DA_SALA)[0]]);
      const casou = result.current.includes(true);
      unmount();
      return casou;
    };
    const caminhos = [
      `/sala/${ID}`, `/sala/${ID}/`, `/SALA/${ID}`, `/Sala/${ID}/`, "/sala/a%2Fb", "/sala/x",
      "/sala", "/sala/", "/sala//", `/sala/${ID}//`, `/sala/${ID}/outra`, `/salas/${ID}`, `/sala-de-video/${ID}`, `/x/sala/${ID}`, "/", "/meetings",
      // Codificados: o wouter decodifica uma vez, e nunca o %2F; o malformado fica como veio.
      "/%73ala/x", "/s%61la/x/", "/sala/%E0%A4%A", "/%2573ala/x", "/sala%2Fx", "/%73ala/%E0%A4%A",
      "/visitante-da-sala", "/visitante-da-sala/", "/Visitante-Da-Sala", "/%76isitante-da-sala",
      "/visitante-da-sala//", "/visitante-da-sala/x", "/visitante-da-sala2", "/x/visitante-da-sala", "/%2576isitante-da-sala",
    ];
    for (const caminho of caminhos) expect(ehPaginaDaSala(caminho), caminho).toBe(doWouter(caminho));
    window.history.replaceState(null, "", "/");
    expect(caminhos.filter(ehPaginaDaSala)).toHaveLength(13);
  });
});

describe("recarregar ou não", () => {
  it("a carga que combina com a tela só mostra, com a sessão ocupada ou não", () => {
    for (const ocupada of [true, false]) {
      expect(acaoDaPagina(`/sala/${ID}`, true, ocupada)).toBe("mostrar");
      expect(acaoDaPagina("/meetings", false, ocupada)).toBe("mostrar");
    }
  });

  it("com a sessão livre, entrar na sala e sair dela recarregam", () => {
    expect(acaoDaPagina(`/sala/${ID}`, false, false)).toBe("recarregar");
    expect(acaoDaPagina("/meetings", true, false)).toBe("recarregar");
  });

  it("com uma gravação ou um envio em curso, entrar espera e sair não recarrega", () => {
    expect(acaoDaPagina(`/sala/${ID}`, false, true)).toBe("esperar");
    expect(acaoDaPagina("/meetings", true, true)).toBe("mostrar");
  });
});
