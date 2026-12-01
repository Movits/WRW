import type { DailyParticipant, DailyTrackState } from "@daily-co/daily-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O módulo que fala com o Daily (V2), com o SDK dublado: nenhum teste carrega o
 * de verdade, baixa o código da chamada nem fala com o Daily. O dublê segue os
 * tipos da 0.95.0 (DailyCall, DailyParticipant, os eventos) e a regra dela de um
 * objeto de chamada por vez.
 */

type Ouvinte = (evento?: unknown) => void;

class ChamadaDuble {
  ouvintes = new Map<string, Ouvinte[]>();
  destruida = false;
  participantes: Record<string, DailyParticipant> = {};
  join = vi.fn(async (_opcoes: unknown) => this.participantes);
  destroy = vi.fn(async () => { await duble.antesDeSoltar; this.destruida = true; duble.vivas -= 1; this.emitir("left-meeting"); });
  setLocalVideo = vi.fn();
  setLocalAudio = vi.fn();
  startScreenShare = vi.fn();
  stopScreenShare = vi.fn();
  on(nome: string, ouvinte: Ouvinte) {
    this.ouvintes.set(nome, [...(this.ouvintes.get(nome) ?? []), ouvinte]);
    return this;
  }
  emitir(nome: string, evento?: unknown) { for (const ouvinte of this.ouvintes.get(nome) ?? []) ouvinte(evento); }
  participants() {
    if (this.destruida) throw new Error("Use after destroy");
    return this.participantes;
  }
}

const duble = vi.hoisted(() => ({
  criadas: [] as unknown[],
  opcoes: [] as unknown[],
  vivas: 0,
  compartilha: true,
  antesDeSoltar: undefined as Promise<void> | undefined,
  preparar: null as null | ((chamada: unknown) => void),
}));
vi.mock("@daily-co/daily-js", () => ({
  default: {
    createCallObject: (opcoes: unknown) => {
      // O SDK de verdade lança quando já existe outro objeto de chamada.
      if (duble.vivas > 0) throw new Error("Duplicate DailyIframe instances are not allowed");
      duble.vivas += 1;
      const chamada = new ChamadaDuble();
      duble.opcoes.push(opcoes);
      duble.criadas.push(chamada);
      duble.preparar?.(chamada);
      return chamada;
    },
    supportedBrowser: () => ({ supported: true, mobile: !duble.compartilha, supportsScreenShare: duble.compartilha }),
  },
}));

const { entrarNaChamada, FalhaAoEntrar, fimPeloErro, navegadorFazChamada, pessoasDaChamada } = await import("./sala-do-daily");

const trilha = (id: string) => ({ id }) as unknown as MediaStreamTrack;
const desligada: DailyTrackState = { subscribed: true, state: "off", off: { byUser: true } };
const tocando = (id: string): DailyTrackState => ({ subscribed: true, state: "playable", track: trilha(id), persistentTrack: trilha(id) });

function participante(id: string, parte: Partial<DailyParticipant> & { trilhas?: Partial<DailyParticipant["tracks"]> } = {}): DailyParticipant {
  const { trilhas, ...resto } = parte;
  return {
    session_id: id, user_id: `presenca-${id}`, user_name: `Pessoa ${id}`, local: false, owner: false,
    joined_at: new Date(1_000), tracks: { audio: desligada, video: desligada, screenVideo: desligada, screenAudio: desligada, ...trilhas },
    ...resto,
  } as DailyParticipant;
}

const COMO = {
  url: "https://marquesa.daily.co/sala-abc", ficha: "ficha-de-mentira",
  camera: { ligada: true, id: "cam-1" }, microfone: { ligado: false, id: "mic-1" },
};

function ouvir() {
  return { aoMudar: vi.fn(), aoTerminar: vi.fn(), aoAvisar: vi.fn() };
}
const ultima = () => duble.criadas.at(-1) as ChamadaDuble;
const entrar = (ouvintes = ouvir(), sinal = new AbortController().signal) => entrarNaChamada(COMO, ouvintes, sinal);

