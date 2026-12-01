import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "wouter";
import { Loader2, Video } from "lucide-react";
import { Antessala } from "@/components/sala/Antessala";
import { ChamadaNaTela } from "@/components/sala/ChamadaNaTela";
import { ErroDeConsulta } from "@/components/ErroDeConsulta";
import { useAparelhosDaSala, type Aparelho } from "@/hooks/useAparelhosDaSala";
import { useChamadaDaSala } from "@/hooks/useChamadaDaSala";
import { useTelaAcesa } from "@/hooks/useTelaAcesa";
import { mensagemDeErroParaTela } from "@/lib/mensagem-de-erro";
import { CARREGADA_COMO_SALA, recarregarPagina } from "@/lib/pagina-da-sala";
import { FalhaAoEntrar, navegadorFazChamada, type FimDaChamada } from "@/lib/sala-do-daily";
import { trpc } from "@/lib/trpc";
import { rotaDaReuniao, rotaDaReuniaoCompartilhada } from "@shared/rotas";

/**
 * A sala de vídeo de uma reunião (V2): /sala/{id da reunião}. Primeiro a
 * antessala (testar e escolher a câmera e o microfone), depois a chamada.
 *
 * Nesta etapa só o dono da reunião entra. O "Abrir sala" na reunião, a entrada
 * dos participantes e dos visitantes, com o aviso de gravação antes de entrar, e
 * o encerrar são da V3: até lá, quem não é o dono lê que a sala ainda não está
 * disponível, e o servidor recusa o participante sem o aceite do aviso.
 *
 * A página precisa dos cabeçalhos da sala, que valem pela carga
 * (lib/pagina-da-sala.ts): quem chega por dentro do app é recarregado por
 * components/GuardaDaPaginaDaSala.tsx, e só com uma gravação ou um envio em
 * curso é que a página aparece sem eles, para explicar a espera.
 */

/** Um id fora do formato não existe: nem vai ao servidor (que responderia com a lista de campos do zod). */
const ID_DA_REUNIAO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quanto antes do fim a tela avisa que a sala vai fechar (quem está dentro sai na hora). */
const AVISO_DO_FIM_MS = 5 * 60_000;
/** O maior atraso do setTimeout; acima dele o navegador dispara na hora. */
const ATRASO_MAXIMO_MS = 2 ** 31 - 1;

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

const FRASE_DO_FIM: Record<FimDaChamada, (t: Traduzir) => string> = {
  encerrada: t => t("salaDeVideo.erros.salaEncerrada"),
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
function useFaltaPouco(expiraEm: number | null): boolean {
  const [falta, setFalta] = useState(false);
  useEffect(() => {
    if (expiraEm === null) return;
    const espera = expiraEm - AVISO_DO_FIM_MS - Date.now();
    setFalta(espera <= 0);
    if (espera <= 0 || espera > ATRASO_MAXIMO_MS) return;
    const relogio = setTimeout(() => setFalta(true), espera);
    return () => clearTimeout(relogio);
  }, [expiraEm]);
  return falta;
}

function Horario({ expiraEm }: { expiraEm: number }) {
  const { t, i18n } = useTranslation();
  const faltaPouco = useFaltaPouco(expiraEm);
  const hora = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { hour: "2-digit", minute: "2-digit" }).format(new Date(expiraEm));
  return faltaPouco
    ? <p role="status" className="text-sm font-semibold text-amber-300">{t("salaDeVideo.fechaLogo", { hora })}</p>
    : <p className="text-sm text-white/60">{t("salaDeVideo.fechaAs", { hora })}</p>;
}

/** O aparelho que falhou entra desligado, com o resto da chamada funcionando; lá dentro a pessoa pode ligá-lo. */
const entraLigado = (aparelho: Aparelho) => aparelho.ligado && (aparelho.situacao === "pronto" || aparelho.situacao === "abrindo");

const BOTAO = "rounded-xl bg-[#c98f70] px-4 py-2.5 text-sm font-bold text-[#1a120c] hover:bg-[#d7a384] disabled:opacity-60";

