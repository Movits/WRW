import { describe, expect, it } from "vitest";
import { matchRoute, Router } from "wouter";
import { renderHook } from "@testing-library/react";
import { createElement } from "react";
import { useRouter } from "wouter";
import { ehPaginaDaSala, rotaDaSala, ROTA_DA_SALA } from "@shared/rotas";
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

  it("responde igual ao wouter com a rota do App, em todo caminho parecido", () => {
    const { result } = renderHook(() => useRouter(), { wrapper: ({ children }) => createElement(Router, null, children) });
    const doWouter = (caminho: string) => matchRoute(result.current.parser, `${ROTA_DA_SALA}/:id`, caminho)[0];
    const caminhos = [
      `/sala/${ID}`, `/sala/${ID}/`, `/SALA/${ID}`, `/Sala/${ID}/`, "/sala/a%2Fb", "/sala/x",
      "/sala", "/sala/", "/sala//", `/sala/${ID}//`, `/sala/${ID}/outra`, `/salas/${ID}`, `/sala-de-video/${ID}`, `/x/sala/${ID}`, "/", "/meetings",
    ];
    for (const caminho of caminhos) expect(ehPaginaDaSala(caminho), caminho).toBe(doWouter(caminho));
    expect(caminhos.filter(ehPaginaDaSala)).toHaveLength(6);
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
