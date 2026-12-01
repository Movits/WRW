import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EstadoDaChamada, PessoaNaSala } from "@/lib/sala-do-daily";
import { ChamadaNaTela, gradeDaSala, nomeNaTela } from "./ChamadaNaTela";

/**
 * A chamada na tela (V2): quem aparece e como, a tela compartilhada, os botões
 * e o som. O navegador não toca nada aqui: os elementos de mídia são dublês.
 */

const tocar = vi.fn<(elemento: HTMLMediaElement) => Promise<void>>();

beforeEach(() => {
  tocar.mockImplementation(async () => undefined);
  vi.stubGlobal("MediaStream", class { constructor(readonly trilhas: unknown[]) {} });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) { return tocar(this); });
});
afterEach(() => { vi.unstubAllGlobals(); });

const trilha = (id: string, facingMode?: string) => ({ id, getSettings: () => ({ facingMode }) }) as unknown as MediaStreamTrack;
const pessoa = (id: string, parte: Partial<PessoaNaSala> = {}): PessoaNaSala => ({
  id, presenca: null, nome: `Pessoa ${id}`, local: false, camera: null, cameraLigada: false, microfoneLigado: true, voz: null, tela: null, somDaTela: null, ...parte,
});
const EU = pessoa("eu", { nome: "Clara", local: true });

function abrir(parte: Partial<EstadoDaChamada> = {}, outras: Partial<Parameters<typeof ChamadaNaTela>[0]> = {}) {
  const acoes = {
    aoDispensarAviso: vi.fn(), aoLigarCamera: vi.fn(), aoLigarMicrofone: vi.fn(),
    aoCompartilhar: vi.fn(), aoPararDeCompartilhar: vi.fn(), aoSair: vi.fn(),
  };
  const estado: EstadoDaChamada = { pessoas: [EU], quemFala: null, reconectando: false, podeCompartilhar: true, ...parte };
  const tela = render(<ChamadaNaTela estado={estado} horario={<p>até 21:30</p>} aviso={null} {...acoes} {...outras}/>);
  return { ...tela, ...acoes };
}
const quadros = () => within(screen.getByRole("list", { name: "Pessoas na sala" })).getAllByRole("listitem");

