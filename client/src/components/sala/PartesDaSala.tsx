import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Loader2, Video } from "lucide-react";
import type { Aparelho } from "@/hooks/useAparelhosDaSala";
import { mensagemDeErroParaTela } from "@/lib/mensagem-de-erro";
import { FalhaAoEntrar, type FimDaChamada } from "@/lib/sala-do-daily";

/**
 * O que as duas páginas da sala dividem: a de quem tem conta
 * (pages/SalaDeVideo.tsx) e a do visitante (pages/VisitanteDaSala.tsx).
 */

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

/** Quanto antes do fim a tela avisa que a sala vai fechar (quem está dentro sai na hora). */
const AVISO_DO_FIM_MS = 5 * 60_000;
/** O maior atraso do setTimeout; acima dele o navegador dispara na hora. */
const ATRASO_MAXIMO_MS = 2 ** 31 - 1;

export const FRASE_DO_FIM: Record<FimDaChamada, (t: Traduzir) => string> = {
  encerrada: t => t("salaDeVideo.erros.salaEncerrada"),
  fora: t => t("salaDeVideo.estados.fora"),
  cheia: t => t("salaDeVideo.erros.salaCheia"),
  conexao: t => t("salaDeVideo.estados.conexaoPerdida"),
  erro: t => t("salaDeVideo.estados.chamadaFalhou"),
};

/** A frase de uma entrada que falhou: a recusa do servidor ou o fim da chamada, nunca o texto do SDK. */
export function fraseDaFalha(erro: unknown, t: Traduzir): string {
  if (erro instanceof FalhaAoEntrar) return erro.fim === "cancelada" ? "" : FRASE_DO_FIM[erro.fim](t);
  return mensagemDeErroParaTela(erro, t);
}

/** Falta pouco para a sala fechar? */
function useFaltaPouco(expiraEm: number): boolean {
  const [falta, setFalta] = useState(false);
  useEffect(() => {
    const espera = expiraEm - AVISO_DO_FIM_MS - Date.now();
    setFalta(espera <= 0);
    if (espera <= 0 || espera > ATRASO_MAXIMO_MS) return;
    const relogio = setTimeout(() => setFalta(true), espera);
    return () => clearTimeout(relogio);
  }, [expiraEm]);
  return falta;
}

/** Até quando a sala fica aberta, com o aviso nos 5 minutos finais. */
export function Horario({ expiraEm }: { expiraEm: number }) {
  const { t, i18n } = useTranslation();
  const faltaPouco = useFaltaPouco(expiraEm);
  const hora = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { hour: "2-digit", minute: "2-digit" }).format(new Date(expiraEm));
  return faltaPouco
    ? <p role="status" className="text-sm font-semibold text-amber-300">{t("salaDeVideo.fechaLogo", { hora })}</p>
    : <p className="text-sm text-white/60">{t("salaDeVideo.fechaAs", { hora })}</p>;
}

/** O aparelho que falhou entra desligado, com o resto da chamada funcionando; lá dentro a pessoa pode ligá-lo. */
export const entraLigado = (aparelho: Aparelho) => aparelho.ligado && (aparelho.situacao === "pronto" || aparelho.situacao === "abrindo");

export const BOTAO = "rounded-xl bg-[#c98f70] px-4 py-2.5 text-sm font-bold text-[#1a120c] hover:bg-[#d7a384] disabled:opacity-60";
export const BOTAO_COMUM = "rounded-xl border border-white/20 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-60";

/** A tela sem chamada: uma frase, o que fazer e a volta para a reunião (sem `voltar`, não há para onde). */
export function Recado({ voltar, texto, children, focar = false }: { voltar: string | null; texto: string; children?: ReactNode; focar?: boolean }) {
  const { t } = useTranslation();
  const frase = useRef<HTMLParagraphElement>(null);
  // Depois da chamada, o foco vai à frase que diz por que ela acabou.
  useEffect(() => { if (focar) frase.current?.focus(); }, [focar]);
  return (
    <main className="min-h-[calc(100dvh-4rem)] p-4 text-white md:p-8">
      <div className="mx-auto mt-6 max-w-xl rounded-2xl border border-white/10 bg-white/[0.035] p-6">
        <h1 className="inline-flex items-center gap-2 text-xs font-semibold text-amber-300"><Video size={14} aria-hidden="true"/>{t("salaDeVideo.titulo")}</h1>
        <p ref={frase} tabIndex={-1} role="status" className="mt-3 text-base">{texto}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          {children}
          {voltar && <Link href={voltar} className="text-sm font-semibold text-amber-300 hover:text-amber-200">{t("salaDeVideo.voltarParaAReuniao")}</Link>}
        </div>
      </div>
    </main>
  );
}

export function Carregando() {
  const { t } = useTranslation();
  return <main className="grid min-h-[calc(100dvh-4rem)] place-items-center text-white"><Loader2 className="animate-spin" aria-label={t("salaDeVideo.carregando")}/></main>;
}

/**
 * O aviso e a caixa do aceite. A câmera e o microfone só abrem depois dele:
 * quem usa este componente só liga os aparelhos com o aceite feito.
 */
export function AvisoComAceite({ texto, aceito, aoMudar }: { texto: string; aceito: boolean; aoMudar: (aceito: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <section className="rounded-xl border border-amber-300/25 bg-amber-300/10 p-4 text-sm text-amber-100/90" aria-label={t("salaDeVideo.aviso.titulo")}>
      <p className="whitespace-pre-line">{texto}</p>
      <label className="mt-3 flex items-start gap-3 font-semibold">
        <input type="checkbox" checked={aceito} onChange={evento => aoMudar(evento.target.checked)} className="mt-1"/>
        <span>{t("salaDeVideo.aviso.aceito")}</span>
      </label>
    </section>
  );
}
