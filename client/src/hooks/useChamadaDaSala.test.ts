import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Chamada, ComoEntrar, EstadoDaChamada, OuvintesDaChamada } from "@/lib/sala-do-daily";

/**
 * A chamada na vida da página (V2): uma ficha por entrada, o cancelar, o fim
 * da sala e a saída da página, que sempre soltam a chamada. O módulo do Daily é
 * um dublê.
 */

class FalhaAoEntrarDuble extends Error {
  constructor(readonly fim: string) { super(fim); }
}
const duble = vi.hoisted(() => ({ entrarNaChamada: vi.fn() }));
vi.mock("@/lib/sala-do-daily", () => ({
  entrarNaChamada: (...partes: unknown[]) => duble.entrarNaChamada(...partes),
  get FalhaAoEntrar() { return FalhaAoEntrarDuble; },
}));
const { useChamadaDaSala } = await import("./useChamadaDaSala");

const ESTADO: EstadoDaChamada = { pessoas: [], quemFala: null, reconectando: false, podeCompartilhar: true };
const APARELHOS = { camera: { ligada: true, id: "cam" }, microfone: { ligado: false, id: null } };
const FICHA = { url: "https://marquesa.daily.co/sala-abc", ficha: "ficha" };

type Entrada = { como: ComoEntrar; ouvintes: OuvintesDaChamada; sinal: AbortSignal; pronta: (chamada: Chamada) => void; falhar: (erro: unknown) => void };
let entradas: Entrada[] = [];
const novaChamada = () => ({
  estado: vi.fn(() => ESTADO), ligarCamera: vi.fn(), ligarMicrofone: vi.fn(), compartilharTela: vi.fn(), pararDeCompartilhar: vi.fn(), sair: vi.fn(async () => undefined),
});

beforeEach(() => {
  entradas = [];
  duble.entrarNaChamada.mockImplementation((como: ComoEntrar, ouvintes: OuvintesDaChamada, sinal: AbortSignal) =>
    new Promise((pronta, falhar) => { entradas.push({ como, ouvintes, sinal, pronta, falhar }); }));
});

const montar = () => renderHook(() => useChamadaDaSala());
async function dentro() {
  const tela = montar();
  const chamada = novaChamada();
  await act(async () => { void tela.result.current.entrar(async () => FICHA, APARELHOS); });
  await act(async () => { entradas[0].pronta(chamada); });
  return { ...tela, chamada };
}

describe("entrar", () => {
  it("pede a ficha só na hora, entra com ela e com as escolhas, e mostra a chamada", async () => {
    const { result } = montar();
    const pedirFicha = vi.fn(async () => FICHA);
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: null });
    await act(async () => { void result.current.entrar(pedirFicha, APARELHOS); });
    expect(result.current.situacao).toEqual({ fase: "entrando" });
    expect(entradas[0].como).toEqual({ ...FICHA, ...APARELHOS });
    await act(async () => { entradas[0].pronta(novaChamada()); });
    expect(result.current.situacao).toEqual({ fase: "dentro", estado: ESTADO });
    act(() => entradas[0].ouvintes.aoMudar({ ...ESTADO, quemFala: "a" }));
    expect(result.current.situacao).toEqual({ fase: "dentro", estado: { ...ESTADO, quemFala: "a" } });
  });

  it("o aviso que chega durante a entrada continua na tela depois de entrar", async () => {
    const { result } = montar();
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    act(() => entradas[0].ouvintes.aoAvisar("aparelho"));
    await act(async () => { entradas[0].pronta(novaChamada()); });
    expect(result.current.situacao.fase).toBe("dentro");
    expect(result.current.aviso).toBe("aparelho");
  });

  it("dois toques no botão pedem uma ficha só: cada uma ocupa um lugar na sala", async () => {
    const { result } = montar();
    const pedirFicha = vi.fn(async () => FICHA);
    await act(async () => {
      void result.current.entrar(pedirFicha, APARELHOS);
      void result.current.entrar(pedirFicha, APARELHOS);
    });
    expect(pedirFicha).toHaveBeenCalledTimes(1);
    expect(entradas).toHaveLength(1);
  });

  it("a recusa do servidor e a falha da chamada voltam à antessala com o motivo, e dá para tentar de novo", async () => {
    const { result } = montar();
    const recusa = new Error("SALA_CHEIA");
    await act(async () => { await result.current.entrar(async () => { throw recusa; }, APARELHOS); });
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: recusa });
    expect(entradas).toHaveLength(0);
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    const falha = new FalhaAoEntrarDuble("conexao");
    await act(async () => { entradas[0].falhar(falha); });
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: falha });
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    expect(result.current.situacao).toEqual({ fase: "entrando" });
  });

  it("cancelar enquanto o servidor emite a ficha não entra na chamada", async () => {
    const { result } = montar();
    let responder: (ficha: typeof FICHA) => void = () => undefined;
    await act(async () => { void result.current.entrar(() => new Promise(pronto => { responder = pronto; }), APARELHOS); });
    act(() => result.current.voltarAAntessala());
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: null });
    await act(async () => { responder(FICHA); });
    expect(entradas).toHaveLength(0);
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: null });
  });

  it("cancelar no meio da entrada avisa o módulo, e a chamada que abrir mesmo assim é solta", async () => {
    const { result } = montar();
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    act(() => result.current.voltarAAntessala());
    expect(entradas[0].sinal.aborted).toBe(true);
    const atrasada = novaChamada();
    await act(async () => { entradas[0].pronta(atrasada); });
    expect(atrasada.sair).toHaveBeenCalledTimes(1);
    expect(result.current.situacao).toEqual({ fase: "antessala", erro: null });
  });

  it("a falha de uma entrada cancelada não apaga a entrada seguinte", async () => {
    const { result } = montar();
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    act(() => result.current.voltarAAntessala());
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    await act(async () => { entradas[0].falhar(new FalhaAoEntrarDuble("cancelada")); });
    expect(result.current.situacao).toEqual({ fase: "entrando" });
    act(() => entradas[0].ouvintes.aoTerminar("encerrada"));
    expect(result.current.situacao).toEqual({ fase: "entrando" });
  });
});

