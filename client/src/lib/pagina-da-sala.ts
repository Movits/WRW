import { ehPaginaDaSala } from "@shared/rotas";

/**
 * A página da sala de vídeo tem cabeçalhos só dela: a CSP que aceita o código do
 * Daily e a câmera liberada (server/_core/cabecalhos-de-seguranca.ts). O
 * navegador os lê uma vez, ao carregar a página, e navegar por dentro do app não
 * os troca. Por isso:
 *
 * - quem chega a /sala/{id} por um link do app precisa recarregar a página, ou
 *   o navegador barra a câmera e a chamada;
 * - quem sai dela recarrega também, para o resto do site voltar à política de
 *   sempre, em vez de herdar a da sala.
 *
 * Quem recarrega é components/GuardaDaPaginaDaSala.tsx.
 */

/**
 * Esta carga foi a da página da sala? Lido uma vez, quando o app sobe: a guarda
 * faz parte do pacote principal, então isto roda antes de qualquer navegação.
 */
export const CARREGADA_COMO_SALA: boolean = typeof window !== "undefined" && ehPaginaDaSala(window.location.pathname);

export type AcaoDaPagina =
  /** A carga e a tela combinam. */
  | "mostrar"
  | "recarregar"
  /** A sala, com uma gravação ou um envio em curso: recarregar agora os perderia. */
  | "esperar";

/**
 * O que fazer ao chegar a `caminho` (o cru, como ehPaginaDaSala pede). Com a
 * página `ocupada` (a sessão de lib/sessao-ocupada.ts ou, na saída, uma
 * mutação), entrar na sala espera, e sair dela não recarrega: a política da
 * sala segue até a próxima carga, o que não quebra nada (ela só aceita a mais o
 * código do Daily e a câmera).
 */
export function acaoDaPagina(caminho: string, carregadaComoSala: boolean, ocupada: boolean): AcaoDaPagina {
  const daSala = ehPaginaDaSala(caminho);
  if (daSala === carregadaComoSala) return "mostrar";
  if (!ocupada) return "recarregar";
  return daSala ? "esperar" : "mostrar";
}

/** Separada para o teste trocar: o jsdom não navega. */
export function recarregarPagina() {
  window.location.reload();
}
