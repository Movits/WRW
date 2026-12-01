import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LogOut, Mic, MicOff, MonitorUp, MonitorX, Settings2, UserX, Video, VideoOff, X } from "lucide-react";
import { BotaoDaSala } from "@/components/sala/BotaoDaSala";
import { espelhar, SomDaTrilha, VideoDaTrilha } from "@/components/sala/TrilhasDaSala";
import type { AvisoDaChamada, EstadoDaChamada, PessoaNaSala } from "@/lib/sala-do-daily";
import { cn } from "@/lib/utils";

/**
 * A chamada na tela (V2): a grade das pessoas, a tela que alguém compartilha em
 * destaque, o som de todo mundo e os botões. Não conhece o Daily: mostra o
 * EstadoDaChamada e devolve os toques. Para a dona (V3), cada quadro dos outros
 * ganha o "Tirar", e o painel dela abre por cima da chamada, que continua.
 */

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

/** O nome como aparece no quadro; a conta sem nome vira "Participante". */
export function nomeNaTela(pessoa: Pick<PessoaNaSala, "nome" | "local">, t: Traduzir): string {
  if (!pessoa.local) return pessoa.nome || t("salaDeVideo.pessoas.semNome");
  return pessoa.nome ? t("salaDeVideo.pessoas.voceComNome", { nome: pessoa.nome }) : t("salaDeVideo.pessoas.voce");
}

/**
 * As colunas e linhas da grade com `n` pessoas (até 8). No celular em pé os
 * quadros dividem a altura; nas telas maiores ficam em 16:9 e cabem todos sem rolar.
 */
export function gradeDaSala(n: number): { noCelular: number; colunas: number; linhas: number } {
  const colunas = n <= 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
  return { noCelular: n <= 3 ? 1 : 2, colunas, linhas: Math.max(1, Math.ceil(n / colunas)) };
}

// O maior quadro 16:9 que cabe na área, pela largura ou pela altura. O 1px a
// menos evita que o arredondamento jogue o último quadro para a linha de baixo.
const LARGURA_DO_QUADRO =
  "min(calc((100cqw - (var(--colunas) - 1) * 0.75rem) / var(--colunas) - 1px), calc(((100cqh - (var(--linhas) - 1) * 0.75rem) / var(--linhas)) * 16 / 9 - 1px))";

type PessoaATirar = { presenca: string; nome: string };

function Quadro({ pessoa, falando, aoTirar, className }: {
  pessoa: PessoaNaSala; falando: boolean; aoTirar?: (pessoa: PessoaATirar) => void; className?: string;
}) {
  const { t } = useTranslation();
  const { presenca } = pessoa;
  const nome = nomeNaTela(pessoa, t);
  const inicial = Array.from(pessoa.nome.trim())[0]?.toLocaleUpperCase() ?? "";
  return (
    <li data-falando={falando || undefined}
      className={cn("relative overflow-hidden rounded-2xl bg-[#211e1b]", falando ? "ring-2 ring-amber-300" : "ring-1 ring-white/10", className)}>
      {pessoa.camera
        ? <VideoDaTrilha trilha={pessoa.camera} espelhado={pessoa.local && espelhar(pessoa.camera)} className="absolute inset-0 h-full w-full object-cover"/>
        : <span aria-hidden="true" className="absolute inset-0 grid place-items-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#c98f70] to-[#efcba8] text-xl font-black text-[#151312]">{inicial || "•"}</span>
          </span>}
      <span className="absolute bottom-2 start-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg bg-black/65 px-2 py-1 text-xs text-white">
        {!pessoa.microfoneLigado && <MicOff size={13} aria-hidden="true" className="shrink-0 text-red-300"/>}
        <span dir="auto" className="truncate">{nome}</span>
        {!pessoa.microfoneLigado && <span className="sr-only">{t("salaDeVideo.pessoas.microfoneDesligado")}</span>}
      </span>
      {aoTirar && presenca && (
        <button type="button" onClick={() => aoTirar({ presenca, nome: pessoa.nome })} aria-label={t("salaDeVideo.gestao.tirarNome", { nome })} title={t("salaDeVideo.gestao.tirarNome", { nome })}
          className="absolute end-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/65 text-white hover:bg-red-600">
          <UserX size={16} aria-hidden="true"/>
        </button>
      )}
    </li>
  );
}

function TelaDe({ pessoa, tela }: { pessoa: PessoaNaSala; tela: MediaStreamTrack }) {
  const { t } = useTranslation();
  const titulo = t("salaDeVideo.pessoas.telaDe", { nome: nomeNaTela(pessoa, t) });
  return (
    <figure className="relative min-h-0 overflow-hidden rounded-2xl bg-black ring-1 ring-white/10" aria-label={titulo}>
      {/* Sem cortar: a planilha inteira precisa aparecer. */}
      <VideoDaTrilha trilha={tela} className="absolute inset-0 h-full w-full object-contain"/>
      <figcaption aria-hidden="true" className="absolute start-2 top-2 max-w-[calc(100%-1rem)] truncate rounded-lg bg-black/65 px-2 py-1 text-xs text-white">
        <span dir="auto">{titulo}</span>
      </figcaption>
    </figure>
  );
}

