import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { acaoDaPagina, CARREGADA_COMO_SALA, recarregarPagina, type AcaoDaPagina } from "@/lib/pagina-da-sala";
import { sessaoOcupada, useSessaoOcupada } from "@/lib/sessao-ocupada";

/**
 * Quanto tempo a sessão precisa ficar livre, sem parar, antes de a sala que
 * esperava recarregar. Sair do gravador solta a ocupação "gravando" um instante
 * antes de a última parte chegar e abrir a "enviando": recarregar nesse
 * intervalo perderia o fim da gravação.
 */
export const LIVRE_ANTES_DE_RECARREGAR_MS = 3_000;

/**
 * Recarrega a página ao entrar na sala de vídeo ou sair dela, por qualquer
 * caminho (link, menu, voltar do navegador): os cabeçalhos da sala valem pela
 * carga (lib/pagina-da-sala.ts). Não há laço: depois de recarregar, a carga e a
 * tela combinam.
 *
 * A decisão é tomada na troca de tela, e não a cada redesenho. Quem saiu da sala
 * com um envio em curso fica sem recarregar; se o fim do envio recarregasse
 * depois, apagaria o que a pessoa já estivesse escrevendo na tela seguinte. Só
 * quem está parado esperando a sala recarrega quando a sessão desocupa: a tela
 * dela não tem mais nada (pages/SalaDeVideo.tsx).
 *
 * Sair da sala também não recarrega com uma mutação em andamento. É o caso do
 * Sair da conta: o menu navega sem esperar o logout do useAuth, que só depois da
 * resposta apaga deste aparelho as vozes guardadas (liberarTodas).
 */
export function GuardaDaPaginaDaSala({ carregando, children }: { carregando: ReactNode; children: ReactNode }) {
  const [caminho] = useLocation();
  const { ocupada } = useSessaoOcupada();
  const consultas = useQueryClient();
  const decidir = (): { caminho: string; acao: AcaoDaPagina } => {
    const saindoComMutacao = CARREGADA_COMO_SALA && consultas.isMutating() > 0;
    return { caminho, acao: acaoDaPagina(caminho, CARREGADA_COMO_SALA, sessaoOcupada() || saindoComMutacao) };
  };
  const [decisao, setDecisao] = useState(decidir);
  // O jeito do React de ajustar o estado quando um valor muda: no próprio
  // desenho, para a tela nova não aparecer por um instante com a carga errada.
  const atual = decisao.caminho === caminho ? decisao : decidir();
  if (atual !== decisao) setDecisao(atual);

  const recarregar = atual.acao === "recarregar";
  useEffect(() => { if (recarregar) recarregarPagina(); }, [recarregar]);

  const livreParaASala = atual.acao === "esperar" && !ocupada;
  useEffect(() => {
    if (!livreParaASala) return;
    const relogio = setTimeout(() => recarregarPagina(), LIVRE_ANTES_DE_RECARREGAR_MS);
    return () => clearTimeout(relogio);
  }, [livreParaASala]);

  return <>{recarregar ? carregando : children}</>;
}
