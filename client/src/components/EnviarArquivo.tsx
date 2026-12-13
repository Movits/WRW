import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, FileText, Loader2, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tamanhoNaTela } from "@/components/DocumentoParaResumir";
import { DicaDoIdiomaDaReuniao, SeletorDoIdiomaDaReuniao } from "@/components/SeletorDoIdiomaDaReuniao";
import { IDIOMA_AUTOMATICO, type EscolhaDoIdioma } from "@shared/idioma-da-reuniao";

/**
 * "Enviar arquivo" na lista de Reuniões, ao lado do vídeo do YouTube (sugestão
 * do Gabriel de 27/11/2026): o envio de um áudio ou vídeo do aparelho só
 * aparecia dentro de "Nova reunião", e quem tinha um vídeo privado não o achava.
 *
 * Esta janela só escolhe o arquivo e o idioma e confere a caixa do aviso de
 * gravação, com a mesma regra do gravador: o aviso inteiro com a caixa enquanto
 * a conta não aceitou a versão vigente, o lembrete curto depois. O envio é o do
 * gravador (Meetings.tsx, importarArquivo), que mostra o andamento e o Cancelar.
 *
 * Com um arquivo em envio, o botão leva ao andamento em vez de abrir a janela:
 * só um arquivo vai por vez.
 */
