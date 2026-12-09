import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { useAuth } from "@/_core/hooks/useAuth";
import { GlobalMenu } from "./AppHeader";

/**
 * O "Mandar crítica" do menu (pedido da Glenda em 11/11/2026): o item aparece
 * no menu de toda tela logada, abre o diálogo, manda o texto com a tela de onde
 * a pessoa veio e mostra "Recebido". Erro de limite e erro genérico ficam na
 * tela, com o texto preservado. O menu fechado não chama o servidor.
 */

const duble = vi.hoisted(() => ({
  mandou: [] as Array<{ texto: string; tela: string }>,
  erro: null as null | { data?: { code?: string } },
  montouMutacao: 0,
}));

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
// O "Gravar áudio" e o "Revisar texto" têm testes próprios.
vi.mock("@/components/AssistenteDeTexto", () => ({ AssistenteDeTexto: () => null }));
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  return {
    trpc: {
      auth: { logout: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
      criticas: {
        mandar: {
          useMutation: (opcoes?: { onSuccess?: () => void }) => {
            duble.montouMutacao++;
            const [erro, setErro] = useState<null | { data?: { code?: string } }>(null);
            return {
              mutate: (entrada: { texto: string; tela: string }) => {
                duble.mandou.push(entrada);
                if (duble.erro) setErro(duble.erro);
                else opcoes?.onSuccess?.();
              },
              isPending: false,
              isError: erro !== null,
              error: erro,
            };
          },
        },
      },
    },
  };
});

// O menu (Radix) mede o conteúdo com ResizeObserver, que o jsdom não tem.
class ResizeObserverFalso { observe() {} unobserve() {} disconnect() {} }

beforeEach(() => {
  duble.mandou = [];
  duble.erro = null;
  duble.montouMutacao = 0;
  vi.stubGlobal("ResizeObserver", ResizeObserverFalso);
  window.history.pushState({}, "", "/gravar?emPartes=1");
  vi.mocked(useAuth).mockReturnValue({
    user: { id: 1, name: "Glenda", role: "bronze" },
    loading: false, error: null, isAuthenticated: true, refresh: vi.fn(), logout: vi.fn(),
  } as unknown as ReturnType<typeof useAuth>);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
  await i18n.changeLanguage("pt-BR");
});

async function abrirOMenuEACritica() {
  fireEvent.keyDown(screen.getByRole("button", { name: /menu/i }), { key: "Enter" });
  fireEvent.click(await screen.findByText("Mandar crítica"));
  return screen.findByRole("dialog");
}

describe("Mandar crítica", () => {
  it("o menu fechado não monta a mutação; o item aparece no menu, até para Bronze", async () => {
    render(<GlobalMenu />);
    expect(duble.montouMutacao).toBe(0);
    fireEvent.keyDown(screen.getByRole("button", { name: /menu/i }), { key: "Enter" });
    expect(await screen.findByText("Mandar crítica")).toBeInTheDocument();
    expect(screen.getByText("Conte o que não funcionou ou pode melhorar")).toBeInTheDocument();
  });

  it("manda o texto com a tela de onde veio e mostra Recebido", async () => {
    render(<GlobalMenu />);
    const dialogo = await abrirOMenuEACritica();
    const mandar = screen.getByRole("button", { name: "Mandar" });
    expect(mandar).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Sua crítica"), { target: { value: "O botão de pausar some no celular." } });
    expect(mandar).toBeEnabled();
    fireEvent.click(mandar);

    expect(duble.mandou).toEqual([{ texto: "O botão de pausar some no celular.", tela: "/gravar" }]);
    expect(await screen.findByRole("status")).toHaveTextContent("Recebido");
    expect(dialogo).toHaveTextContent("Sua crítica chegou à administração.");

    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("texto só com espaços não manda", async () => {
    render(<GlobalMenu />);
    await abrirOMenuEACritica();
    fireEvent.change(screen.getByLabelText("Sua crítica"), { target: { value: "     " } });
    expect(screen.getByRole("button", { name: "Mandar" })).toBeDisabled();
    expect(duble.mandou).toEqual([]);
  });

  it("o limite de críticas avisa para esperar e o texto fica no campo", async () => {
    duble.erro = { data: { code: "TOO_MANY_REQUESTS" } };
    render(<GlobalMenu />);
    await abrirOMenuEACritica();
    fireEvent.change(screen.getByLabelText("Sua crítica"), { target: { value: "Mais uma crítica" } });
    fireEvent.click(screen.getByRole("button", { name: "Mandar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Muitas críticas em sequência.");
    expect(screen.getByLabelText("Sua crítica")).toHaveValue("Mais uma crítica");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("outro erro mostra a mensagem genérica", async () => {
    duble.erro = { data: { code: "INTERNAL_SERVER_ERROR" } };
    render(<GlobalMenu />);
    await abrirOMenuEACritica();
    fireEvent.change(screen.getByLabelText("Sua crítica"), { target: { value: "Crítica qualquer" } });
    fireEvent.click(screen.getByRole("button", { name: "Mandar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mandar a crítica.");
  });

  it("em inglês, o item e o diálogo saem traduzidos", async () => {
    await i18n.changeLanguage("en");
    render(<GlobalMenu />);
    fireEvent.keyDown(screen.getByRole("button", { name: /menu/i }), { key: "Enter" });
    fireEvent.click(await screen.findByText("Send feedback"));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Your feedback");
    expect(screen.queryByText("Mandar crítica")).not.toBeInTheDocument();
  });
});
