import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Loader2, Video } from "lucide-react";
import { toast } from "sonner";
import { ATUALIZAR_A_SALA_MS, GestaoDaSala } from "@/components/sala/GestaoDaSala";
import { BOTAO, BOTAO_COMUM, Horario } from "@/components/sala/PartesDaSala";
import { mensagemDeErroParaTela } from "@/lib/mensagem-de-erro";
import { trpc } from "@/lib/trpc";
import { rotaDaSala } from "@shared/rotas";
import { PESSOAS_POR_SALA_MAX, SALA_DURA_MS } from "@shared/sala-de-video";

/**
 * A sala de vídeo na página da reunião (V3). A dona abre (Prata ou acima, e
 * quem confere é o servidor), entra, convida, tira alguém e encerra. A
 * participante (R1b) só vê o cartão com a sala aberta, para entrar. Sem as
 * variáveis do Daily, o cartão some.
 */
export function SalaNaReuniao({ meetingId }: { meetingId: string }) {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const consulta = trpc.salaDeVideo.estado.useQuery({ meetingId }, {
    retry: false,
    // Sem as variáveis do Daily não há o que conferir de novo.
    refetchInterval: ({ state }) => (state.data?.disponivel ? ATUALIZAR_A_SALA_MS : false),
  });
  const abrir = trpc.salaDeVideo.abrir.useMutation({
    onSuccess: () => utils.salaDeVideo.estado.invalidate({ meetingId }),
    onError: erro => { toast.error(mensagemDeErroParaTela(erro, t)); },
  });
  const dados = consulta.data;

  if (!dados) {
    // Quem não é da reunião não tem cartão. Qualquer outra falha aparece: banco fora do ar nunca é "sem sala".
    if (!consulta.isError || consulta.error.data?.code === "NOT_FOUND") return null;
    return (
      <Cartao>
        <p role="alert" className="text-sm text-red-200">{mensagemDeErroParaTela(consulta.error, t)}</p>
        <button type="button" onClick={() => void consulta.refetch()} className={`${BOTAO_COMUM} mt-3`}>{t("salaDeVideo.conferirDeNovo")}</button>
      </Cartao>
    );
  }
  if (!dados.disponivel) return null;

  const entrar = <Link href={rotaDaSala(meetingId)} className={`${BOTAO} inline-block`}>{t("salaDeVideo.antessala.entrar")}</Link>;

  if (dados.papel === "participante") {
    if (!dados.sala) return null;
    const impedimento = dados.sala.tirada
      ? t("salaDeVideo.erros.tiradaDaSala")
      : dados.versaoDoAviso === null ? t("salaDeVideo.erros.entradaFechada") : null;
    return (
      <Cartao>
        <p className="text-sm text-white/80">{t("salaDeVideo.reuniao.aberta")}</p>
        <Horario expiraEm={dados.sala.expiraEm}/>
        <div className="mt-3">{impedimento ? <p role="status" className="text-sm text-amber-100/90">{impedimento}</p> : entrar}</div>
      </Cartao>
    );
  }

  if (!dados.sala) {
    return (
      <Cartao>
        <p className="text-sm text-white/70">
          {t("salaDeVideo.reuniao.descricao", { horas: SALA_DURA_MS / 3_600_000, pessoas: PESSOAS_POR_SALA_MAX })}
        </p>
        {dados.podeAbrir
          ? <button type="button" disabled={abrir.isPending} onClick={() => abrir.mutate({ meetingId })} className={`${BOTAO} mt-3 inline-flex items-center gap-2`}>
              {abrir.isPending && <Loader2 size={16} className="animate-spin" aria-hidden="true"/>}
              {abrir.isPending ? t("salaDeVideo.reuniao.abrindo") : t("salaDeVideo.reuniao.abrir")}
            </button>
          : <p role="status" className="mt-3 text-sm text-amber-100/90">{t("salaDeVideo.erros.soPrataOuAcima")}</p>}
      </Cartao>
    );
  }

  return (
    <Cartao>
      <p className="text-sm text-white/80">{t("salaDeVideo.reuniao.aberta")}</p>
      <Horario expiraEm={dados.sala.expiraEm}/>
      <div className="mb-6 mt-3">{entrar}</div>
      <GestaoDaSala meetingId={meetingId}/>
    </Cartao>
  );
}

function Cartao({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="mb-6 rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5">
      <h2 className="mb-3 inline-flex items-center gap-2 text-base font-semibold"><Video size={17} aria-hidden="true"/>{t("salaDeVideo.titulo")}</h2>
      {children}
    </section>
  );
}
