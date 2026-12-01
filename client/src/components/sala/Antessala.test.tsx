import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Aparelho, AparelhosDaSala } from "@/hooks/useAparelhosDaSala";
import { Antessala } from "./Antessala";

/** A antessala (V2) na tela: a prévia, os avisos de cada aparelho, a escolha e o Entrar. */

const duble = vi.hoisted(() => ({ degrau: 0 }));
vi.mock("@/hooks/useVolumeDaTrilha", () => ({ DEGRAUS_DO_VOLUME: 5, useVolumeDaTrilha: () => duble.degrau }));

beforeEach(() => {
  duble.degrau = 0;
  vi.stubGlobal("MediaStream", class { constructor(readonly trilhas: unknown[]) {} });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
});

const trilha = { id: "t", getSettings: () => ({}) } as unknown as MediaStreamTrack;
const PRONTO: Aparelho = { ligado: true, id: "padrao", situacao: "pronto", trilha };
const lista = (...nomes: string[]) => nomes.map((label, i) => ({ deviceId: i ? `outro-${i}` : "padrao", label })) as MediaDeviceInfo[];

function abrir({ camera = {}, microfone = {}, listas = {}, entrando = false, erro = null as string | null } = {} as {
  camera?: Partial<Aparelho>; microfone?: Partial<Aparelho>; listas?: Partial<AparelhosDaSala["listas"]>; entrando?: boolean; erro?: string | null;
}) {
  const dados: AparelhosDaSala = {
    aparelhos: { camera: { ...PRONTO, ...camera }, microfone: { ...PRONTO, ...microfone } },
    listas: { camera: lista("Câmera do notebook", ""), microfone: lista("Microfone do notebook"), ...listas },
    alternar: vi.fn(), escolher: vi.fn(), tentarDeNovo: vi.fn(),
  };
  const aoEntrar = vi.fn();
  const aoCancelar = vi.fn();
  return { ...render(<Antessala dados={dados} entrando={entrando} erro={erro} aoEntrar={aoEntrar} aoCancelar={aoCancelar}/>), dados, aoEntrar, aoCancelar };
}

describe("a antessala", () => {
  it("mostra a prévia espelhada e muda, e liga e desliga cada aparelho", () => {
    const { container, dados } = abrir();
    const video = container.querySelector("video")!;
    expect(video).toHaveClass("-scale-x-100");
    expect(video.muted).toBe(true);
    const previa = within(screen.getByRole("group", { name: "Prévia da sua câmera" }));
    fireEvent.click(previa.getByRole("button", { name: "Desligar o microfone" }));
    fireEvent.click(previa.getByRole("button", { name: "Desligar a câmera" }));
    expect(dados.alternar).toHaveBeenNthCalledWith(1, "microfone");
    expect(dados.alternar).toHaveBeenNthCalledWith(2, "camera");
  });

  it("diz se a câmera está abrindo ou desligada", () => {
    const { unmount } = abrir({ camera: { situacao: "abrindo", trilha: null } });
    expect(screen.getByText("Abrindo a câmera…")).toBeInTheDocument();
    unmount();
    abrir({ camera: { ligado: false, situacao: "desligado", trilha: null } });
    expect(screen.getByText("Câmera desligada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ligar a câmera" })).toBeInTheDocument();
  });

  it("lista os aparelhos pelo nome (ou um número, quando o navegador não o dá) e escolhe pelo id", () => {
    const { dados } = abrir();
    const camera = screen.getByRole("combobox", { name: "Câmera" });
    expect(within(camera).getAllByRole("option").map(opcao => opcao.textContent)).toEqual(["Câmera do notebook", "Câmera 2"]);
    expect(camera).toHaveValue("padrao");
    fireEvent.change(camera, { target: { value: "outro-1" } });
    expect(dados.escolher).toHaveBeenCalledWith("camera", "outro-1");
  });

  it("sem permissão não há lista para escolher; com o aparelho aberto fora dela, nenhum fica marcado por engano", () => {
    const { unmount } = abrir({ listas: { microfone: [] } });
    expect(screen.getByRole("combobox", { name: "Microfone" })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Nenhum aparelho para escolher" })).toBeInTheDocument();
    unmount();
    abrir({ microfone: { id: "virtual" } });
    expect(screen.getByRole("combobox", { name: "Microfone" })).toHaveValue("");
    expect(screen.getByRole("option", { name: "Escolha um aparelho" })).toBeInTheDocument();
  });

  it.each([
    ["bloqueado", "A câmera está bloqueada.", "O microfone está bloqueado."],
    ["ausente", "Nenhuma câmera foi encontrada.", "Nenhum microfone foi encontrado."],
    ["em-uso", "A câmera não abriu.", "O microfone não abriu."],
    ["erro", "Não foi possível abrir a câmera.", "Não foi possível abrir o microfone."],
  ] as const)("%s: diz qual dos dois é, com o tentar de novo de cada um, e o Entrar continua valendo", (situacao, daCamera, doMicrofone) => {
    const { dados, aoEntrar } = abrir({ camera: { situacao, trilha: null }, microfone: { situacao, trilha: null } });
    const [camera, microfone] = screen.getAllByRole("alert");
    expect(camera).toHaveTextContent(daCamera);
    expect(microfone).toHaveTextContent(doMicrofone);
    fireEvent.click(screen.getByRole("button", { name: "Tentar a câmera de novo" }));
    fireEvent.click(screen.getByRole("button", { name: "Tentar o microfone de novo" }));
    expect(dados.tentarDeNovo).toHaveBeenNthCalledWith(1, "camera");
    expect(dados.tentarDeNovo).toHaveBeenNthCalledWith(2, "microfone");
    fireEvent.click(screen.getByRole("button", { name: "Entrar na sala" }));
    expect(aoEntrar).toHaveBeenCalledTimes(1);
  });

  it("a barra do microfone segue o volume, com a frase do teste; sem microfone pronto, não aparece", () => {
    duble.degrau = 3;
    const { unmount } = abrir();
    expect(screen.getByTestId("barra-do-microfone").dataset.degrau).toBe("3");
    expect(screen.getByTestId("barra-do-microfone").querySelectorAll(".bg-emerald-400")).toHaveLength(3);
    expect(screen.getByText(/a barra se mexe quando o microfone capta a sua voz/)).toBeInTheDocument();
    unmount();
    abrir({ microfone: { situacao: "bloqueado", trilha: null } });
    expect(screen.queryByTestId("barra-do-microfone")).not.toBeInTheDocument();
  });

  it("entrando: só o cancelar funciona, e a prévia diz o que está acontecendo", () => {
    const { aoCancelar } = abrir({ entrando: true, camera: { situacao: "abrindo", trilha: null } });
    expect(screen.getByRole("status")).toHaveTextContent("Entrando na sala…");
    expect(screen.queryByText("Abrindo a câmera…")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Entrar na sala" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desligar a câmera" })).not.toBeInTheDocument();
    for (const escolha of screen.getAllByRole("combobox")) expect(escolha).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  it("o motivo da entrada que falhou aparece como alerta, com o Entrar logo abaixo", () => {
    abrir({ erro: "A sala está cheia. Tente de novo quando alguém sair." });
    expect(screen.getByRole("alert")).toHaveTextContent("A sala está cheia.");
    expect(screen.getByRole("button", { name: "Entrar na sala" })).toBeEnabled();
  });
});
