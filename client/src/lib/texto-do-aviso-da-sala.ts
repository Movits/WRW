type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

/**
 * O texto de cada versão do aviso da sala (shared/aviso-da-sala.ts), nos 10
 * idiomas. Está vazio até o texto da Cris chegar, e o teste ao lado exige um
 * texto para cada versão, e nenhum a mais: versão e texto entram juntos.
 * Cada valor chama t() com a chave literal, para server/i18n-chaves-usadas.test.ts
 * conferir que ela existe.
 */
export const TEXTO_POR_VERSAO: Readonly<Record<string, (t: Traduzir) => string>> = {};

/** O texto a mostrar, ou null quando não há o que aceitar: aí ninguém entra por essa tela. */
export function textoDoAvisoDaSala(versao: string | null, t: Traduzir): string | null {
  return versao === null ? null : TEXTO_POR_VERSAO[versao]?.(t) ?? null;
}
