import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rotaDoVisitanteDaSala, ROTA_DO_VISITANTE_DA_SALA } from "@shared/rotas";

/**
 * O segredo do link de visitante (V3): sai do endereço assim que a página abre,
 * sobrevive a recarregar nesta aba, e o link novo toma o lugar do antigo.
 */

const A = "A".repeat(32);
const B = "B".repeat(32);

/** Como uma carga nova da página: a memória do módulo começa vazia. */
async function carregar() {
  vi.resetModules();
  return import("./segredo-do-visitante");
}

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("o segredo do link de visitante", () => {
  it("sai do endereço, com a busca e o estado do histórico mantidos, sem criar uma página a mais no voltar", async () => {
    window.history.replaceState({ x: 1 }, "", `${ROTA_DO_VISITANTE_DA_SALA}?lang=es#${A}`);
    const paginas = window.history.length;
    const { pegarSegredoDoVisitante } = await carregar();
    expect(pegarSegredoDoVisitante()).toBe(A);
    expect(window.location.href).not.toContain(A);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(`${ROTA_DO_VISITANTE_DA_SALA}?lang=es`);
    expect(window.history.state).toEqual({ x: 1 });
    expect(window.history.length).toBe(paginas);
  });

  it("recarregar a página, já sem o segredo no endereço, não perde o convite; sem convite nenhum, é vazio", async () => {
    expect((await carregar()).pegarSegredoDoVisitante()).toBe("");
    window.history.replaceState(null, "", rotaDoVisitanteDaSala(A));
    (await carregar()).pegarSegredoDoVisitante();
    expect((await carregar()).pegarSegredoDoVisitante()).toBe(A);
  });

  it("sem armazenamento no navegador, vale enquanto a página está aberta, e o segredo sai do endereço do mesmo jeito", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("bloqueado"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("bloqueado"); });
    window.history.replaceState(null, "", rotaDoVisitanteDaSala(A));
    const { pegarSegredoDoVisitante } = await carregar();
    expect(pegarSegredoDoVisitante()).toBe(A);
    expect(window.location.hash).toBe("");
    expect(pegarSegredoDoVisitante()).toBe(A);
  });

  it("o % malformado não derruba a página: fica como veio, e o formato o recusa depois", async () => {
    window.history.replaceState(null, "", `${ROTA_DO_VISITANTE_DA_SALA}#%E0%A4%A`);
    expect((await carregar()).pegarSegredoDoVisitante()).toBe("%E0%A4%A");
  });

  it("outro link aberto na mesma aba (só o # muda) toma o lugar do primeiro e também sai do endereço", async () => {
    window.history.replaceState(null, "", rotaDoVisitanteDaSala(A));
    const { useSegredoDoVisitante } = await carregar();
    const { result } = renderHook(() => useSegredoDoVisitante());
    expect(result.current).toBe(A);
    window.history.replaceState(null, "", rotaDoVisitanteDaSala(B));
    act(() => { window.dispatchEvent(new Event("hashchange")); });
    expect(result.current).toBe(B);
    expect(window.location.href).not.toContain(B);
  });
});
