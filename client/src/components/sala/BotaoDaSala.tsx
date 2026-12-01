import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Os botões redondos da sala de vídeo (V2): microfone, câmera, tela e sair. Só o
 * ícone aparece; o nome do botão diz o que o toque FAZ ("Desligar o microfone"),
 * e o estado também está no ícone riscado, não só na cor.
 */
const TONS = {
  /** Ligado, ou um botão sem estado. */
  comum: "bg-white/10 text-white hover:bg-white/20",
  /** Desligado: salta aos olhos, para a pessoa saber que não está sendo ouvida nem vista. */
  desligado: "bg-red-500/85 text-white hover:bg-red-500",
  /** Em uso agora (a tela compartilhada). */
  emUso: "bg-[#c98f70] text-[#1a120c] hover:bg-[#d7a384]",
  sair: "bg-red-600 text-white hover:bg-red-500",
} as const;

export function BotaoDaSala({ rotulo, icone: Icone, tom = "comum", controla, aberto, aoTocar }: {
  rotulo: string;
  icone: LucideIcon;
  tom?: keyof typeof TONS;
  /** O id do painel que o botão abre e fecha, e se ele está aberto. */
  controla?: string;
  aberto?: boolean;
  aoTocar: () => void;
}) {
  return (
    <button type="button" onClick={aoTocar} aria-label={rotulo} title={rotulo} aria-controls={controla} aria-expanded={aberto}
      className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-full transition-colors", TONS[tom])}>
      <Icone size={20} aria-hidden="true"/>
    </button>
  );
}
