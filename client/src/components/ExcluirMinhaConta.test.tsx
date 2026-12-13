import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExcluirMinhaConta } from "./ExcluirMinhaConta";

/**
 * A zona de risco do perfil (cartão "Não existe caminho para excluir os dados
 * de uma usuária"). O que este teste protege:
 *
 * A. A dona vê o que vai embora ANTES de confirmar — as cinco linhas da lista —
 *    e que há 30 dias para voltar (desde 28/11/2026 a exclusão é adiada).
 *    "Excluir a conta" não avisa que a rede de contatos e as reuniões
 *    transcritas somem com ela.
 * B. O botão de confirmar só liga com a palavra E a senha preenchidas: um
 *    envio pela metade viraria erro do servidor depois do susto.
 * C. Conta sem senha e última administradora são recusas do SERVIDOR; a tela
 *    as antecipa e nem abre o formulário, senão a dona digita tudo para ouvir
 *    "não".
 * D. Antes da confirmação, o "por que você está saindo": sem motivo não se
 *    segue, e o motivo e o comentário vão no pedido.
 *
 * O tRPC vira dublê (molde: Contexts.test.tsx). O i18n dos testes é fixado em
 * pt-BR por client/src/test/setup.ts, então as asserções são no texto real.
 */

const duble = vi.hoisted(() => ({
  requisitos: vi.fn(),
  mutate: vi.fn(),
  navegou: [] as string[],
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("wouter", () => ({ useLocation: () => ["/profile", (para: string) => duble.navegou.push(para)] }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ auth: { me: { setData: vi.fn() } } }),
    conta: {
      requisitosDaExclusao: { useQuery: () => duble.requisitos() },
      pedirExclusaoDaConta: {
        useMutation: () => ({ mutate: duble.mutate, isPending: false }),
      },
    },
  },
}));

const LIBERADA = { data: { confirmacaoEsperada: "dona@exemplo.com", temSenha: true, ultimaAdministradora: false } };

beforeEach(() => {
  duble.requisitos.mockReset();
  duble.mutate.mockReset();
  duble.navegou.length = 0;
  duble.requisitos.mockReturnValue(LIBERADA);
});

const abrir = () => fireEvent.click(screen.getByRole("button", { name: /Excluir minha conta/i }));
const continuar = () => screen.getByRole("button", { name: /^Continuar$/i });
const confirmar = () => screen.getByRole("button", { name: /Pedir a exclusão/i });
/** Abre o diálogo, escolhe o motivo e segue para a confirmação. */
function irAConfirmacao(motivo = /Não uso mais a plataforma/i) {
  abrir();
  fireEvent.click(screen.getByLabelText(motivo));
  fireEvent.click(continuar());
}

describe("A) a dona vê o que vai embora antes de confirmar", () => {
  it("lista os cinco módulos e os 30 dias para voltar", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    expect(screen.getByText(/rede particular de contatos/i)).toBeInTheDocument();
    expect(screen.getByText(/gravações e as transcrições/i)).toBeInTheDocument();
    expect(screen.getByText(/salas de negociação/i)).toBeInTheDocument();
    expect(screen.getByText(/documentos de verificação/i)).toBeInTheDocument();
    expect(screen.getByText(/30 dias para mudar de ideia: entre de novo até .+ e tudo volta como estava/i)).toBeInTheDocument();
    expect(screen.getByText(/sua conta é desativada na hora/i)).toBeInTheDocument();
  });

  it("diz exatamente o que digitar, com o e-mail que o servidor espera", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    expect(screen.getByText(/digite: dona@exemplo\.com/i)).toBeInTheDocument();
  });
});

describe("B) o botão de confirmar exige a palavra e a senha", () => {
  it("começa desligado e só liga com os dois campos", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    expect(confirmar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/digite:/i), { target: { value: "dona@exemplo.com" } });
    expect(confirmar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Sua senha/i), { target: { value: "minha-senha" } });
    expect(confirmar()).toBeEnabled();
  });

  it("envia a senha e a confirmação como a dona digitou", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    fireEvent.change(screen.getByLabelText(/digite:/i), { target: { value: "dona@exemplo.com" } });
    fireEvent.change(screen.getByLabelText(/Sua senha/i), { target: { value: "minha-senha" } });
    fireEvent.click(confirmar());
    expect(duble.mutate).toHaveBeenCalledWith({ senha: "minha-senha", confirmacao: "dona@exemplo.com", motivo: "nao_uso", comentario: undefined });
  });

  it("a senha não aparece na tela", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    expect(screen.getByLabelText(/Sua senha/i)).toHaveAttribute("type", "password");
  });
});

describe("C) a tela antecipa as recusas do servidor", () => {
  it("última administradora: explica e não deixa abrir", () => {
    duble.requisitos.mockReturnValue({ data: { ...LIBERADA.data, ultimaAdministradora: true } });
    render(<ExcluirMinhaConta />);
    expect(screen.getByText(/Promova outro membro a Ouro/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Excluir minha conta/i })).toBeDisabled();
  });

  it("conta sem senha: manda criar uma pelo esqueci-minha-senha", () => {
    duble.requisitos.mockReturnValue({ data: { ...LIBERADA.data, temSenha: false } });
    render(<ExcluirMinhaConta />);
    expect(screen.getByText(/Esqueci minha senha/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Excluir minha conta/i })).toBeDisabled();
  });

  it("enquanto a consulta não volta, o botão não promete o que não sabe", () => {
    duble.requisitos.mockReturnValue({ data: undefined });
    render(<ExcluirMinhaConta />);
    irAConfirmacao();
    expect(screen.getByText(/digite:/i)).toBeInTheDocument();
    expect(confirmar()).toBeDisabled();
  });
});

describe("D) o \"por que você está saindo\" vem antes da confirmação", () => {
  it("abre no motivo, com as sete opções, e sem motivo não segue", () => {
    render(<ExcluirMinhaConta />);
    abrir();
    expect(screen.getByRole("heading", { name: /Por que você está saindo\?/i })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(7);
    expect(continuar()).toBeDisabled();
    expect(screen.queryByLabelText(/Sua senha/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Tenho dúvidas sobre privacidade/i));
    expect(continuar()).toBeEnabled();
  });

  it("o motivo e o comentário (sem os espaços das pontas) vão no pedido", () => {
    render(<ExcluirMinhaConta />);
    abrir();
    fireEvent.click(screen.getByLabelText(/Falta uma função de que preciso/i));
    fireEvent.change(screen.getByLabelText(/Quer contar mais\?/i), { target: { value: "  queria exportar a rede  " } });
    fireEvent.click(continuar());
    fireEvent.change(screen.getByLabelText(/digite:/i), { target: { value: "dona@exemplo.com" } });
    fireEvent.change(screen.getByLabelText(/Sua senha/i), { target: { value: "minha-senha" } });
    fireEvent.click(confirmar());
    expect(duble.mutate).toHaveBeenCalledWith({
      senha: "minha-senha", confirmacao: "dona@exemplo.com", motivo: "falta_funcao", comentario: "queria exportar a rede",
    });
  });

  it("Voltar devolve ao motivo sem perder a escolha", () => {
    render(<ExcluirMinhaConta />);
    irAConfirmacao(/A plataforma é difícil de usar/i);
    fireEvent.click(screen.getByRole("button", { name: /^Voltar$/i }));
    expect(screen.getByLabelText(/A plataforma é difícil de usar/i)).toBeChecked();
  });
});
