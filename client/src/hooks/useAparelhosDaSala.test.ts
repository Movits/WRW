import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { situacaoPeloErro, useAparelhosDaSala } from "./useAparelhosDaSala";

/**
 * A câmera e o microfone da antessala (V2), com um navegador dublado: o que ele
 * pergunta e quantas vezes, qual aparelho falhou, e que nada fica ligado depois.
 */

class TrilhaDuble extends EventTarget {
  parada = false;
  constructor(readonly kind: "audio" | "video", readonly deviceId: string) { super(); }
  stop() { this.parada = true; }
  getSettings() { return { deviceId: this.deviceId }; }
}

type Pedido = { audio?: unknown; video?: unknown };
const erro = (nome: string) => Object.assign(new Error(nome), { name: nome });

let trilhas: TrilhaDuble[] = [];
let liberados: string[] = [];
const getUserMedia = vi.fn<(pedido: Pedido) => Promise<unknown>>();
const ouvintesDaTroca = new Set<() => void>();
const LISTA = [
  { kind: "videoinput", deviceId: "cam-padrao", label: "Câmera do notebook" },
  { kind: "videoinput", deviceId: "cam-usb", label: "" },
  { kind: "audioinput", deviceId: "mic-padrao", label: "Microfone do notebook" },
  { kind: "audiooutput", deviceId: "caixa", label: "Caixa" },
  { kind: "videoinput", deviceId: "", label: "" },
];
let lista = LISTA;

const idPedido = (parte: unknown) => (parte as { deviceId?: { exact?: string } } | undefined)?.deviceId?.exact;
/** O fluxo que o navegador daria para o pedido. */
function fluxo({ audio, video }: Pedido) {
  const novas = [
    ...(audio ? [new TrilhaDuble("audio", idPedido(audio) ?? "mic-padrao")] : []),
    ...(video ? [new TrilhaDuble("video", idPedido(video) ?? "cam-padrao")] : []),
  ];
  trilhas.push(...novas);
  return {
    getAudioTracks: () => novas.filter(trilha => trilha.kind === "audio"),
    getVideoTracks: () => novas.filter(trilha => trilha.kind === "video"),
  };
}
const vivas = (tipo?: "audio" | "video") => trilhas.filter(trilha => !trilha.parada && (!tipo || trilha.kind === tipo));
const pedidos = () => getUserMedia.mock.calls.map(([{ audio, video }]) => (audio && video ? "os dois" : audio ? "microfone" : "câmera"));

