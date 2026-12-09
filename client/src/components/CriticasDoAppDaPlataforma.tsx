import { useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErroDeConsulta } from "@/components/ErroDeConsulta";
import { trpc } from "@/lib/trpc";
import { ROTULO_DO_APARELHO, type AparelhoDaCritica } from "@shared/criticas-do-app";

/**
 * A aba "Críticas" do Painel Ouro: o que as contas mandaram pelo "Mandar
 * crítica" do menu, da mais nova para a mais antiga, com quem mandou, a tela de
 * onde veio, o aparelho e a data. Só a staff (admin e presidente) vê a aba; o
 * servidor confere o mesmo (plataformaProcedure em routers/criticas.ts).
 *
 * Em português fixo, como o resto do Painel Ouro.
 */
const quando = (momento: number) => new Date(momento).toLocaleString("pt-BR", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

const rotuloDoAparelho = (aparelho: string) => ROTULO_DO_APARELHO[aparelho as AparelhoDaCritica] ?? aparelho;

export function CriticasDoAppDaPlataforma() {
  const [paginas, setPaginas] = useState<Array<{ criadaEm: number; id: number } | undefined>>([undefined]);
  const antes = paginas[paginas.length - 1];
  const lista = trpc.criticas.listar.useQuery(antes ? { antes } : undefined, { retry: false });

  return (
    <section aria-label="Críticas ao app" className="space-y-4">
      <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-4 text-sm text-white/60">
        <p>O que as contas mandaram pelo "Mandar crítica" do menu, com a tela de onde veio, o aparelho e a data. Quem mandou vê só "Recebido".</p>
      </div>
      {lista.isError ? <ErroDeConsulta erro={lista.error} aoTentarDeNovo={() => lista.refetch()} />
        : lista.isLoading ? <p className="text-sm text-white/50">Carregando…</p>
        : !lista.data?.criticas.length ? <p className="text-sm text-white/50">Nenhuma crítica ainda.</p>
        : (
          <ul className="space-y-2">
            {lista.data.criticas.map(critica => {
              const Icone = critica.aparelho === "computador" ? Monitor : Smartphone;
              return (
                <li key={critica.id} className="rounded-xl border border-white/8 bg-white/[0.02] p-4">
                  <p className="whitespace-pre-wrap break-words text-sm text-white/90">{critica.texto}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/50">
                    <span>{quando(critica.criadaEm)}</span>
                    <span>{critica.quem.nome ?? "Conta sem nome"}{critica.quem.email ? ` (${critica.quem.email})` : ""}</span>
                    <span className="font-mono">{critica.tela}</span>
                    <span className="inline-flex items-center gap-1"><Icone size={12} aria-hidden="true" /> {rotuloDoAparelho(critica.aparelho)}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      <div className="flex gap-2">
        {paginas.length > 1 && <Button variant="ghost" onClick={() => setPaginas(paginas.slice(0, -1))}>Mais novas</Button>}
        {lista.data?.proxima && <Button variant="ghost" onClick={() => setPaginas([...paginas, lista.data!.proxima!])}>Mais antigas</Button>}
      </div>
    </section>
  );
}