/** A tela sem chamada: uma frase, o que fazer e a volta para a reunião (sem `voltar`, não há para onde). */
function Recado({ voltar, texto, children, focar = false }: { voltar: string | null; texto: string; children?: ReactNode; focar?: boolean }) {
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

export default function SalaDeVideo() {
  const { id = "" } = useParams<{ id: string }>();
  // A chave recomeça a página em outra reunião: sai da chamada e solta os aparelhos da anterior.
  return <SalaDaReuniao key={id} meetingId={id}/>;
}

function SalaDaReuniao({ meetingId }: { meetingId: string }) {
  const { t } = useTranslation();
  const chamada = useChamadaDaSala();
  const { situacao } = chamada;
  const idValido = ID_DA_REUNIAO.test(meetingId);
  const podeAbrir = CARREGADA_COMO_SALA && idValido && navegadorFazChamada();

  // Entrando e durante a chamada a consulta para: uma falha do servidor não pode
  // tirar da tela a conversa, que vai direto ao Daily.
  const semChamada = situacao.fase === "antessala" || situacao.fase === "saiu";
  // networkMode "always": sem internet, a consulta falha na hora. No padrão ela
  // ficaria pausada, e o "Entrar de novo", que a espera, pareceria quebrado.
  const consulta = trpc.salaDeVideo.estado.useQuery({ meetingId }, { enabled: podeAbrir && semChamada, retry: false, networkMode: "always" });
  // Também aqui: pausada sem internet, a ficha sairia quando a rede voltasse,
  // mesmo depois do Cancelar, e ocuparia um lugar da sala por 10 minutos.
  const pedirFicha = trpc.salaDeVideo.entrar.useMutation({ networkMode: "always" });
  // Sem poder abrir, nada do que o React Query guardou vale: ele devolve a última
  // resposta mesmo com a consulta desligada, e a antessala pediria a câmera numa
  // página sem os cabeçalhos da sala.
  const dados = podeAbrir ? consulta.data : undefined;
  const sala = dados?.disponivel && dados.papel === "dona" ? dados.sala : null;

  // O horário de quem está na chamada continua na tela, mesmo se a consulta sumir com a sala.
  const ultimoFim = useRef<number | null>(null);
  if (sala) ultimoFim.current = sala.expiraEm;

  // Ao entrar, a antessala solta os aparelhos: a chamada os abre de novo.
  const aparelhos = useAparelhosDaSala(!!sala && situacao.fase === "antessala");
  // No celular, a tela que apaga sozinha bloqueia o aparelho e corta a conversa.
  useTelaAcesa(situacao.fase === "dentro");

  function entrar() {
    if (!sala) return;
    const { camera, microfone } = aparelhos.aparelhos;
    void chamada.entrar(() => pedirFicha.mutateAsync({ salaId: sala.id }), {
      camera: { ligada: entraLigado(camera), id: camera.id },
      microfone: { ligado: entraLigado(microfone), id: microfone.id },
    });
  }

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

  // A participante lê a reunião na página dela; o detalhe em /meetings é só da dona.
  const reuniao = dados?.disponivel && dados.papel === "participante" ? rotaDaReuniaoCompartilhada(meetingId) : rotaDaReuniao(meetingId);

  if (!idValido || consulta.error?.data?.code === "NOT_FOUND") {
    return <Recado voltar={null} texto={t("salaDeVideo.erros.reuniaoNaoEncontrada")}/>;
  }
  if (!CARREGADA_COMO_SALA) {
    return (
      <Recado voltar={reuniao} texto={t("salaDeVideo.espera.texto")}>
        <button type="button" onClick={recarregarPagina} className={BOTAO}>{t("salaDeVideo.espera.abrirAgora")}</button>
      </Recado>
    );
  }
  if (!navegadorFazChamada()) return <Recado voltar={reuniao} texto={t("salaDeVideo.semSuporte")}/>;

  if (situacao.fase === "saiu") {
    return (
      <Recado voltar={reuniao} focar texto={situacao.fim ? FRASE_DO_FIM[situacao.fim](t) : t("salaDeVideo.voceSaiu")}>
        {/* Primeiro a consulta: a sala pode ter fechado, e a antessala já pediria a câmera. */}
        <button type="button" className={BOTAO} disabled={consulta.isFetching}
          onClick={() => { void consulta.refetch().finally(chamada.voltarAAntessala); }}>
          {t("salaDeVideo.entrarDeNovo")}
        </button>
      </Recado>
    );
  }

  // O que já chegou vale: uma consulta nova que falha não tira a antessala da tela.
  if (!dados) {
    return consulta.isError
      ? <main className="mx-auto min-h-[calc(100dvh-4rem)] max-w-xl p-4 pt-10"><ErroDeConsulta erro={consulta.error} aoTentarDeNovo={() => consulta.refetch()}/></main>
      : <main className="grid min-h-[calc(100dvh-4rem)] place-items-center text-white"><Loader2 className="animate-spin" aria-label={t("salaDeVideo.carregando")}/></main>;
  }
  if (!dados.disponivel || dados.papel !== "dona") return <Recado voltar={reuniao} texto={t("salaDeVideo.erros.indisponivel")}/>;
  if (!sala) {
    return (
      <Recado voltar={reuniao} texto={t("salaDeVideo.naoAberta")}>
        <button type="button" className={BOTAO} disabled={consulta.isFetching} onClick={() => consulta.refetch()}>{t("salaDeVideo.conferirDeNovo")}</button>
      </Recado>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] p-4 text-white md:p-8">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-2xl font-bold">{t("salaDeVideo.antessala.titulo")}</h1>
        <p className="mt-1 text-sm text-white/70">{t("salaDeVideo.antessala.ajuda")}</p>
        <div className="mb-5 mt-1"><Horario expiraEm={sala.expiraEm}/></div>
        <Antessala
          dados={aparelhos}
          entrando={situacao.fase === "entrando"}
          erro={situacao.fase === "antessala" && situacao.erro ? fraseDaFalha(situacao.erro, t) : null}
          aoEntrar={entrar} aoCancelar={chamada.voltarAAntessala}/>
      </div>
    </main>
  );
}
