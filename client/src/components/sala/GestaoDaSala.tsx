import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Link2, UserX } from "lucide-react";
import { toast } from "sonner";
import { BOTAO, BOTAO_COMUM } from "@/components/sala/PartesDaSala";
import { mensagemDeErroParaTela } from "@/lib/mensagem-de-erro";
import { trpc } from "@/lib/trpc";
import { rotaDoVisitanteDaSala } from "@shared/rotas";

/**
 * O que só a dona faz com a sala aberta (V3): o link de visitante, tirar
 * alguém e encerrar. Aparece na página da reunião e durante a chamada. Quem
 * confere que é a dona é o servidor (server/sala-de-video.ts).
 */

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;
type Pessoa = { id: string; papel: "owner" | "participant" | "guest"; nome: string; naSala: boolean; tirada: boolean; saiuEm: number | null };

/** No celular, o aviso no lugar de sempre cobriria o microfone, a câmera e o sair da chamada. */
const NO_ALTO = { position: "top-center" } as const;
const avisarErro = (t: Traduzir) => (erro: unknown) => { toast.error(mensagemDeErroParaTela(erro, t), NO_ALTO); };

/** A confirmação no próprio lugar, com o foco nela: os botões são os mesmos nos dois usos. */
function Confirmacao({ texto, confirmar, ocupado, aoConfirmar, aoCancelar }: {
  texto: string; confirmar: string; ocupado: boolean; aoConfirmar: () => void; aoCancelar: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="alertdialog" aria-label={confirmar} className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">
      <p>{texto}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" autoFocus disabled={ocupado} onClick={aoCancelar} className={BOTAO_COMUM}>{t("salaDeVideo.gestao.cancelar")}</button>
        <button type="button" disabled={ocupado} onClick={aoConfirmar}
          className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-60">{confirmar}</button>
      </div>
    </div>
  );
}

/**
 * A confirmação de tirar uma pessoa, pelo id da presença. Se o servidor recusar,
 * fica aberta para tentar de novo. O `aoFechar` pode chegar depois de a dona
 * abrir a confirmação de outra pessoa: quem usa fecha só a desta.
 */
export function ConfirmarTirar({ salaId, pessoa, aoFechar }: { salaId: string; pessoa: { presenca: string; nome: string }; aoFechar: () => void }) {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const nome = pessoa.nome || t("salaDeVideo.pessoas.semNome");
  const tirar = trpc.salaDeVideo.tirar.useMutation({
    networkMode: "always",
    onSuccess: ({ linkDesligado }) => {
      toast.success(linkDesligado ? t("salaDeVideo.gestao.tirouELinkDesligado", { nome }) : t("salaDeVideo.gestao.tirou", { nome }), NO_ALTO);
      aoFechar();
    },
    onError: avisarErro(t),
    // Também na falha: a marca pode já estar gravada, com só o pedido ao Daily faltando.
    onSettled: () => utils.salaDeVideo.estado.invalidate(),
  });
  return <Confirmacao texto={t("salaDeVideo.gestao.confirmarTirar", { nome })} confirmar={t("salaDeVideo.gestao.tirarNome", { nome })}
    ocupado={tirar.isPending} aoConfirmar={() => tirar.mutate({ salaId, presencaId: pessoa.presenca })} aoCancelar={aoFechar}/>;
}

/**
 * O link de visitante. O servidor só mostra o segredo ao criar, então o link
 * aparece uma vez; depois, dá para trocar (o antigo para de abrir) ou desligar.
 */
export function LinkDeVisitante({ salaId, ligado }: { salaId: string; ligado: boolean }) {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const [novo, setNovo] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const depois = () => utils.salaDeVideo.estado.invalidate();
  const criar = trpc.salaDeVideo.linkDeVisitante.useMutation({
    networkMode: "always",
    onSuccess: async ({ segredo }) => {
      setNovo(`${window.location.origin}${rotaDoVisitanteDaSala(segredo)}`);
      await depois();
    },
    onError: avisarErro(t),
  });
  const desligar = trpc.salaDeVideo.desligarLinkDeVisitante.useMutation({
    networkMode: "always",
    onSuccess: async () => { setNovo(null); await depois(); },
    onError: avisarErro(t),
  });
  const ocupado = criar.isPending || desligar.isPending;
  // O link novo aparece sem esperar a releitura do estado: se ela falhasse, ele
  // se perderia. Some quando o servidor passa de ligado a desligado (ao tirar um
  // visitante, por exemplo), porque aí já não abre.
  const estavaLigado = useRef(ligado);
  useEffect(() => {
    if (estavaLigado.current && !ligado) setNovo(null);
    estavaLigado.current = ligado;
  }, [ligado]);
  const ativo = ligado || novo !== null;

  async function copiar(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t("salaDeVideo.link.copiado"), NO_ALTO);
    } catch {
      campo.current?.select();
    }
  }

  return (
    <section className="space-y-3">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold"><Link2 size={15} aria-hidden="true"/>{t("salaDeVideo.link.titulo")}</h3>
      <p className="text-sm text-white/70">{t("salaDeVideo.link.ajuda")}</p>
      {ligado && novo === null && <p role="status" className="text-sm text-white/70">{t("salaDeVideo.link.ligado")}</p>}
      {novo !== null && (
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p role="status" className="text-xs text-white/70">{t("salaDeVideo.link.soAgora")}</p>
          <input ref={campo} readOnly dir="ltr" value={novo} aria-label={t("salaDeVideo.link.titulo")} onFocus={evento => evento.target.select()}
            className="mt-2 w-full rounded-lg border border-white/15 bg-[#211e1b] px-3 py-2 text-xs text-white"/>
          <button type="button" onClick={() => void copiar(novo)} className={`${BOTAO} mt-2 inline-flex items-center gap-2`}>
            <Copy size={14} aria-hidden="true"/>{t("salaDeVideo.link.copiar")}
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado} onClick={() => criar.mutate({ salaId })} className={BOTAO_COMUM}>
          {ativo ? t("salaDeVideo.link.trocar") : t("salaDeVideo.link.criar")}
        </button>
        {ativo && <button type="button" disabled={ocupado} onClick={() => desligar.mutate({ salaId })} className={BOTAO_COMUM}>{t("salaDeVideo.link.desligar")}</button>}
      </div>
    </section>
  );
}