beforeEach(() => {
  Object.assign(duble, { criadas: [], opcoes: [], vivas: 0, compartilha: true, antesDeSoltar: undefined, preparar: null });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); });

describe("entrar", () => {
  it("sem eval (a CSP da sala não tem 'unsafe-eval'), com o endereço, a ficha, os aparelhos pelo id e o que estava ligado", async () => {
    const chamada = await entrar();
    expect(duble.opcoes).toEqual([{ dailyConfig: { avoidEval: true } }]);
    expect(ultima().join).toHaveBeenCalledTimes(1);
    expect(ultima().join).toHaveBeenCalledWith({
      url: COMO.url, token: COMO.ficha, startVideoOff: false, startAudioOff: true, videoSource: "cam-1", audioSource: "mic-1",
    });
    await chamada.sair();
  });

  it("sem aparelho escolhido, o SDK usa o padrão: false travaria a câmera e o microfone a chamada inteira", async () => {
    const chamada = await entrarNaChamada(
      { ...COMO, camera: { ligada: false, id: null }, microfone: { ligado: false, id: null } }, ouvir(), new AbortController().signal,
    );
    const opcoes = ultima().join.mock.calls[0][0] as Record<string, unknown>;
    expect(opcoes).toEqual({ url: COMO.url, token: COMO.ficha, startVideoOff: true, startAudioOff: true });
    await chamada.sair();
  });

  it("a sala cheia, a sala que acabou e a rede fora viram o fim de cada uma, e tudo é solto", async () => {
    for (const [tipo, fim] of [["meeting-full", "cheia"], ["exp-room", "encerrada"], ["connection-error", "conexao"], ["not-allowed", "erro"]] as const) {
      duble.preparar = chamada => {
        const c = chamada as ChamadaDuble;
        c.join.mockImplementation(async () => { c.emitir("error", { error: { type: tipo, msg: "x" } }); throw new Error("x"); });
      };
      const ouvintes = ouvir();
      const erro = await entrar(ouvintes).catch(e => e);
      expect(erro).toBeInstanceOf(FalhaAoEntrar);
      expect(erro.fim).toBe(fim);
      expect(ultima().destroy).toHaveBeenCalledTimes(1);
      expect(duble.vivas).toBe(0);
      // Quem conta a falha da entrada é a exceção: o fim da chamada não é avisado também.
      expect(ouvintes.aoTerminar).not.toHaveBeenCalled();
    }
  });

  it("o join que falha sem dizer o motivo vira o erro geral, nunca a frase em inglês do SDK", async () => {
    duble.preparar = chamada => { (chamada as ChamadaDuble).join.mockRejectedValue(new Error("Meeting has ended")); };
    await expect(entrar()).rejects.toMatchObject({ fim: "erro" });
  });

  it("cancelar no meio da entrada solta a chamada na hora, mesmo com o join pendurado", async () => {
    duble.preparar = chamada => { (chamada as ChamadaDuble).join.mockReturnValue(new Promise(() => undefined)); };
    const controle = new AbortController();
    const entrada = entrar(ouvir(), controle.signal).catch(e => e);
    await vi.waitFor(() => expect(ultima()?.join).toHaveBeenCalled());
    controle.abort();
    expect(await entrada).toMatchObject({ fim: "cancelada" });
    expect(ultima().destroy).toHaveBeenCalledTimes(1);
    expect(duble.vivas).toBe(0);
  });

  it("cancelado antes de começar, nem cria a chamada; e a entrada seguinte funciona", async () => {
    const controle = new AbortController();
    controle.abort();
    await expect(entrar(ouvir(), controle.signal)).rejects.toMatchObject({ fim: "cancelada" });
    expect(duble.criadas).toHaveLength(0);
    const chamada = await entrar();
    await chamada.sair();
  });

  it("sair e entrar em seguida espera a anterior se soltar (o SDK só aceita uma por vez)", async () => {
    let liberar: () => void = () => undefined;
    duble.antesDeSoltar = new Promise(pronto => { liberar = pronto; });
    const primeira = await entrar();
    const saindo = primeira.sair();
    const segunda = entrar();
    await new Promise(pronto => setTimeout(pronto, 20));
    expect(duble.criadas).toHaveLength(1);
    liberar();
    await saindo;
    const chamada = await segunda;
    expect(duble.criadas).toHaveLength(2);
    await chamada.sair();
  });

  it("o destroy() pendurado não prende a pessoa fora: depois da espera, dá para tentar de novo", async () => {
    vi.useFakeTimers();
    const primeira = await entrar();
    ultima().destroy.mockReturnValue(new Promise(() => undefined));
    const saindo = primeira.sair();
    await vi.advanceTimersByTimeAsync(5_000);
    await saindo;
    duble.vivas = 0;
    const segunda = await entrar();
    expect(duble.criadas).toHaveLength(2);
    await segunda.sair();
  });

  it("o SDK que não cria a chamada vira o erro geral e não prende a próxima", async () => {
    duble.vivas = 1;
    await expect(entrar()).rejects.toMatchObject({ fim: "erro" });
    duble.vivas = 0;
    const chamada = await entrar();
    await chamada.sair();
  });
});