export function EnviarArquivo({ aceitos, horasMax, idioma, aoMudarIdioma, avisoJaAceito, enviando, desligado, aoEnviar, aoVerAndamento }: {
  /** O `accept` do campo de arquivo, o mesmo do gravador. */
  aceitos: string;
  /** O teto de duração do arquivo, em horas. */
  horasMax: number;
  idioma: EscolhaDoIdioma;
  aoMudarIdioma: (idioma: EscolhaDoIdioma) => void;
  /** A conta já aceitou a versão vigente do aviso. Carregando ou com erro, é falso, e a caixa aparece. */
  avisoJaAceito: boolean;
  /** Há um arquivo em envio nesta aba. */
  enviando: boolean;
  /** O gravador está ocupado (começando ou fechando uma gravação). */
  desligado: boolean;
  /** Chamado com o arquivo escolhido, já com o aviso aceito (antes, ou na caixa daqui). */
  aoEnviar: (arquivo: File) => void;
  aoVerAndamento: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [aberto, setAberto] = useState(false);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [consentimento, setConsentimento] = useState(false);
  // Os avisos dos campos só aparecem depois da primeira tentativa de enviar.
  const [tentou, setTentou] = useState(false);
  const entrada = useRef<HTMLInputElement | null>(null);
  const ids = { arquivo: useId(), idioma: useId(), aviso: useId(), limite: useId(), erroArquivo: useId(), erroConsentimento: useId() };

  const faltaArquivo = tentou && !arquivo;
  const faltaConsentimento = tentou && !avisoJaAceito && !consentimento;

  function abrirOuFechar(estado: boolean) {
    setAberto(estado);
    // Fechada, a janela esquece o arquivo e a caixa: a próxima começa limpa.
    if (!estado) {
      setArquivo(null);
      setConsentimento(false);
      setTentou(false);
    }
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    setTentou(true);
    if (!arquivo || (!avisoJaAceito && !consentimento) || desligado || enviando) return;
    abrirOuFechar(false);
    aoEnviar(arquivo);
  }

  return <>
    <button type="button" disabled={desligado} onClick={() => (enviando ? aoVerAndamento() : setAberto(true))}
      className="inline-flex justify-center items-center gap-2 rounded-xl border border-[#c98f70]/50 px-5 py-3 font-semibold text-[#efcba8] hover:bg-[#c98f70]/10 disabled:opacity-40">
      {enviando ? <Loader2 size={18} className="animate-spin" aria-hidden/> : <Upload size={18} aria-hidden/>} {enviando ? t("meetings.uploadFile.inProgress") : t("meetings.uploadFile.openButton")}
    </button>
    <Dialog open={aberto} onOpenChange={abrirOuFechar}>
      <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto border-white/15 bg-[#211e1b] text-white sm:max-w-lg">
        {/* sm:text-start, e não o sm:text-left do shadcn: em árabe, o início da linha é a direita. */}
        <DialogHeader className="sm:text-start">
          <DialogTitle className="flex items-center gap-2 text-white"><Upload size={18} className="text-amber-300" aria-hidden/>{t("meetings.uploadAudioButton")}</DialogTitle>
          <DialogDescription className="text-sm text-white/60">{t("meetings.uploadFile.dialogIntro")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={enviar} className="min-w-0 space-y-4">
          <div>
            {/* O valor é limpo a cada escolha: sem isso, escolher de novo o mesmo arquivo não avisa a tela. */}
            <input ref={entrada} type="file" accept={aceitos} className="hidden" data-testid="entrada-do-arquivo"
              onChange={evento => { const escolhido = evento.target.files?.[0]; if (escolhido) setArquivo(escolhido); evento.currentTarget.value = ""; }}/>
            <button type="button" onClick={() => entrada.current?.click()}
              aria-describedby={[arquivo ? ids.arquivo : "", faltaArquivo ? ids.erroArquivo : "", ids.limite].filter(Boolean).join(" ")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/20 py-3 text-sm text-white/80 hover:bg-white/5">
              <FileText size={17} aria-hidden/> {arquivo ? t("meetings.uploadFile.change") : t("meetings.uploadFile.choose")}
            </button>
            {/* O nome comprido sem espaço (o dos gravadores) quebra em qualquer letra: com a quebra comum, ele
                alargava a janela no celular. O bdi o separa do tamanho, que em árabe corre ao contrário. */}
            {arquivo && <p id={ids.arquivo} className="mt-2 text-sm text-white/70 [overflow-wrap:anywhere]"><bdi>{arquivo.name}</bdi> · {tamanhoNaTela(arquivo.size, i18n.resolvedLanguage ?? i18n.language, t)}</p>}
            {faltaArquivo && <p id={ids.erroArquivo} role="alert" className="mt-1.5 text-xs text-red-300">{t("meetings.uploadFile.fileRequired")}</p>}
            <p id={ids.limite} className="mt-2 text-xs text-white/50">{t("meetings.uploadLimit", { horas: horasMax })}</p>
          </div>
          <div>
            <label htmlFor={ids.idioma} className="text-sm text-white/70">{t("meetings.uploadFile.languageLabel")}</label>
            <SeletorDoIdiomaDaReuniao id={ids.idioma} valor={idioma} aoMudar={aoMudarIdioma}
              className="mt-2 w-full rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-white outline-none focus:border-amber-300"/>
            {idioma === IDIOMA_AUTOMATICO && <DicaDoIdiomaDaReuniao valor={idioma} className="mt-1.5 text-xs text-white/50"/>}
          </div>
          {avisoJaAceito ? (
            <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80">
              <p><CircleAlert size={16} className="me-2 inline" aria-hidden/>{t("meetings.consentReminder")}</p>
              <details className="mt-2"><summary className="cursor-pointer text-xs text-amber-200/80">{t("meetings.consentNoticeShow")}</summary><p className="mt-2 text-xs text-amber-100/70">{t("meetings.consentNotice")}</p></details>
            </div>
          ) : <>
            <p id={ids.aviso} className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100/80">
              <CircleAlert size={16} className="me-2 inline" aria-hidden/>{t("meetings.consentNotice")}
            </p>
            <div>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 p-4">
                <input type="checkbox" checked={consentimento} onChange={evento => setConsentimento(evento.target.checked)}
                  aria-describedby={[ids.aviso, faltaConsentimento ? ids.erroConsentimento : ""].filter(Boolean).join(" ")}
                  aria-invalid={faltaConsentimento} className="mt-1 accent-amber-400"/>
                <span className="text-sm text-white/70">{t("meetings.consentAccountCheckboxLabel")}</span>
              </label>
              {faltaConsentimento && <p id={ids.erroConsentimento} role="alert" className="mt-1.5 text-xs text-red-300">{t("meetings.consentRequiredUpload")}</p>}
            </div>
          </>}
          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
            <button type="button" onClick={() => abrirOuFechar(false)}
              className="rounded-xl border border-white/15 px-4 py-2.5 text-sm text-white/70 hover:bg-white/5">
              {t("meetings.uploadFile.cancel")}
            </button>
            <button type="submit" disabled={desligado || enviando}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#c98f70] px-4 py-2.5 text-sm font-bold text-[#1a120c] hover:bg-[#efcba8] disabled:opacity-60">
              <Upload size={16} aria-hidden/> {t("meetings.uploadFile.submit")}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