beforeEach(() => {
  trilhas = [];
  liberados = [];
  lista = LISTA;
  ouvintesDaTroca.clear();
  getUserMedia.mockImplementation(async pedido => fluxo(pedido));
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => lista,
      addEventListener: (_: string, ouvinte: () => void) => ouvintesDaTroca.add(ouvinte),
      removeEventListener: (_: string, ouvinte: () => void) => ouvintesDaTroca.delete(ouvinte),
    },
    permissions: { query: async ({ name }: { name: string }) => ({ state: liberados.includes(name) ? "granted" : "denied" }) },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

function montar(ativo = true) {
  return renderHook(({ ligado }) => useAparelhosDaSala(ligado), { initialProps: { ligado: ativo } });
}
async function pronta() {
  const tela = montar();
  await waitFor(() => expect(tela.result.current.aparelhos.camera.situacao).toBe("pronto"));
  await waitFor(() => expect(tela.result.current.listas.camera).toHaveLength(2));
  return tela;
}

describe("abrir", () => {
  it("pede os dois de uma vez (uma pergunta só), mostra os abertos e lista só o que dá para escolher", async () => {
    const { result } = await pronta();
    expect(pedidos()).toEqual(["os dois"]);
    // Sem escolha ainda, a câmera da frente no celular.
    expect(getUserMedia.mock.calls[0][0]).toMatchObject({ audio: true, video: { facingMode: "user" } });
    expect(result.current.aparelhos).toMatchObject({
      camera: { ligado: true, id: "cam-padrao", situacao: "pronto" },
      microfone: { ligado: true, id: "mic-padrao", situacao: "pronto" },
    });
    expect(result.current.listas.camera.map(aparelho => aparelho.deviceId)).toEqual(["cam-padrao", "cam-usb"]);
    expect(result.current.listas.microfone.map(aparelho => aparelho.deviceId)).toEqual(["mic-padrao"]);
  });

  it("inativa, não pede nada", () => {
    montar(false);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("sem câmera no computador: descobre qual falhou, e o microfone funciona", async () => {
    getUserMedia.mockImplementation(async pedido => { if (pedido.video) throw erro("NotFoundError"); return fluxo(pedido); });
    const { result } = montar();
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("ausente"));
    expect(result.current.aparelhos.microfone.situacao).toBe("pronto");
    expect(pedidos()).toEqual(["os dois", "microfone", "câmera"]);
    expect(vivas("audio")).toHaveLength(1);
  });

  it("câmera em uso por outro programa: diz isso, e o microfone funciona", async () => {
    getUserMedia.mockImplementation(async pedido => { if (pedido.video) throw erro("NotReadableError"); return fluxo(pedido); });
    const { result } = montar();
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("em-uso"));
    expect(result.current.aparelhos.microfone.situacao).toBe("pronto");
  });

  it("permissão negada: só tenta de novo o que já está liberado, sem abrir outra pergunta", async () => {
    liberados = ["microphone"];
    getUserMedia.mockImplementation(async pedido => { if (pedido.video) throw erro("NotAllowedError"); return fluxo(pedido); });
    const { result } = montar();
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("bloqueado"));
    expect(result.current.aparelhos.microfone.situacao).toBe("pronto");
    expect(pedidos()).toEqual(["os dois", "microfone"]);
  });

  it("os dois negados, ou o navegador que não diz as permissões: uma pergunta só, e os dois ficam bloqueados", async () => {
    getUserMedia.mockRejectedValue(erro("NotAllowedError"));
    vi.stubGlobal("navigator", { ...navigator, permissions: undefined });
    const { result } = montar();
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("bloqueado"));
    await waitFor(() => expect(result.current.aparelhos.microfone.situacao).toBe("bloqueado"));
    expect(pedidos()).toEqual(["os dois"]);
  });

  it("depois de liberar no navegador, tentar de novo abre só aquele aparelho", async () => {
    getUserMedia.mockRejectedValue(erro("NotAllowedError"));
    const { result } = montar();
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("bloqueado"));
    getUserMedia.mockImplementation(async pedido => fluxo(pedido));
    act(() => result.current.tentarDeNovo("camera"));
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("pronto"));
    expect(pedidos().at(-1)).toBe("câmera");
    expect(result.current.aparelhos.microfone.situacao).toBe("bloqueado");
  });

  it("cada erro do navegador tem a situação dele, também os nomes antigos e o que não se conhece", () => {
    const casos: [string, string][] = [
      ["NotAllowedError", "bloqueado"], ["SecurityError", "bloqueado"], ["PermissionDeniedError", "bloqueado"],
      ["NotFoundError", "ausente"], ["OverconstrainedError", "ausente"], ["DevicesNotFoundError", "ausente"],
      ["NotReadableError", "em-uso"], ["AbortError", "em-uso"], ["TrackStartError", "em-uso"], ["TypeError", "erro"],
    ];
    for (const [nome, situacao] of casos) expect(situacaoPeloErro(erro(nome)), nome).toBe(situacao);
    expect(situacaoPeloErro(undefined)).toBe("erro");
  });
});

