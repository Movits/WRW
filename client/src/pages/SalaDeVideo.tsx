import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "wouter";
import { Antessala } from "@/components/sala/Antessala";
import { ChamadaNaTela } from "@/components/sala/ChamadaNaTela";
import { ConfirmarTirar, GestaoDaSala } from "@/components/sala/GestaoDaSala";
import {
  AvisoComAceite, BOTAO, Carregando, entraLigado, FRASE_DO_FIM, fraseDaFalha, Horario, Recado,
} from "@/components/sala/PartesDaSala";
import { ErroDeConsulta } from "@/components/ErroDeConsulta";
import { useAparelhosDaSala } from "@/hooks/useAparelhosDaSala";
import { useChamadaDaSala } from "@/hooks/useChamadaDaSala";
import { useTelaAcesa } from "@/hooks/useTelaAcesa";
import { CARREGADA_COMO_SALA, recarregarPagina } from "@/lib/pagina-da-sala";
import { navegadorFazChamada } from "@/lib/sala-do-daily";
import { textoDoAvisoDaSala } from "@/lib/texto-do-aviso-da-sala";
import { trpc } from "@/lib/trpc";
import { rotaDaReuniao, rotaDaReuniaoCompartilhada } from "@shared/rotas";

/**
 * A sala de vídeo de uma reunião (V2 e V3): /sala/{id da reunião}, para quem tem
 * conta. A dona vai direto à antessala (testar e escolher a câmera e o
 * microfone) e, na chamada, tem o painel dela e o "Tirar". A participante (R1b)
 * lê e aceita o aviso antes: nenhum aparelho abre até lá, e sem texto aprovado
 * do aviso ela não entra (shared/aviso-da-sala.ts). O visitante sem conta entra
 * por outra página (pages/VisitanteDaSala.tsx).
 *
 * A página precisa dos cabeçalhos da sala, que valem pela carga
 * (lib/pagina-da-sala.ts): quem chega por dentro do app é recarregado por
 * components/GuardaDaPaginaDaSala.tsx, e só com uma gravação ou um envio em
 * curso é que a página aparece sem eles, para explicar a espera.
 */

/** Um id fora do formato não existe: nem vai ao servidor (que responderia com a lista de campos do zod). */
const ID_DA_REUNIAO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const participante = dados?.disponivel && dados.papel === "participante" ? dados : null;
  const dona = dados?.disponivel && dados.papel === "dona" ? dados : null;
  const sala = dados?.disponivel ? dados.sala : null;

  // O aceite vale para a versão que está na tela: se ela mudar, a pessoa aceita a nova.
  const [marcado, setMarcado] = useState(false);
  const [versaoAceita, setVersaoAceita] = useState<string | null>(null);
  const versaoDoAviso = participante?.versaoDoAviso ?? null;
  const textoDoAviso = textoDoAvisoDaSala(versaoDoAviso, t);
  const tirada = !!participante?.sala?.tirada;
  const podeEntrar = !!dona || (textoDoAviso !== null && !tirada && versaoAceita === versaoDoAviso);

  // O que a chamada precisa continua valendo se a consulta sumir com a sala.
  const daChamada = useRef<{ expiraEm: number; salaId: string; dona: boolean } | null>(null);
  if (sala) daChamada.current = { expiraEm: sala.expiraEm, salaId: sala.id, dona: !!dona };
  const [tirando, setTirando] = useState<{ presenca: string; nome: string } | null>(null);
  // Fora da chamada, a confirmação aberta não espera a volta da dona.
  const naChamada = situacao.fase === "dentro";
  useEffect(() => { if (!naChamada) setTirando(null); }, [naChamada]);

  // Ao entrar, a antessala solta os aparelhos: a chamada os abre de novo.
  const aparelhos = useAparelhosDaSala(!!sala && podeEntrar && situacao.fase === "antessala");
  // No celular, a tela que apaga sozinha bloqueia o aparelho e corta a conversa.
  useTelaAcesa(situacao.fase === "dentro");

  function entrar() {
    if (!sala || !podeEntrar) return;
    const aviso = versaoAceita !== null && participante ? { aceito: true, versao: versaoAceita } : null;
    const { camera, microfone } = aparelhos.aparelhos;
    void chamada.entrar(() => pedirFicha.mutateAsync({ salaId: sala.id, aviso }), {
      camera: { ligada: entraLigado(camera), id: camera.id },
      microfone: { ligado: entraLigado(microfone), id: microfone.id },
    });
  }

  if (situacao.fase === "dentro") {
    const atual = daChamada.current;
    return (
      <ChamadaNaTela
        estado={situacao.estado}
        horario={atual && <Horario expiraEm={atual.expiraEm}/>}
        aviso={chamada.aviso} aoDispensarAviso={chamada.dispensarAviso}
        aoLigarCamera={chamada.ligarCamera} aoLigarMicrofone={chamada.ligarMicrofone}
        aoCompartilhar={chamada.compartilharTela} aoPararDeCompartilhar={chamada.pararDeCompartilhar}
        aoSair={chamada.sair}
        {...(atual?.dona ? {
          painelDaDona: <GestaoDaSala meetingId={meetingId} aoEncerrar={chamada.sair}/>,
          aoTirar: setTirando,
          confirmacao: tirando && <ConfirmarTirar key={tirando.presenca} salaId={atual.salaId} pessoa={tirando}
            aoFechar={() => setTirando(atual => (atual?.presenca === tirando.presenca ? null : atual))}/>,
        } : {})}/>
    );
  }

  // A participante lê a reunião na página dela; o detalhe em /meetings é só da dona.
  const reuniao = participante ? rotaDaReuniaoCompartilhada(meetingId) : rotaDaReuniao(meetingId);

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
      : <Carregando/>;
  }
  if (!dados.disponivel) return <Recado voltar={reuniao} texto={t("salaDeVideo.erros.indisponivel")}/>;
  if (!sala) {
    return (
      <Recado voltar={reuniao} texto={t("salaDeVideo.naoAberta")}>
        <button type="button" className={BOTAO} disabled={consulta.isFetching} onClick={() => consulta.refetch()}>{t("salaDeVideo.conferirDeNovo")}</button>
      </Recado>
    );
  }

  if (tirada) return <Recado voltar={reuniao} texto={t("salaDeVideo.erros.tiradaDaSala")}/>;
  if (!podeEntrar && textoDoAviso === null) {
    return (
      <Recado voltar={reuniao} texto={t("salaDeVideo.erros.entradaFechada")}>
        {/* Uma página aberta antes do deploy não conhece a versão nova: recarregar traz o texto dela. */}
        <button type="button" className={BOTAO} onClick={recarregarPagina}>{t("salaDeVideo.conferirDeNovo")}</button>
      </Recado>
    );
  }
  if (!podeEntrar && textoDoAviso !== null) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 text-white md:p-8">
        <div className="mx-auto mt-2 max-w-xl space-y-5 rounded-2xl border border-white/10 bg-white/[0.035] p-5 md:p-6">
          <div>
            <h1 className="text-2xl font-bold">{t("salaDeVideo.titulo")}</h1>
            <div className="mt-1"><Horario expiraEm={sala.expiraEm}/></div>
          </div>
          <AvisoComAceite texto={textoDoAviso} aceito={marcado} aoMudar={setMarcado}/>
          <button type="button" disabled={!marcado} onClick={() => { setVersaoAceita(versaoDoAviso); setMarcado(false); }} className={`${BOTAO} w-full`}>
            {t("salaDeVideo.aviso.continuar")}
          </button>
        </div>
      </main>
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