describe("o que só a dona tem (V3)", () => {
  it("o Tirar aparece só nos quadros com presença e leva a certa, mesmo com nomes iguais", () => {
    const aoTirar = vi.fn();
    abrir({ pessoas: [EU, pessoa("b", { nome: "Ana", presenca: "p-b" }), pessoa("c", { nome: "Ana", presenca: "p-c" })] }, { aoTirar });
    const [eu, , outra] = quadros();
    expect(within(eu).queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(within(outra).getByRole("button", { name: "Tirar Ana da sala" }));
    expect(aoTirar.mock.calls).toEqual([[{ presenca: "p-c", nome: "Ana" }]]);
  });

  it("sem as ações da dona, não há Tirar nem painel", () => {
    abrir({ pessoas: [EU, pessoa("b", { presenca: "p-b" })] });
    expect(screen.queryByRole("button", { name: /Tirar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerenciar a sala" })).not.toBeInTheDocument();
  });

  it("fechar o painel não o desmonta: o link recém-criado, que só aparece uma vez, continua lá", () => {
    abrir({}, { painelDaDona: <input aria-label="link" defaultValue="link-novo"/> });
    const botao = screen.getByRole("button", { name: "Gerenciar a sala" });
    fireEvent.click(botao);
    const campo = screen.getByRole("textbox", { name: "link" });
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(campo).not.toBeVisible();
    fireEvent.click(botao);
    expect(screen.getByRole("textbox", { name: "link" })).toBe(campo);
  });
});

describe("as pessoas", () => {
  it("cada uma com o nome, a própria marcada com (você), e a conta sem nome como Participante", () => {
    abrir({ pessoas: [EU, pessoa("b"), pessoa("c", { nome: "" })] });
    expect(quadros().map(quadro => quadro.textContent)).toEqual([
      expect.stringContaining("Clara (você)"), expect.stringContaining("Pessoa b"), expect.stringContaining("Participante"),
    ]);
    const t = (chave: string) => chave;
    expect(nomeNaTela({ nome: "", local: true }, t)).toBe("salaDeVideo.pessoas.voce");
  });

  it("o microfone desligado aparece também para quem usa leitor de tela, e não só pelo ícone", () => {
    abrir({ pessoas: [EU, pessoa("b", { microfoneLigado: false })] });
    const [eu, outra] = quadros();
    expect(within(eu).queryByText("microfone desligado")).not.toBeInTheDocument();
    expect(within(outra).getByText("microfone desligado")).toBeInTheDocument();
  });

  it("sem câmera, a inicial do nome (inteira, mesmo com acento ou emoji); com câmera, o vídeo mudo", () => {
    const { container } = abrir({ pessoas: [pessoa("eu", { nome: "élida", local: true }), pessoa("b", { camera: trilha("cam") })] });
    const [eu, outra] = quadros();
    expect(within(eu).getByText("É")).toBeInTheDocument();
    expect(outra.querySelector("video")).not.toBeNull();
    for (const video of Array.from(container.querySelectorAll("video"))) expect(video.muted).toBe(true);
  });

  it("só a própria câmera da frente fica espelhada; a de trás do celular e a das outras, não", () => {
    abrir({ pessoas: [pessoa("eu", { local: true, camera: trilha("frente", "user") }), pessoa("b", { camera: trilha("outra", "user") })] });
    const [eu, outra] = quadros();
    expect(eu.querySelector("video")).toHaveClass("-scale-x-100");
    expect(outra.querySelector("video")).not.toHaveClass("-scale-x-100");
  });

  it("a câmera de trás não espelha", () => {
    abrir({ pessoas: [pessoa("eu", { local: true, camera: trilha("tras", "environment") })] });
    expect(quadros()[0].querySelector("video")).not.toHaveClass("-scale-x-100");
  });

  it("quem fala tem o destaque; sozinha na sala, ninguém", () => {
    const { unmount } = abrir({ pessoas: [EU, pessoa("b")], quemFala: "b" });
    expect(quadros().map(quadro => quadro.dataset.falando)).toEqual([undefined, "true"]);
    unmount();
    abrir({ pessoas: [EU], quemFala: "eu" });
    expect(quadros()[0].dataset.falando).toBeUndefined();
    expect(screen.getByText("Por enquanto, só você está na sala.")).toBeInTheDocument();
  });

  it("a grade cabe de 1 a 8 pessoas, sem linha vazia", () => {
    expect(Array.from({ length: 8 }, (_, i) => gradeDaSala(i + 1)).map(({ noCelular, colunas, linhas }) => `${noCelular}|${colunas}x${linhas}`))
      .toEqual(["1|1x1", "1|2x1", "1|2x2", "2|2x2", "2|3x2", "2|3x2", "2|4x2", "2|4x2"]);
    expect(gradeDaSala(0).linhas).toBe(1);
  });
});

describe("a tela compartilhada", () => {
  it("a de outra pessoa vem em destaque, inteira e com o nome de quem a mostra; todo mundo segue na lista", () => {
    abrir({ pessoas: [EU, pessoa("b", { tela: trilha("tela-b"), somDaTela: trilha("som-b") })] });
    const figura = screen.getByRole("figure", { name: "Tela de Pessoa b" });
    expect(figura.querySelector("video")).toHaveClass("object-contain");
    expect(quadros()).toHaveLength(2);
  });

  it("duas ao mesmo tempo aparecem as duas", () => {
    abrir({ pessoas: [EU, pessoa("b", { tela: trilha("1") }), pessoa("c", { tela: trilha("2") })] });
    expect(screen.getAllByRole("figure")).toHaveLength(2);
  });

  it("a própria não volta para quem a mostra (o espelho sem fim): no lugar, a faixa com o parar", () => {
    const { aoPararDeCompartilhar, aoCompartilhar } = abrir({ pessoas: [{ ...EU, tela: trilha("minha") }] });
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
    expect(screen.getByText("Você está compartilhando a sua tela com a sala.")).toBeInTheDocument();
    const botoes = screen.getAllByRole("button", { name: "Parar de compartilhar" });
    expect(botoes).toHaveLength(2);
    for (const botao of botoes) fireEvent.click(botao);
    expect(aoPararDeCompartilhar).toHaveBeenCalledTimes(2);
    expect(aoCompartilhar).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Compartilhar a tela" })).not.toBeInTheDocument();
  });

  it("no computador há o botão, chamado no próprio toque (o navegador exige); no celular, não", () => {
    const { unmount, aoCompartilhar } = abrir();
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar a tela" }));
    expect(aoCompartilhar).toHaveBeenCalledTimes(1);
    unmount();
    abrir({ podeCompartilhar: false });
    expect(screen.queryByRole("button", { name: "Compartilhar a tela" })).not.toBeInTheDocument();
  });
});

describe("os botões e os avisos", () => {
  it("o nome do botão diz o que o toque faz, e o toque pede o contrário do estado de agora", () => {
    const { unmount, aoLigarMicrofone, aoLigarCamera, aoSair } = abrir({ pessoas: [{ ...EU, cameraLigada: false }] });
    fireEvent.click(screen.getByRole("button", { name: "Desligar o microfone" }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar a câmera" }));
    fireEvent.click(screen.getByRole("button", { name: "Sair da sala" }));
    expect(aoLigarMicrofone).toHaveBeenCalledWith(false);
    expect(aoLigarCamera).toHaveBeenCalledWith(true);
    expect(aoSair).toHaveBeenCalledTimes(1);
    unmount();
    const outra = abrir({ pessoas: [{ ...EU, microfoneLigado: false, cameraLigada: true }] });
    fireEvent.click(screen.getByRole("button", { name: "Ligar o microfone" }));
    fireEvent.click(screen.getByRole("button", { name: "Desligar a câmera" }));
    expect(outra.aoLigarMicrofone).toHaveBeenCalledWith(true);
    expect(outra.aoLigarCamera).toHaveBeenCalledWith(false);
  });

  it("a conexão que cai, o aparelho e a tela que falham aparecem; o aviso fecha no X", () => {
    const { unmount, aoDispensarAviso } = abrir({ reconectando: true }, { aviso: "aparelho" });
    expect(screen.getByText("A conexão caiu. Reconectando…")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("A câmera ou o microfone não abriu.");
    fireEvent.click(screen.getByRole("button", { name: "Fechar o aviso" }));
    expect(aoDispensarAviso).toHaveBeenCalledTimes(1);
    unmount();
    abrir({}, { aviso: "tela" });
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível compartilhar a tela.");
  });

  it("ao entrar, o foco vai ao título (o botão Entrar saiu da tela), e o horário aparece", () => {
    abrir();
    expect(screen.getByRole("heading", { name: "Sala de vídeo" })).toHaveFocus();
    expect(screen.getByText("até 21:30")).toBeInTheDocument();
  });
});

describe("o som", () => {
  it("toca a voz das outras e o som da tela delas, num <audio> cada", async () => {
    const { container } = abrir({ pessoas: [EU, pessoa("b", { voz: trilha("voz-b"), tela: trilha("t"), somDaTela: trilha("som-b") }), pessoa("c", { voz: trilha("voz-c") })] });
    expect(container.querySelectorAll("audio")).toHaveLength(3);
    await act(async () => undefined);
    expect(screen.queryByRole("button", { name: "Ativar o som" })).not.toBeInTheDocument();
  });

  it("quando o navegador segura o som, um toque o ativa; se ele segurar de novo, o aviso volta", async () => {
    const bloqueado = Object.assign(new Error("autoplay"), { name: "NotAllowedError" });
    tocar.mockImplementation(async elemento => { if (elemento.tagName === "AUDIO") throw bloqueado; });
    abrir({ pessoas: [EU, pessoa("b", { voz: trilha("voz-b") })] });
    const ativar = await screen.findByRole("button", { name: "Ativar o som" });
    await act(async () => { fireEvent.click(ativar); });
    expect(await screen.findByRole("button", { name: "Ativar o som" })).toBeInTheDocument();
    tocar.mockImplementation(async () => undefined);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ativar o som" })); });
    expect(screen.queryByRole("button", { name: "Ativar o som" })).not.toBeInTheDocument();
  });

  it("quando a última voz sai, o aviso de som sai junto: não há mais o que ativar", async () => {
    tocar.mockImplementation(async elemento => { if (elemento.tagName === "AUDIO") throw Object.assign(new Error("autoplay"), { name: "NotAllowedError" }); });
    const { rerender } = abrir({ pessoas: [EU, pessoa("b", { voz: trilha("voz-b") })] });
    await screen.findByRole("button", { name: "Ativar o som" });
    rerender(<ChamadaNaTela estado={{ pessoas: [EU], quemFala: null, reconectando: false, podeCompartilhar: true }} horario={null} aviso={null}
      aoDispensarAviso={vi.fn()} aoLigarCamera={vi.fn()} aoLigarMicrofone={vi.fn()} aoCompartilhar={vi.fn()} aoPararDeCompartilhar={vi.fn()} aoSair={vi.fn()}/>);
    expect(screen.queryByRole("button", { name: "Ativar o som" })).not.toBeInTheDocument();
  });

  it("o play() interrompido porque a pessoa saiu não vira aviso de som", async () => {
    tocar.mockImplementation(async elemento => { if (elemento.tagName === "AUDIO") throw Object.assign(new Error("x"), { name: "AbortError" }); });
    abrir({ pessoas: [EU, pessoa("b", { voz: trilha("voz-b") })] });
    await act(async () => undefined);
    expect(screen.queryByRole("button", { name: "Ativar o som" })).not.toBeInTheDocument();
  });
});
