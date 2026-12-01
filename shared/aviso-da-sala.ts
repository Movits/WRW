/**
 * O aviso que os participantes com conta e os visitantes sem conta aceitam
 * antes de entrar na sala de vídeo, e antes de a câmera e o microfone abrirem
 * (V3; docs/arquitetura/sala-de-video.md, "Aviso e consentimento"). Não é o
 * aviso de gravação (shared/aviso-de-gravacao.ts), que fala com quem grava.
 *
 * O texto é da Cris (decisão do Roberto de 24/11/2026) e AINDA NÃO CHEGOU. Com
 * a lista vazia, a entrada dessas pessoas fica fechada no servidor, e não só na
 * tela: nenhuma ficha sai, e a dona não cria o link de visitante. Só a dona
 * entra. Não ponha aqui versão de texto que a Cris não aprovou.
 *
 * Quando o texto chegar: a versão entra no fim da lista (até 16 caracteres, o
 * tamanho de meeting_room_presences.notice_version), com o texto nos 10 idiomas
 * e em docs/termos/. Versão nova não tira as anteriores: quem estava com a
 * página aberta na troca ainda entra, e a presença guarda a versão que viu.
 */
export const VERSOES_DO_AVISO_DA_SALA: readonly string[] = [];

/** A versão que a tela mostra, ou null enquanto não há texto aprovado (a entrada fechada). */
export function versaoVigenteDoAvisoDaSala(): string | null {
  return VERSOES_DO_AVISO_DA_SALA[VERSOES_DO_AVISO_DA_SALA.length - 1] ?? null;
}
