import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Mic, MicOff, Video, VideoOff } from "lucide-react";
import { BotaoDaSala } from "@/components/sala/BotaoDaSala";
import { espelhar, VideoDaTrilha } from "@/components/sala/TrilhasDaSala";
import type { AparelhosDaSala, SituacaoDoAparelho, TipoDeAparelho } from "@/hooks/useAparelhosDaSala";
import { DEGRAUS_DO_VOLUME, useVolumeDaTrilha } from "@/hooks/useVolumeDaTrilha";

/**
 * A antessala (V2): a prévia da câmera, a barra do microfone, a escolha dos
 * aparelhos e o "Entrar na sala". Ninguém vê nem ouve a pessoa aqui. Sem câmera,
 * sem microfone ou sem permissão, ela entra assim mesmo, com o aviso do que falta.
 */

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

// Cada valor chama t() com a chave literal, para server/i18n-chaves-usadas.test.ts conferir que existem.
const PROBLEMA: Record<TipoDeAparelho, Partial<Record<SituacaoDoAparelho, (t: Traduzir) => string>>> = {
  camera: {
    "bloqueado": t => t("salaDeVideo.aparelhos.cameraBloqueada"),
    "ausente": t => t("salaDeVideo.aparelhos.cameraAusente"),
    "em-uso": t => t("salaDeVideo.aparelhos.cameraEmUso"),
    "erro": t => t("salaDeVideo.aparelhos.cameraErro"),
  },
  microfone: {
    "bloqueado": t => t("salaDeVideo.aparelhos.microfoneBloqueado"),
    "ausente": t => t("salaDeVideo.aparelhos.microfoneAusente"),
    "em-uso": t => t("salaDeVideo.aparelhos.microfoneEmUso"),
    "erro": t => t("salaDeVideo.aparelhos.microfoneErro"),
  },
};

const LISTA = "mt-1.5 w-full rounded-xl border border-white/15 bg-[#1b1714] px-3 py-2.5 text-sm text-white";
const OPCAO = "bg-white text-[#322C26]";