describe("durante e no fim", () => {
  it("os comandos vão à chamada, e o aviso aparece, sai ao tocar e some ao tentar a tela de novo", async () => {
    const { result, chamada } = await dentro();
    act(() => {
      result.current.ligarCamera(false);
      result.current.ligarMicrofone(true);
      result.current.pararDeCompartilhar();
    });
    expect(chamada.ligarCamera).toHaveBeenCalledWith(false);
    expect(chamada.ligarMicrofone).toHaveBeenCalledWith(true);
    expect(chamada.pararDeCompartilhar).toHaveBeenCalledTimes(1);
    act(() => entradas[0].ouvintes.aoAvisar("aparelho"));
    expect(result.current.aviso).toBe("aparelho");
    act(() => result.current.dispensarAviso());
    expect(result.current.aviso).toBeNull();
    act(() => entradas[0].ouvintes.aoAvisar("tela"));
    act(() => result.current.compartilharTela());
    expect(result.current.aviso).toBeNull();
    expect(chamada.compartilharTela).toHaveBeenCalledTimes(1);
  });

  it("tentar ligar a câmera ou o microfone tira o aviso; desligar, não; e a falha nova avisa de novo", async () => {
    const { result, chamada } = await dentro();
    const avisar = () => act(() => entradas[0].ouvintes.aoAvisar("aparelho"));
    for (const comando of ["ligarCamera", "ligarMicrofone"] as const) {
      avisar();
      act(() => { result.current[comando](false); });
      expect(result.current.aviso).toBe("aparelho");
      act(() => { result.current[comando](true); });
      expect(result.current.aviso).toBeNull();
      expect(chamada[comando].mock.calls).toEqual([[false], [true]]);
    }
    avisar();
    expect(result.current.aviso).toBe("aparelho");
  });

  it("sair solta a chamada e diz que foi a pessoa que saiu; depois dá para entrar de novo", async () => {
    const { result, chamada } = await dentro();
    act(() => result.current.sair());
    expect(chamada.sair).toHaveBeenCalledTimes(1);
    expect(result.current.situacao).toEqual({ fase: "saiu", fim: null });
    // O que chegar da chamada antiga já não muda a tela.
    act(() => entradas[0].ouvintes.aoMudar({ ...ESTADO, quemFala: "a" }));
    act(() => entradas[0].ouvintes.aoAvisar("tela"));
    expect(result.current.situacao).toEqual({ fase: "saiu", fim: null });
    expect(result.current.aviso).toBeNull();
    act(() => result.current.voltarAAntessala());
    await act(async () => { void result.current.entrar(async () => FICHA, APARELHOS); });
    expect(entradas).toHaveLength(2);
  });

  it("a sala que fecha diz por quê", async () => {
    const { result } = await dentro();
    act(() => entradas[0].ouvintes.aoTerminar("encerrada"));
    expect(result.current.situacao).toEqual({ fase: "saiu", fim: "encerrada" });
  });

  it("sair da página, dentro da chamada ou entrando, solta tudo", async () => {
    const { unmount, chamada } = await dentro();
    unmount();
    expect(chamada.sair).toHaveBeenCalledTimes(1);

    const outra = montar();
    await act(async () => { void outra.result.current.entrar(async () => FICHA, APARELHOS); });
    outra.unmount();
    expect(entradas[1].sinal.aborted).toBe(true);
    const atrasada = novaChamada();
    await act(async () => { entradas[1].pronta(atrasada); });
    expect(atrasada.sair).toHaveBeenCalledTimes(1);
  });
});
