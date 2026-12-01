import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Antessala } from "@/components/sala/Antessala";
import { ChamadaNaTela } from "@/components/sala/ChamadaNaTela";
import {
  AvisoComAceite, BOTAO, Carregando, entraLigado, FRASE_DO_FIM, fraseDaFalha, Horario, Recado,
} from "@/components/sala/PartesDaSala";
import { ErroDeConsulta } from "@/components/ErroDeConsulta";
import { useAparelhosDaSala } from "@/hooks/useAparelhosDaSala";
import { useChamadaDaSala } from "@/hooks/useChamadaDaSala";
import { useTelaAcesa } from "@/hooks/useTelaAcesa";
import { CARREGADA_COMO_SALA, recarregarPagina } from "@/lib/pagina-da-sala";
import { navegadorFazChamada } from "@/lib/sala-do-daily";
import { useSegredoDoVisitante } from "@/lib/segredo-do-visitante";
import { textoDoAvisoDaSala } from "@/lib/texto-do-aviso-da-sala";
import { trpc } from "@/lib/trpc";
import { encontrarContatosEmTexto } from "@shared/contato-em-texto";
import { FORMATO_DO_LINK_DE_VISITANTE, NOME_DO_VISITANTE_MAX } from "@shared/sala-de-video";

/**
 * A página pública do link de visitante (V3): /visitante-da-sala, com o segredo
 * depois do `#` (lib/segredo-do-visitante.ts). Quem não tem conta digita só o
 * nome, aceita o aviso, testa os aparelhos e entra. Da reunião não aparece
 * nada: só o nome de quem convidou e até quando a sala fica aberta.
 *
 * Como em /sala/{id}, a página precisa dos cabeçalhos da sala, que valem pela
 * carga (lib/pagina-da-sala.ts). Quem chega pelo link já a carrega com eles.
 */
export default function VisitanteDaSala() {
  const segredo = useSegredoDoVisitante();
  return (
    <>
      {/* Sem conta não há o cabeçalho do app; esta barra tem a altura dele, que a chamada desconta. */}
      <header className="flex h-16 items-center border-b border-white/10 px-4 text-sm font-bold text-white md:px-8">Marquesa Global Match</header>
      {/* A chave recomeça a página em outro link: sai da chamada e solta os aparelhos do anterior. */}
      <Visita key={segredo} segredo={segredo}/>
    </>
  );
}

function Visita({ segredo }: { segredo: string }) {
  const { t } = useTranslation();
  const chamada = useChamadaDaSala();
  const { situacao } = chamada;
  const formatoValido = FORMATO_DO_LINK_DE_VISITANTE.test(segredo);
  const podeAbrir = CARREGADA_COMO_SALA && formatoValido && navegadorFazChamada();

  // As duas são mutações porque vão por POST: numa consulta, o segredo iria no
  // endereço do pedido. networkMode "always" pelo mesmo motivo da SalaDeVideo.
  const link = trpc.salaDeVideo.verLinkDeVisitante.useMutation({ networkMode: "always" });
  const pedirFicha = trpc.salaDeVideo.entrarComoVisitante.useMutation({ networkMode: "always" });
  const { mutate: conferirLink } = link;
  useEffect(() => { if (podeAbrir) conferirLink({ segredo }); }, [podeAbrir, segredo, conferirLink]);

  const [nome, setNome] = useState("");
  const [aceito, setAceito] = useState(false);
  /** O nome e a versão do aviso já confirmados: só a partir daqui os aparelhos abrem. */
  const [pronto, setPronto] = useState<{ nome: string; versao: string } | null>(null);

  const ultimoFim = useRef<number | null>(null);
  if (link.data?.valido) ultimoFim.current = link.data.expiraEm;

  const aparelhos = useAparelhosDaSala(!!pronto && !!link.data?.valido && situacao.fase === "antessala");
  useTelaAcesa(situacao.fase === "dentro");

  if (situacao.fase === "dentro") {
    return (
      <ChamadaNaTela
        estado={situacao.estado}
        horario={ultimoFim.current !== null && <Horario expiraEm={ultimoFim.current}/>}
        aviso={chamada.aviso} aoDispensarAviso={chamada.dispensarAviso}
        aoLigarCamera={chamada.ligarCamera} aoLigarMicrofone={chamada.ligarMicrofone}
        aoCompartilhar={chamada.compartilharTela} aoPararDeCompartilhar={chamada.pararDeCompartilhar}
        aoSair={chamada.sair}/>
    );
  }

  if (!formatoValido) return <Recado voltar={null} texto={t("salaDeVideo.erros.linkInvalido")}/>;
  if (!CARREGADA_COMO_SALA) {
    return (
      <Recado voltar={null} texto={t("salaDeVideo.espera.texto")}>
        <button type="button" onClick={recarregarPagina} className={BOTAO}>{t("salaDeVideo.espera.abrirAgora")}</button>
      </Recado>
    );
  }
  if (!navegadorFazChamada()) return <Recado voltar={null} texto={t("salaDeVideo.semSuporte")}/>;

  if (situacao.fase === "saiu") {
    return (
      <Recado voltar={null} focar texto={situacao.fim ? FRASE_DO_FIM[situacao.fim](t) : t("salaDeVideo.voceSaiu")}>
        {/* Primeiro o link: a sala pode ter fechado, e a antessala já pediria a câmera. */}
        <button type="button" className={BOTAO} disabled={link.isPending}
          onClick={() => { link.mutate({ segredo }, { onSettled: chamada.voltarAAntessala }); }}>
          {t("salaDeVideo.entrarDeNovo")}
        </button>
      </Recado>
    );
  }

  // Entrando, a resposta do link já chegou: nada aqui troca o "Entrando…" por outra tela.
  if (link.isError) {
    return <main className="mx-auto min-h-[calc(100dvh-4rem)] max-w-xl p-4 pt-10"><ErroDeConsulta erro={link.error} aoTentarDeNovo={() => link.mutate({ segredo })}/></main>;
  }
  if (!link.data) return <Carregando/>;
  const texto = link.data.valido ? textoDoAvisoDaSala(link.data.versaoDoAviso, t) : null;
  if (!link.data.valido) return <Recado voltar={null} texto={t("salaDeVideo.erros.linkInvalido")}/>;
  // O servidor já tem uma versão que esta página não conhece (aberta antes do deploy): recarregar traz o texto.
  if (texto === null) {
    return (
      <Recado voltar={null} texto={t("salaDeVideo.erros.entradaFechada")}>
        <button type="button" onClick={recarregarPagina} className={BOTAO}>{t("salaDeVideo.conferirDeNovo")}</button>
      </Recado>
    );
  }
  const { nomeDaDona, expiraEm, versaoDoAviso } = link.data;

  if (!pronto) {
    return (
      <Apresentacao
        nomeDaDona={nomeDaDona} expiraEm={expiraEm} texto={texto}
        nome={nome} aoMudarNome={setNome} aceito={aceito} aoMudarAceite={setAceito}
        aoContinuar={limpo => setPronto({ nome: limpo, versao: versaoDoAviso })}/>
    );
  }

  function entrar() {
    if (!pronto) return;
    const { camera, microfone } = aparelhos.aparelhos;
    void chamada.entrar(() => pedirFicha.mutateAsync({ segredo, nome: pronto.nome, aviso: { aceito: true, versao: pronto.versao } }), {
      camera: { ligada: entraLigado(camera), id: camera.id },
      microfone: { ligado: entraLigado(microfone), id: microfone.id },
    });
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] p-4 text-white md:p-8">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-2xl font-bold">{t("salaDeVideo.antessala.titulo")}</h1>
        <p className="mt-1 text-sm text-white/70">{t("salaDeVideo.antessala.ajuda")}</p>
        <div className="mb-5 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <Horario expiraEm={expiraEm}/>
          {situacao.fase === "antessala" && (
            <button type="button" onClick={() => setPronto(null)} className="py-1 text-sm font-semibold text-amber-300 underline underline-offset-4 hover:text-amber-200">
              {t("salaDeVideo.visitante.mudarNome")}
            </button>
          )}
        </div>
        <Antessala
          dados={aparelhos}
          entrando={situacao.fase === "entrando"}
          erro={situacao.fase === "antessala" && situacao.erro ? fraseDaFalha(situacao.erro, t) : null}
          aoEntrar={entrar} aoCancelar={chamada.voltarAAntessala}/>
      </div>
    </main>
  );
}

