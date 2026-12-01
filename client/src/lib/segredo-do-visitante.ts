import { useEffect, useState } from "react";

/**
 * O segredo do link de visitante (V3), que chega depois do `#` em
 * /visitante-da-sala. O navegador não manda essa parte ao servidor nem no
 * Referer, mas ela fica no endereço, e quem lê o endereço da página a veria: um
 * print, o histórico ou o relatório de erros do SDK do Daily. Por isso a página
 * a tira do endereço assim que abre, antes de carregar o SDK.
 *
 * Fica só nesta aba (sessionStorage), para recarregar a página não perder o
 * convite. Sem o armazenamento (janela anônima restrita), fica na memória.
 */
const CHAVE = "mmm.visitanteDaSala";

let naMemoria = "";

/** Lê o segredo do endereço, tira-o de lá e o devolve; sem nada no endereço, o último guardado nesta aba. */
export function pegarSegredoDoVisitante(): string {
  const noEndereco = window.location.hash.slice(1);
  if (!noEndereco) {
    try {
      return sessionStorage.getItem(CHAVE) ?? naMemoria;
    } catch {
      return naMemoria;
    }
  }
  let segredo = noEndereco;
  try {
    segredo = decodeURIComponent(noEndereco);
  } catch {
    // Um % malformado: o segredo fica como veio, e o formato o recusa.
  }
  naMemoria = segredo;
  try {
    sessionStorage.setItem(CHAVE, segredo);
  } catch {
    // Sem armazenamento, vale o da memória.
  }
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return segredo;
}

/** O segredo desta aba. Abrir outro link na mesma aba só muda o `#`, sem recarregar: o novo toma o lugar. */
export function useSegredoDoVisitante(): string {
  const [segredo, setSegredo] = useState(pegarSegredoDoVisitante);
  useEffect(() => {
    const aoMudar = () => setSegredo(pegarSegredoDoVisitante());
    window.addEventListener("hashchange", aoMudar);
    return () => window.removeEventListener("hashchange", aoMudar);
  }, []);
  return segredo;
}