describe("as pessoas", () => {
  it("quem usa a tela vem primeiro; as outras, pela ordem de entrada, com empate decidido pelo id", () => {
    const pessoas = pessoasDaChamada({
      c: participante("c", { joined_at: new Date(3_000) }),
      b: participante("b", { joined_at: new Date(2_000) }),
      a: participante("a", { joined_at: new Date(2_000) }),
      local: participante("eu", { local: true, joined_at: new Date(9_000) }),
    });
    expect(pessoas.map(pessoa => pessoa.id)).toEqual(["eu", "a", "b", "c"]);
  });

  it("a câmera só aparece quando há imagem; a voz toca enquanto o microfone está ligado", () => {
    const [pessoa] = pessoasDaChamada({
      a: participante("a", { trilhas: { video: { ...tocando("v"), state: "loading" }, audio: { ...tocando("s"), state: "interrupted" } } }),
    });
    expect(pessoa).toMatchObject({ camera: null, cameraLigada: true, microfoneLigado: true });
    expect(pessoa.voz?.id).toBe("s");
    const [comImagem] = pessoasDaChamada({ a: participante("a", { trilhas: { video: tocando("v") } }) });
    expect(comImagem.camera?.id).toBe("v");
    // A trilha da câmera desligada ainda existe no SDK, mas não é imagem para mostrar.
    const [semImagem] = pessoasDaChamada({ a: participante("a", { trilhas: { video: { ...tocando("v"), state: "off" }, audio: { ...tocando("s"), state: "off" } } }) });
    expect(semImagem).toMatchObject({ camera: null, cameraLigada: false, voz: null, microfoneLigado: false });
  });

  it("a permissão negada conta como desligada", () => {
    const negada: DailyTrackState = { subscribed: true, state: "blocked", blocked: { byPermissions: true } };
    const [pessoa] = pessoasDaChamada({ local: participante("eu", { local: true, trilhas: { video: negada, audio: negada } }) });
    expect(pessoa).toMatchObject({ cameraLigada: false, microfoneLigado: false });
  });

  it("a própria voz e o som da própria tela não tocam; a tela das outras vem com o som", () => {
    const comTela = { audio: tocando("voz"), screenVideo: tocando("tela"), screenAudio: tocando("som") };
    const [eu, outra] = pessoasDaChamada({ local: participante("eu", { local: true, trilhas: comTela }), b: participante("b", { trilhas: comTela }) });
    expect(eu).toMatchObject({ voz: null, somDaTela: null });
    expect(eu.tela?.id).toBe("tela");
    expect(outra.voz?.id).toBe("voz");
    expect(outra.tela?.id).toBe("tela");
    expect(outra.somDaTela?.id).toBe("som");
  });

  it("não leva o papel à tela de ninguém, nem o identificador da presença à de quem não é a dona", () => {
    const daParticipante = pessoasDaChamada({ local: participante("eu", { local: true }), a: participante("a", { owner: true }) });
    expect(JSON.stringify(daParticipante)).not.toContain("presenca-");
    for (const pessoa of daParticipante) expect(pessoa).not.toHaveProperty("owner");
  });

  it("a dona recebe o identificador só das outras pessoas, para tirar a certa mesmo com nomes iguais", () => {
    const daDona = pessoasDaChamada({
      local: participante("eu", { local: true, owner: true }), a: participante("a", { user_name: "Ana" }), b: participante("b", { user_name: "Ana" }),
    });
    expect(daDona.map(({ nome, presenca }) => [nome, presenca])).toEqual([["Pessoa eu", null], ["Ana", "presenca-a"], ["Ana", "presenca-b"]]);
  });
});