function Faixa({ children, alerta = false }: { children: ReactNode; alerta?: boolean }) {
  return (
    <div role={alerta ? "alert" : "status"}
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-amber-300/25 bg-amber-300/10 px-3 py-2 text-center text-sm text-amber-100/90">
      {children}
    </div>
  );
}

// O py-1 dá altura de toque (24 px ou mais) ao que é só texto.
const ACAO_DA_FAIXA = "py-1 font-semibold text-amber-300 underline underline-offset-4 hover:text-amber-200";

export function ChamadaNaTela({
  estado, horario, aviso, aoDispensarAviso, aoLigarCamera, aoLigarMicrofone, aoCompartilhar, aoPararDeCompartilhar, aoSair,
  painelDaDona, confirmacao, aoTirar,
}: {
  estado: EstadoDaChamada;
  /** "A sala fecha às 21:30." (pages/SalaDeVideo.tsx). */
  horario: ReactNode;
  aviso: AvisoDaChamada | null;
  aoDispensarAviso: () => void;
  aoLigarCamera: (ligada: boolean) => void;
  aoLigarMicrofone: (ligado: boolean) => void;
  aoCompartilhar: () => void;
  aoPararDeCompartilhar: () => void;
  aoSair: () => void;
  /** Só para a dona: o link, as pessoas e o encerrar (components/sala/GestaoDaSala.tsx). */
  painelDaDona?: ReactNode;
  /** Só para a dona: a confirmação de tirar alguém, aberta pelo botão do quadro. */
  confirmacao?: ReactNode;
  aoTirar?: (pessoa: PessoaATirar) => void;
}) {
  const { t } = useTranslation();
  const titulo = useRef<HTMLHeadingElement>(null);
  const sons = useRef<HTMLDivElement>(null);
  const [somBloqueado, setSomBloqueado] = useState(false);
  const [painelAberto, setPainelAberto] = useState(false);
  const idDoPainel = useId();
  // O botão "Entrar" saiu da tela: sem isto, o foco de quem usa o teclado ou o
  // leitor de tela voltaria ao começo da página.
  useEffect(() => titulo.current?.focus(), []);

  const { pessoas, quemFala } = estado;
  const eu = pessoas.find(pessoa => pessoa.local);
  // A própria tela não volta para quem a compartilha (o espelho sem fim): no lugar dela, a faixa.
  const telas = pessoas.flatMap(pessoa => (pessoa.tela && !pessoa.local ? [{ pessoa, tela: pessoa.tela }] : []));
  const compartilhando = !!eu?.tela;
  const grade = gradeDaSala(pessoas.length);
  const haSom = pessoas.some(pessoa => pessoa.voz || pessoa.somDaTela);

  function ativarSom() {
    setSomBloqueado(false);
    for (const audio of Array.from(sons.current?.querySelectorAll("audio") ?? [])) {
      Promise.resolve(audio.play()).catch(() => setSomBloqueado(true));
    }
  }

  return (
    <main className="relative flex h-[calc(100dvh-4rem)] min-h-[28rem] flex-col gap-3 p-3 text-white md:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h1 ref={titulo} tabIndex={-1} className="text-base font-bold">{t("salaDeVideo.titulo")}</h1>
        {horario}
      </div>

      {estado.reconectando && <Faixa>{t("salaDeVideo.estados.reconectando")}</Faixa>}
      {somBloqueado && haSom && (
        <Faixa alerta>
          {t("salaDeVideo.estados.somBloqueado")}
          <button type="button" onClick={ativarSom} className={ACAO_DA_FAIXA}>{t("salaDeVideo.controles.ativarSom")}</button>
        </Faixa>
      )}
      {aviso && (
        <Faixa alerta>
          {/* Um bloco só: no celular, o X fica ao lado do texto, e não sozinho na linha de baixo. */}
          <div className="flex items-start gap-2">
            <span>{aviso === "tela" ? t("salaDeVideo.estados.telaFalhou") : t("salaDeVideo.estados.aparelhoFalhou")}</span>
            <button type="button" onClick={aoDispensarAviso} aria-label={t("salaDeVideo.controles.fecharAviso")} className="shrink-0 p-1 text-amber-300 hover:text-amber-200">
              <X size={16} aria-hidden="true"/>
            </button>
          </div>
        </Faixa>
      )}
      {compartilhando && (
        <Faixa>
          {t("salaDeVideo.pessoas.suaTela")}
          <button type="button" onClick={aoPararDeCompartilhar} className={ACAO_DA_FAIXA}>{t("salaDeVideo.controles.pararDeCompartilhar")}</button>
        </Faixa>
      )}
      {confirmacao}
      {pessoas.length === 1 && !compartilhando && <p role="status" className="text-center text-sm text-white/70">{t("salaDeVideo.pessoas.somenteVoce")}</p>}

      {telas.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
          <div className="grid min-h-0 min-w-0 flex-1 gap-3" style={{ gridTemplateRows: `repeat(${telas.length}, minmax(0, 1fr))` }}>
            {telas.map(({ pessoa, tela }) => <TelaDe key={pessoa.id} pessoa={pessoa} tela={tela}/>)}
          </div>
          {/* Rola quando não cabe todo mundo; com o tabIndex, pelo teclado também. */}
          <ul tabIndex={0} aria-label={t("salaDeVideo.pessoas.lista")}
            className="flex shrink-0 gap-2 overflow-x-auto p-0.5 lg:w-56 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
            {pessoas.map(pessoa => <Quadro key={pessoa.id} pessoa={pessoa} falando={pessoa.id === quemFala} aoTirar={aoTirar} className="aspect-video w-36 shrink-0 lg:w-full"/>)}
          </ul>
        </div>
      ) : (
        <div className="min-h-0 flex-1 [container-type:size]">
          <ul aria-label={t("salaDeVideo.pessoas.lista")}
            className="grid h-full auto-rows-fr gap-2 sm:flex sm:flex-wrap sm:content-center sm:justify-center sm:gap-3"
            style={{
              gridTemplateColumns: `repeat(${grade.noCelular}, minmax(0, 1fr))`,
              "--colunas": grade.colunas, "--linhas": grade.linhas, "--largura": LARGURA_DO_QUADRO,
            } as CSSProperties}>
            {pessoas.map(pessoa => (
              <Quadro key={pessoa.id} pessoa={pessoa} falando={pessoas.length > 1 && pessoa.id === quemFala} aoTirar={aoTirar} className="sm:aspect-video sm:w-[var(--largura)]"/>
            ))}
          </ul>
        </div>
      )}

      <div className="flex shrink-0 justify-center gap-3" role="group" aria-label={t("salaDeVideo.controles.grupo")}>
        <BotaoDaSala
          rotulo={eu?.microfoneLigado ? t("salaDeVideo.controles.desligarMicrofone") : t("salaDeVideo.controles.ligarMicrofone")}
          icone={eu?.microfoneLigado ? Mic : MicOff} tom={eu?.microfoneLigado ? "comum" : "desligado"}
          aoTocar={() => aoLigarMicrofone(!eu?.microfoneLigado)}/>
        <BotaoDaSala
          rotulo={eu?.cameraLigada ? t("salaDeVideo.controles.desligarCamera") : t("salaDeVideo.controles.ligarCamera")}
          icone={eu?.cameraLigada ? Video : VideoOff} tom={eu?.cameraLigada ? "comum" : "desligado"}
          aoTocar={() => aoLigarCamera(!eu?.cameraLigada)}/>
        {estado.podeCompartilhar && (
          <BotaoDaSala
            rotulo={compartilhando ? t("salaDeVideo.controles.pararDeCompartilhar") : t("salaDeVideo.controles.compartilharTela")}
            icone={compartilhando ? MonitorX : MonitorUp} tom={compartilhando ? "emUso" : "comum"}
            aoTocar={compartilhando ? aoPararDeCompartilhar : aoCompartilhar}/>
        )}
        {painelDaDona && (
          <BotaoDaSala rotulo={t("salaDeVideo.gestao.abrirPainel")} icone={Settings2} tom={painelAberto ? "emUso" : "comum"}
            controla={idDoPainel} aberto={painelAberto} aoTocar={() => setPainelAberto(aberto => !aberto)}/>
        )}
        <BotaoDaSala rotulo={t("salaDeVideo.controles.sair")} icone={LogOut} tom="sair" aoTocar={aoSair}/>
      </div>

      {painelDaDona && (
        // Fica montado ao fechar: o link recém-criado, que só aparece uma vez, não se perde.
        <section id={idDoPainel} hidden={!painelAberto} aria-label={t("salaDeVideo.gestao.abrirPainel")}
          className="absolute inset-x-3 bottom-20 top-3 z-10 overflow-y-auto rounded-2xl border border-white/15 bg-[#1b1714] p-4 shadow-2xl sm:start-auto sm:w-96 md:end-4">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">{t("salaDeVideo.gestao.abrirPainel")}</h2>
            <button type="button" onClick={() => setPainelAberto(false)} aria-label={t("salaDeVideo.gestao.fecharPainel")} className="p-2 text-white/80 hover:text-white">
              <X size={18} aria-hidden="true"/>
            </button>
          </div>
          {painelDaDona}
        </section>
      )}

      <div ref={sons} hidden>
        {pessoas.map(pessoa => pessoa.voz && <SomDaTrilha key={`voz-${pessoa.id}`} trilha={pessoa.voz} aoSerBloqueado={() => setSomBloqueado(true)}/>)}
        {pessoas.map(pessoa => pessoa.somDaTela && <SomDaTrilha key={`tela-${pessoa.id}`} trilha={pessoa.somDaTela} aoSerBloqueado={() => setSomBloqueado(true)}/>)}
      </div>
    </main>
  );
}
