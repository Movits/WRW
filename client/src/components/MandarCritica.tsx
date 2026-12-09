import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { AssistenteDeTexto } from "@/components/AssistenteDeTexto";
import { trpc } from "@/lib/trpc";
import { TEXTO_DA_CRITICA_MAX, TEXTO_DA_CRITICA_MIN } from "@shared/criticas-do-app";

/**
 * O "Mandar crítica" do menu de toda tela logada (pedido da Glenda em 11/11/2026).
 *
 * A pessoa escreve, ou usa o "Gravar áudio" embaixo do campo (a fala vira texto
 * ali, e o áudio não fica guardado), e manda. A tela de onde ela veio vai junto
 * (só o caminho: o servidor tira a consulta e o que parece token); o aparelho e a
 * data o servidor tira do pedido. Chegou: o diálogo mostra "Recebido".
 *
 * Como o Sair (SairDaConta.tsx), devolve o pedido de abrir, para o item do menu,
 * e o diálogo, que quem usa desenha FORA do menu: dentro dele, o diálogo sumiria
 * junto quando o menu fecha. O diálogo só monta aberto: a mutação nasce com ele,
 * e o menu fechado não chama nada do servidor.
 */
export function useMandarCritica(): { abrir: () => void; dialogo: ReactNode } {
  // A tela da hora em que a pessoa abriu o diálogo; null é o diálogo fechado.
  const [tela, setTela] = useState<string | null>(null);
  return {
    abrir: () => setTela(window.location.pathname),
    dialogo: tela === null ? null : <DialogoDaCritica tela={tela} aoFechar={() => setTela(null)} />,
  };
}

export function DialogoDaCritica({ tela, aoFechar }: { tela: string; aoFechar: () => void }) {
  const { t } = useTranslation();
  const [texto, setTexto] = useState("");
  const [recebido, setRecebido] = useState(false);
  const mandar = trpc.criticas.mandar.useMutation({
    onSuccess: () => {
      setTexto("");
      setRecebido(true);
    },
  });

  const tamanho = texto.trim().length;
  const podeMandar = tamanho >= TEXTO_DA_CRITICA_MIN && tamanho <= TEXTO_DA_CRITICA_MAX && !mandar.isPending;
  const codigoDoErro = (mandar.error as { data?: { code?: string } } | null)?.data?.code;

  return (
    <Dialog open onOpenChange={aberto => { if (!aberto) aoFechar(); }}>
      <DialogContent className="border-white/15 bg-[#211e1b] text-white sm:max-w-lg">
        {recebido ? (
          <div role="status" className="flex flex-col items-center gap-3 py-4 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-400" aria-hidden="true" />
            <DialogTitle>{t("mandarCritica.recebidoTitulo")}</DialogTitle>
            <DialogDescription className="text-white/70">{t("mandarCritica.recebidoTexto")}</DialogDescription>
            <button type="button" onClick={aoFechar}
              className="mt-2 rounded-lg bg-[#c98f70] px-4 py-2 text-sm font-semibold text-[#1a120c] hover:bg-[#efcba8]">
              {t("mandarCritica.fechar")}
            </button>
          </div>
        ) : (
          <form onSubmit={evento => {
            evento.preventDefault();
            if (podeMandar) mandar.mutate({ texto, tela });
          }}>
            <DialogHeader>
              <DialogTitle>{t("mandarCritica.titulo")}</DialogTitle>
              <DialogDescription className="text-white/70">{t("mandarCritica.intro")}</DialogDescription>
            </DialogHeader>
            <label className="mt-4 block text-sm text-white/80" htmlFor="texto-da-critica">{t("mandarCritica.campo")}</label>
            <Textarea id="texto-da-critica" value={texto} onChange={evento => setTexto(evento.target.value)}
              maxLength={TEXTO_DA_CRITICA_MAX} rows={5} placeholder={t("mandarCritica.placeholder")}
              className="mt-1.5 border-white/15 bg-white/5 text-white placeholder:text-white/30" />
            <p className="mt-1 text-right text-[11px] text-white/40">
              {t("mandarCritica.contador", { n: texto.length, max: TEXTO_DA_CRITICA_MAX })}
            </p>
            <AssistenteDeTexto valor={texto} onChange={setTexto} desabilitado={mandar.isPending} />
            {mandar.isError && (
              <p role="alert" className="mt-3 text-sm text-red-300">
                {codigoDoErro === "TOO_MANY_REQUESTS" ? t("mandarCritica.muitas") : t("mandarCritica.erro")}
              </p>
            )}
            <DialogFooter className="mt-5 gap-2">
              <button type="button" onClick={aoFechar}
                className="rounded-lg border border-white/15 px-4 py-2 text-sm text-white/70 hover:bg-white/5">
                {t("mandarCritica.cancelar")}
              </button>
              <button type="submit" disabled={!podeMandar}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#c98f70] px-4 py-2 text-sm font-semibold text-[#1a120c] hover:bg-[#efcba8] disabled:cursor-not-allowed disabled:opacity-40">
                {mandar.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {mandar.isPending ? t("mandarCritica.mandando") : t("mandarCritica.mandar")}
              </button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
