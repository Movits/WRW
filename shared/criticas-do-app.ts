/**
 * "Mandar crítica" (pedido da Glenda em 11/11/2026, item U4 da auditoria):
 * quem está logada manda, de qualquer tela, uma crítica ao app, e ela chega à
 * administração com a tela de onde veio, o aparelho e a data.
 *
 * Usado pelo servidor (validação e gravação) e pela tela (limites do campo e a
 * tela de onde a crítica saiu).
 */

/** O texto da crítica, sem os espaços das pontas. */
export const TEXTO_DA_CRITICA_MIN = 3;
export const TEXTO_DA_CRITICA_MAX = 2000;

/** O caminho da tela (ex.: /gravar), sem consulta nem âncora. */
export const TELA_DA_CRITICA_MAX = 200;

/** Quantas críticas a aba do Painel traz por página. */
export const CRITICAS_POR_PAGINA = 30;

/** Teto por conta: quantas críticas cabem numa janela. */
export const CRITICAS_POR_JANELA = 5;
export const JANELA_DAS_CRITICAS_MS = 10 * 60_000;

export const APARELHOS_DA_CRITICA = ["iphone", "android", "computador"] as const;
export type AparelhoDaCritica = (typeof APARELHOS_DA_CRITICA)[number];

/** Os rótulos do Painel, em português fixo, como o resto do Painel Ouro. */
export const ROTULO_DO_APARELHO: Record<AparelhoDaCritica, string> = {
  iphone: "iPhone",
  android: "Android",
  computador: "Computador",
};

/**
 * O aparelho pelo User-Agent do navegador. O iPad no iPadOS 13 ou mais novo se
 * apresenta como Mac e cai em "computador"; o iPad antigo entra em "iphone",
 * que é o grupo da Apple no celular. O app das lojas (casca Expo) abre o site
 * num WebView, que leva "iPhone" ou "Android" no User-Agent como o navegador.
 */
export function aparelhoDoNavegador(userAgent: string | null | undefined): AparelhoDaCritica {
  const agente = userAgent ?? "";
  if (/iPhone|iPad|iPod/i.test(agente)) return "iphone";
  if (/Android/i.test(agente)) return "android";
  return "computador";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O que fica no lugar de um trecho do caminho que parece um token. */
export const TRECHO_ESCONDIDO = "…";

/**
 * A tela de onde a crítica saiu: só o caminho. A consulta e a âncora ficam de
 * fora, e o trecho do caminho que parece um token (o link aberto da reunião,
 * /r/<token>, ou um convite) vira "…": a crítica não pode levar uma chave de
 * acesso ao Painel. O id de reunião (UUID) fica, porque ajuda a achar o
 * problema e não abre nada sozinho. Devolve null para o que não é um caminho do
 * site.
 */
export function telaDaCritica(caminho: string | null | undefined): string | null {
  const bruto = (caminho ?? "").trim();
  const semConsulta = bruto.split(/[?#]/, 1)[0] ?? "";
  if (!semConsulta.startsWith("/") || semConsulta.startsWith("//")) return null;
  if (/[\s\u0000-\u001f]/.test(semConsulta)) return null;
  // Rota do site é palavra minúscula com hífen (/meu-network-inteligente);
  // token mistura número ou maiúscula.
  const pareceToken = (trecho: string) =>
    trecho.length >= 16 && !UUID.test(trecho) && /^[A-Za-z0-9_-]+$/.test(trecho) && /[0-9A-Z]/.test(trecho);
  const trechos = semConsulta.split("/").map(trecho => pareceToken(trecho) ? TRECHO_ESCONDIDO : trecho);
  return trechos.join("/").slice(0, TELA_DA_CRITICA_MAX);
}