/** A barra do microfone: mexe quando ele capta a voz. Para quem não a vê, a frase embaixo explica o teste. */
function BarraDoMicrofone({ trilha }: { trilha: MediaStreamTrack | null }) {
  const degrau = useVolumeDaTrilha(trilha);
  return (
    <div className="mt-2 flex gap-1" aria-hidden="true" data-testid="barra-do-microfone" data-degrau={degrau}>
      {Array.from({ length: DEGRAUS_DO_VOLUME }, (_, i) => (
        <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i < degrau ? "bg-emerald-400" : "bg-white/15"}`}/>
      ))}
    </div>
  );
}

function EscolhaDoAparelho({ tipo, rotulo, semNome, dados, travado }: {
  tipo: TipoDeAparelho;
  rotulo: string;
  /** O nome de um aparelho que o navegador não nomeia ("Câmera 2"). */
  semNome: (n: number) => string;
  dados: AparelhosDaSala;
  travado: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const aparelho = dados.aparelhos[tipo];
  const lista = dados.listas[tipo];
  const problema = PROBLEMA[tipo][aparelho.situacao];
  const naLista = lista.some(opcao => opcao.deviceId === aparelho.id);
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-white">{rotulo}</label>
      <select id={id} className={`${LISTA} disabled:opacity-60`} disabled={travado || !lista.length}
        value={naLista ? aparelho.id ?? "" : ""} onChange={evento => dados.escolher(tipo, evento.target.value)}>
        {/* Sem permissão não há lista; com o aparelho aberto fora dela, nenhum fica marcado por engano. */}
        {!naLista && <option value="" disabled className={OPCAO}>{lista.length ? t("salaDeVideo.antessala.escolher") : t("salaDeVideo.antessala.semLista")}</option>}
        {lista.map((opcao, i) => <option key={opcao.deviceId} value={opcao.deviceId} className={OPCAO}>{opcao.label || semNome(i + 1)}</option>)}
      </select>
      {problema && (
        <div role="alert" className="mt-2 rounded-xl border border-amber-300/25 bg-amber-300/10 p-3 text-sm text-amber-100/90">
          <p>{problema(t)}</p>
          <button type="button" disabled={travado} onClick={() => dados.tentarDeNovo(tipo)}
            className="mt-1 py-1 text-sm font-semibold text-amber-300 underline underline-offset-4 hover:text-amber-200 disabled:opacity-60">
            {tipo === "camera" ? t("salaDeVideo.aparelhos.cameraDeNovo") : t("salaDeVideo.aparelhos.microfoneDeNovo")}
          </button>
        </div>
      )}
    </div>
  );
}

export function Antessala({ dados, entrando, erro, aoEntrar, aoCancelar }: {
  dados: AparelhosDaSala;
  entrando: boolean;
  /** Por que a última tentativa de entrar falhou, já traduzido. */
  erro: string | null;
  aoEntrar: () => void;
  aoCancelar: () => void;
}) {
  const { t } = useTranslation();
  const { camera, microfone } = dados.aparelhos;
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start">
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-[#211e1b] ring-1 ring-white/10" role="group" aria-label={t("salaDeVideo.antessala.previa")}>
        {camera.trilha
          ? <VideoDaTrilha trilha={camera.trilha} espelhado={espelhar(camera.trilha)} className="absolute inset-0 h-full w-full object-cover"/>
          : <p className="absolute inset-0 grid place-items-center px-6 pb-14 text-center text-sm text-white/70">
              {entrando ? "" : camera.situacao === "abrindo" ? t("salaDeVideo.antessala.abrindoCamera") : t("salaDeVideo.antessala.cameraDesligada")}
            </p>}
        {entrando
          ? <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-sm font-semibold text-white">
              <Loader2 size={18} className="animate-spin" aria-hidden="true"/>{t("salaDeVideo.antessala.entrando")}
            </p>
          : <div className="absolute inset-x-0 bottom-3 flex justify-center gap-3">
              <BotaoDaSala
                rotulo={microfone.ligado ? t("salaDeVideo.controles.desligarMicrofone") : t("salaDeVideo.controles.ligarMicrofone")}
                icone={microfone.ligado ? Mic : MicOff} tom={microfone.ligado ? "comum" : "desligado"} aoTocar={() => dados.alternar("microfone")}/>
              <BotaoDaSala
                rotulo={camera.ligado ? t("salaDeVideo.controles.desligarCamera") : t("salaDeVideo.controles.ligarCamera")}
                icone={camera.ligado ? Video : VideoOff} tom={camera.ligado ? "comum" : "desligado"} aoTocar={() => dados.alternar("camera")}/>
            </div>}
      </div>

      <div className="space-y-5">
        <EscolhaDoAparelho tipo="camera" dados={dados} travado={entrando}
          rotulo={t("salaDeVideo.antessala.camera")} semNome={n => t("salaDeVideo.antessala.cameraNumero", { n })}/>
        <div>
          <EscolhaDoAparelho tipo="microfone" dados={dados} travado={entrando}
            rotulo={t("salaDeVideo.antessala.microfone")} semNome={n => t("salaDeVideo.antessala.microfoneNumero", { n })}/>
          {microfone.situacao === "pronto" && (
            <>
              <BarraDoMicrofone trilha={microfone.trilha}/>
              <p className="mt-2 text-xs text-white/60">{t("salaDeVideo.antessala.testeDoMicrofone")}</p>
            </>
          )}
        </div>
        {erro && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">{erro}</p>}
        {entrando
          ? <button type="button" onClick={aoCancelar}
              className="w-full rounded-xl border border-white/20 px-4 py-3 text-sm font-bold text-white hover:bg-white/10">
              {t("salaDeVideo.antessala.cancelar")}
            </button>
          : <button type="button" onClick={aoEntrar}
              className="w-full rounded-xl bg-[#c98f70] px-4 py-3 text-sm font-bold text-[#1a120c] hover:bg-[#d7a384]">
              {t("salaDeVideo.antessala.entrar")}
            </button>}
      </div>
    </div>
  );
}