describe("durante a chamada", () => {
  it("quem entra, quem fala e a conexão que cai e volta chegam à tela", async () => {
    const ouvintes = ouvir();
    const chamada = await entrar(ouvintes);
    expect(chamada.estado()).toEqual({ pessoas: [], quemFala: null, reconectando: false, podeCompartilhar: true });
    ultima().participantes = { a: participante("a") };
    ultima().emitir("participant-joined");
    expect(ouvintes.aoMudar.mock.lastCall![0].pessoas).toHaveLength(1);
    ultima().emitir("active-speaker-change", { activeSpeaker: { peerId: "a" } });
    expect(ouvintes.aoMudar.mock.lastCall![0].quemFala).toBe("a");
    ultima().emitir("network-connection", { type: "sfu", event: "interrupted" });
    ultima().emitir("network-connection", { type: "signaling", event: "interrupted" });
    ultima().emitir("network-connection", { type: "sfu", event: "connected" });
    expect(ouvintes.aoMudar.mock.lastCall![0].reconectando).toBe(true);
    ultima().emitir("network-connection", { type: "signaling", event: "connected" });
    expect(ouvintes.aoMudar.mock.lastCall![0].reconectando).toBe(false);
    // A ligação direta com uma pessoa que saiu não deixa a tela "reconectando" para sempre.
    ultima().emitir("network-connection", { type: "peer-to-peer", event: "interrupted", session_id: "a" });
    expect(chamada.estado().reconectando).toBe(false);
    await chamada.sair();
  });

  it("ligar e desligar a câmera e o microfone", async () => {
    const chamada = await entrar();
    chamada.ligarCamera(false);
    chamada.ligarMicrofone(true);
    expect(ultima().setLocalVideo).toHaveBeenCalledWith(false);
    expect(ultima().setLocalAudio).toHaveBeenCalledWith(true);
    await chamada.sair();
  });

  it("compartilhar a tela: o som é só o da aba, sem a própria sala na lista, e com o texto nítido", async () => {
    const chamada = await entrar();
    chamada.compartilharTela();
    expect(ultima().startScreenShare).toHaveBeenCalledWith({
      displayMediaOptions: { audio: true, systemAudio: "exclude", selfBrowserSurface: "exclude", surfaceSwitching: "include" },
      screenVideoSendSettings: "detail-optimized",
    });
    chamada.pararDeCompartilhar();
    expect(ultima().stopScreenShare).toHaveBeenCalledTimes(1);
    await chamada.sair();
  });

  it("o celular não compartilha: quem diz é o SDK", async () => {
    duble.compartilha = false;
    const chamada = await entrar();
    expect(chamada.estado().podeCompartilhar).toBe(false);
    await chamada.sair();
  });

  it("o aparelho que falha DURANTE a entrada também vira aviso: a pessoa entra sabendo que não é ouvida", async () => {
    duble.preparar = chamada => {
      const c = chamada as ChamadaDuble;
      c.join.mockImplementation(async () => { c.emitir("camera-error", { error: { type: "mic-in-use" } }); return c.participantes; });
    };
    const ouvintes = ouvir();
    const chamada = await entrar(ouvintes);
    expect(ouvintes.aoAvisar.mock.calls).toEqual([["aparelho"]]);
    await chamada.sair();
  });

  it("o aparelho ou a tela que falham viram aviso; fechar a escolha da tela e os outros erros menores, não", async () => {
    const ouvintes = ouvir();
    const chamada = await entrar(ouvintes);
    ultima().emitir("camera-error", { error: { type: "cam-in-use" } });
    ultima().emitir("nonfatal-error", { type: "screen-share-error", details: { category: "permissions" } });
    ultima().emitir("nonfatal-error", { type: "input-settings-error" });
    ultima().emitir("local-screen-share-canceled");
    expect(ouvintes.aoAvisar.mock.calls).toEqual([["aparelho"], ["tela"]]);
    await chamada.sair();
  });
});