/** O nome e o aceite, antes de qualquer pedido de câmera ou microfone. */
function Apresentacao({ nomeDaDona, expiraEm, texto, nome, aoMudarNome, aceito, aoMudarAceite, aoContinuar }: {
  nomeDaDona: string; expiraEm: number; texto: string;
  nome: string; aoMudarNome: (nome: string) => void;
  aceito: boolean; aoMudarAceite: (aceito: boolean) => void;
  aoContinuar: (nome: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [recusado, setRecusado] = useState(false);
  const limpo = nome.replace(/\s+/g, " ").trim();

  function continuar(evento: FormEvent) {
    evento.preventDefault();
    if (!aceito) return;
    // O servidor confere de novo (nomeDoVisitante); aqui é para a pessoa corrigir antes de abrir a câmera.
    if (!limpo || encontrarContatosEmTexto(limpo).length) { setRecusado(true); return; }
    aoContinuar(limpo);
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] p-4 text-white md:p-8">
      <form onSubmit={continuar} className="mx-auto mt-2 max-w-xl space-y-5 rounded-2xl border border-white/10 bg-white/[0.035] p-5 md:p-6">
        <div>
          <h1 className="text-2xl font-bold">{t("salaDeVideo.titulo")}</h1>
          <p dir="auto" className="mt-1 text-sm text-white/80">
            {nomeDaDona ? t("salaDeVideo.visitante.convite", { nome: nomeDaDona }) : t("salaDeVideo.visitante.conviteSemNome")}
          </p>
          <div className="mt-1"><Horario expiraEm={expiraEm}/></div>
        </div>
        <div>
          <label htmlFor={id} className="text-sm font-semibold">{t("salaDeVideo.visitante.nome")}</label>
          <input id={id} type="text" required autoComplete="name" dir="auto" maxLength={NOME_DO_VISITANTE_MAX} value={nome}
            aria-describedby={`${id}-ajuda`} aria-invalid={recusado || undefined}
            onChange={evento => { setRecusado(false); aoMudarNome(evento.target.value); }}
            className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#1b1714] px-3 py-2.5 text-base text-white"/>
          <p id={`${id}-ajuda`} className="mt-1.5 text-xs text-white/70">{t("salaDeVideo.visitante.ajudaDoNome")}</p>
          {recusado && <p role="alert" className="mt-1.5 text-sm text-red-200">{t("salaDeVideo.erros.nomeInvalido")}</p>}
        </div>
        <AvisoComAceite texto={texto} aceito={aceito} aoMudar={aoMudarAceite}/>
        <button type="submit" disabled={!limpo || !aceito} className={`${BOTAO} w-full`}>{t("salaDeVideo.aviso.continuar")}</button>
      </form>
    </main>
  );
}