function situacaoDe(pessoa: Pessoa, t: Traduzir): string {
  if (pessoa.tirada) return t("salaDeVideo.gestao.foraDaSala");
  if (pessoa.naSala) return t("salaDeVideo.gestao.naSala");
  return pessoa.saiuEm === null ? t("salaDeVideo.gestao.recebeuAcesso") : t("salaDeVideo.gestao.saiu");
}

/** Quem recebeu acesso, só pelo nome, com o tirar de cada uma (menos o da dona). */
function PessoasDaSala({ salaId, pessoas }: { salaId: string; pessoas: Pessoa[] }) {
  const { t } = useTranslation();
  const [tirando, setTirando] = useState<string | null>(null);
  const outras = pessoas.filter(pessoa => pessoa.papel !== "owner");
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("salaDeVideo.gestao.pessoas")}</h3>
      {outras.length === 0 && <p className="text-sm text-white/60">{t("salaDeVideo.gestao.ninguem")}</p>}
      <ul className="space-y-2">
        {outras.map(pessoa => {
          const nome = pessoa.nome || t("salaDeVideo.pessoas.semNome");
          return (
            <li key={pessoa.id} className="space-y-2 rounded-xl border border-white/10 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p dir="auto" className="truncate text-sm">{nome}</p>
                  <p className="text-xs text-white/60">{pessoa.papel === "guest" ? t("salaDeVideo.gestao.visitante") : t("salaDeVideo.gestao.participante")} · {situacaoDe(pessoa, t)}</p>
                </div>
                {/* A pessoa já tirada mantém o botão: se o Daily falhou, ela ainda pode estar na chamada. */}
                <button type="button" onClick={() => setTirando(pessoa.id)} aria-label={t("salaDeVideo.gestao.tirarNome", { nome })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-xs text-white/80 hover:bg-white/10">
                  <UserX size={14} aria-hidden="true"/>{t("salaDeVideo.gestao.tirar")}
                </button>
              </div>
              {tirando === pessoa.id && <ConfirmarTirar salaId={salaId} pessoa={{ presenca: pessoa.id, nome: pessoa.nome }} aoFechar={() => setTirando(atual => (atual === pessoa.id ? null : atual))}/>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EncerrarSala({ salaId, aoEncerrar }: { salaId: string; aoEncerrar?: () => void }) {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const [confirmando, setConfirmando] = useState(false);
  const encerrar = trpc.salaDeVideo.encerrar.useMutation({
    networkMode: "always",
    onSuccess: async () => {
      toast.success(t("salaDeVideo.gestao.encerrada"), NO_ALTO);
      setConfirmando(false);
      aoEncerrar?.();
      await utils.salaDeVideo.estado.invalidate();
    },
    onError: avisarErro(t),
  });
  return confirmando
    ? <Confirmacao texto={t("salaDeVideo.gestao.confirmarEncerrar")} confirmar={t("salaDeVideo.gestao.encerrar")}
        ocupado={encerrar.isPending} aoConfirmar={() => encerrar.mutate({ salaId })} aoCancelar={() => setConfirmando(false)}/>
    : <button type="button" onClick={() => setConfirmando(true)}
        className="rounded-xl border border-red-400/40 px-4 py-2.5 text-sm font-semibold text-red-200 hover:bg-red-500/10">{t("salaDeVideo.gestao.encerrar")}</button>;
}

/** De quanto em quanto tempo o painel aberto confere quem entrou e saiu. */
export const ATUALIZAR_A_SALA_MS = 15_000;

/**
 * O painel inteiro, com a própria consulta: durante a chamada, a da página está
 * parada de propósito, e uma falha aqui mostra só um recado dentro do painel.
 */
export function GestaoDaSala({ meetingId, aoEncerrar }: { meetingId: string; aoEncerrar?: () => void }) {
  const { t } = useTranslation();
  const consulta = trpc.salaDeVideo.estado.useQuery({ meetingId }, { retry: false, networkMode: "always", refetchInterval: ATUALIZAR_A_SALA_MS });
  const dados = consulta.data;
  if (!dados) return consulta.isError ? <p role="alert" className="text-sm text-red-200">{mensagemDeErroParaTela(consulta.error, t)}</p> : null;
  if (!dados.disponivel || dados.papel !== "dona" || !dados.sala) return null;
  const { sala } = dados;
  return (
    <div className="space-y-6">
      {dados.entradaLiberada
        ? <LinkDeVisitante key={sala.id} salaId={sala.id} ligado={sala.linkLigado}/>
        : <p role="status" className="rounded-xl border border-amber-300/25 bg-amber-300/10 p-3 text-sm text-amber-100/90">{t("salaDeVideo.erros.entradaFechada")}</p>}
      <PessoasDaSala salaId={sala.id} pessoas={sala.pessoas}/>
      <EncerrarSala salaId={sala.id} aoEncerrar={aoEncerrar}/>
    </div>
  );
}