describe("ligar, desligar e trocar", () => {
  it("desligar solta o aparelho (a luz da câmera apaga); ligar abre de novo o mesmo", async () => {
    const { result } = await pronta();
    act(() => result.current.alternar("camera"));
    expect(result.current.aparelhos.camera).toMatchObject({ ligado: false, situacao: "desligado", trilha: null, id: "cam-padrao" });
    expect(vivas("video")).toHaveLength(0);
    expect(vivas("audio")).toHaveLength(1);
    act(() => result.current.alternar("camera"));
    await waitFor(() => expect(result.current.aparelhos.camera.situacao).toBe("pronto"));
    expect(idPedido(getUserMedia.mock.lastCall![0].video)).toBe("cam-padrao");
    expect(vivas("video")).toHaveLength(1);
  });

  it("escolher outra câmera solta a anterior antes e abre exatamente a escolhida, sem mexer no microfone", async () => {
    const { result } = await pronta();
    const anterior = vivas("video")[0];
    let soltaAntes = false;
    getUserMedia.mockImplementationOnce(async pedido => { soltaAntes = anterior.parada; return fluxo(pedido); });
    act(() => result.current.escolher("camera", "cam-usb"));
    await waitFor(() => expect(result.current.aparelhos.camera).toMatchObject({ id: "cam-usb", situacao: "pronto" }));
    expect(soltaAntes).toBe(true);
    expect(getUserMedia.mock.lastCall![0]).toMatchObject({ audio: false, video: { deviceId: { exact: "cam-usb" } } });
    expect(vivas("audio")).toHaveLength(1);
  });

  it("o escolhido que já não existe cai no padrão do navegador, uma vez", async () => {
    const { result } = await pronta();
    getUserMedia.mockImplementation(async pedido => {
      if (idPedido(pedido.video) === "cam-usb") throw erro("OverconstrainedError");
      return fluxo(pedido);
    });
    act(() => result.current.escolher("camera", "cam-usb"));
    await waitFor(() => expect(result.current.aparelhos.camera).toMatchObject({ id: "cam-padrao", situacao: "pronto" }));
    expect(pedidos()).toEqual(["os dois", "câmera", "câmera"]);
  });

  it("o fone desconectado avisa, e plugar um aparelho atualiza a lista", async () => {
    const { result } = await pronta();
    act(() => { vivas("audio")[0].dispatchEvent(new Event("ended")); });
    expect(result.current.aparelhos.microfone).toMatchObject({ situacao: "ausente", trilha: null });
    lista = [...LISTA, { kind: "audioinput", deviceId: "mic-novo", label: "Fone" }];
    await act(async () => { for (const ouvinte of ouvintesDaTroca) ouvinte(); });
    expect(result.current.listas.microfone.map(aparelho => aparelho.deviceId)).toEqual(["mic-padrao", "mic-novo"]);
  });

  it("a câmera que abre depois de a pessoa desligá-la é solta, e não aparece", async () => {
    const { result } = await pronta();
    act(() => result.current.alternar("camera"));
    let abrir: () => void = () => undefined;
    getUserMedia.mockImplementationOnce(pedido => new Promise(pronto => { abrir = () => pronto(fluxo(pedido)); }));
    act(() => result.current.alternar("camera"));
    expect(result.current.aparelhos.camera.situacao).toBe("abrindo");
    act(() => result.current.alternar("camera"));
    await act(async () => { abrir(); });
    expect(result.current.aparelhos.camera).toMatchObject({ ligado: false, situacao: "desligado", trilha: null });
    expect(vivas("video")).toHaveLength(0);
  });
});

describe("sair da antessala", () => {
  it("entrar na chamada solta os dois, guarda as escolhas e, ao voltar, abre só o que estava ligado", async () => {
    const { result, rerender } = await pronta();
    act(() => result.current.escolher("microfone", "mic-padrao"));
    act(() => result.current.alternar("camera"));
    await waitFor(() => expect(result.current.aparelhos.microfone.situacao).toBe("pronto"));
    rerender({ ligado: false });
    expect(vivas()).toHaveLength(0);
    expect(ouvintesDaTroca.size).toBe(0);
    expect(result.current.aparelhos).toMatchObject({
      microfone: { ligado: true, id: "mic-padrao", trilha: null },
      camera: { ligado: false, id: "cam-padrao", situacao: "desligado", trilha: null },
    });
    getUserMedia.mockClear();
    rerender({ ligado: true });
    await waitFor(() => expect(result.current.aparelhos.microfone.situacao).toBe("pronto"));
    expect(pedidos()).toEqual(["microfone"]);
    expect(idPedido(getUserMedia.mock.lastCall![0].audio)).toBe("mic-padrao");
  });

  it("sair da página no meio da pergunta do navegador não deixa nada ligado quando a pessoa responde", async () => {
    let responder: () => void = () => undefined;
    getUserMedia.mockImplementationOnce(pedido => new Promise(pronto => { responder = () => pronto(fluxo(pedido)); }));
    const { unmount } = montar();
    unmount();
    await act(async () => { responder(); });
    expect(trilhas).toHaveLength(2);
    expect(vivas()).toHaveLength(0);
  });
});