describe("o fim", () => {
  it("a sala que fecha avisa uma vez só (o left-meeting vem depois do erro), solta tudo e guarda o último retrato", async () => {
    const ouvintes = ouvir();
    const chamada = await entrar(ouvintes);
    ultima().participantes = { a: participante("a") };
    ultima().emitir("participant-joined");
    ultima().emitir("error", { error: { type: "ejected", msg: "Meeting has ended" } });
    ultima().emitir("left-meeting");
    expect(ouvintes.aoTerminar.mock.calls).toEqual([["fora"]]);
    await vi.waitFor(() => expect(ultima().destruida).toBe(true));
    expect(chamada.estado().pessoas).toHaveLength(1);
    const chamadas = ouvintes.aoMudar.mock.calls.length;
    ultima().emitir("participant-left");
    expect(ouvintes.aoMudar).toHaveBeenCalledTimes(chamadas);
  });

  it("sair não conta como fim inesperado, e sair de novo ou comandar depois não faz nada", async () => {
    const ouvintes = ouvir();
    const chamada = await entrar(ouvintes);
    await chamada.sair();
    await chamada.sair();
    chamada.ligarCamera(true);
    chamada.compartilharTela();
    chamada.pararDeCompartilhar();
    expect(ultima().destroy).toHaveBeenCalledTimes(1);
    expect(ultima().setLocalVideo).not.toHaveBeenCalled();
    expect(ultima().startScreenShare).not.toHaveBeenCalled();
    expect(ouvintes.aoTerminar).not.toHaveBeenCalled();
  });

  it("cada erro do Daily tem o seu fim, e o desconhecido vira o erro geral", () => {
    // Tirada pela dona: a frase não afirma que a sala inteira fechou.
    expect(fimPeloErro("ejected")).toBe("fora");
    expect(fimPeloErro("exp-room")).toBe("encerrada");
    expect(fimPeloErro("no-room")).toBe("encerrada");
    expect(fimPeloErro("exp-token")).toBe("erro");
    expect(fimPeloErro("nbf-room")).toBe("erro");
    expect(fimPeloErro("end-of-life")).toBe("erro");
    expect(fimPeloErro(undefined)).toBe("erro");
    expect(fimPeloErro("novo-do-daily" as never)).toBe("erro");
  });
});

describe("o navegador", () => {
  it("precisa do WebRTC e da câmera ou do microfone", () => {
    // O jsdom não tem nenhum dos dois.
    expect(navegadorFazChamada()).toBe(false);
    vi.stubGlobal("RTCPeerConnection", class {});
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => undefined } });
    expect(navegadorFazChamada()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(navegadorFazChamada()).toBe(false);
    vi.unstubAllGlobals();
  });
});
