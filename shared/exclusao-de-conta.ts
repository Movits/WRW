/**
 * A exclusão da conta com prazo de arrependimento (pedido do Roberto de
 * 28/11/2026, como os 30 dias da lixeira das reuniões).
 *
 * Pedir a exclusão desativa a conta e a guarda por PRAZO_DE_ARREPENDIMENTO_MS;
 * entrar de novo dentro do prazo desfaz o pedido; vencido o prazo, a varredura
 * roda a exclusão definitiva (server/exclusao-adiada.ts).
 */

/** Quanto a conta fica guardada depois do pedido: 30 dias, contados do pedido. */
export const PRAZO_DE_ARREPENDIMENTO_MS = 30 * 24 * 60 * 60 * 1000;

/** O dia em que a conta pedida em `pedidaEm` (ms) é excluída de vez. */
export function excluiEm(pedidaEm: number): number {
  return pedidaEm + PRAZO_DE_ARREPENDIMENTO_MS;
}

/**
 * O pedido ainda pode ser desfeito? Só com a marca de um pedido de verdade
 * (positiva: o 0 é a varredura que já tomou a conta) e antes do fim do prazo.
 */
export function dentroDoPrazoDeArrependimento(pedidaEm: number | null | undefined, agora = Date.now()): boolean {
  return typeof pedidaEm === "number" && pedidaEm > 0 && agora < excluiEm(pedidaEm);
}

/**
 * "Por que você está saindo?": a lista fechada que a tela mostra (a chave
 * traduzida é `conta.excluir.motivos.<código>`) e que o servidor grava em
 * `saidas_da_conta.motivo` para o time ler.
 */
export const MOTIVOS_DE_SAIDA = [
  "nao_uso",
  "nao_encontrei_conexoes",
  "dificil_de_usar",
  "falta_funcao",
  "privacidade",
  "outra_conta",
  "outro",
] as const;
export type MotivoDeSaida = (typeof MOTIVOS_DE_SAIDA)[number];

/** O comentário opcional do "por que você está saindo". */
export const COMENTARIO_DE_SAIDA_MAX = 1000;
