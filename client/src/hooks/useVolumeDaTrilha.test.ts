import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEGRAUS_DO_VOLUME, degrauDoVolume, useVolumeDaTrilha } from "./useVolumeDaTrilha";

/** A barra do microfone da antessala (V2): o volume em degraus, sem o medidor do Daily. */

/** Um som com esta amplitude (0 a 1): metade das amostras acima do silêncio (128) e metade abaixo. */
const som = (amplitude: number) => Uint8Array.from({ length: 512 }, (_, i) => Math.round(128 + (i % 2 ? 1 : -1) * amplitude * 128));

describe("degrauDoVolume", () => {
  it("o silêncio e o ruído de fundo não acendem nada; a voz baixa já acende o primeiro degrau; a voz alta, todos", () => {
    expect(degrauDoVolume(som(0))).toBe(0);
    expect(degrauDoVolume(som(0.008))).toBe(0);
    expect(degrauDoVolume(som(0.02))).toBe(1);
    expect(degrauDoVolume(som(0.1))).toBeGreaterThan(1);
    expect(degrauDoVolume(som(0.1))).toBeLessThan(DEGRAUS_DO_VOLUME);
    expect(degrauDoVolume(som(0.25))).toBe(DEGRAUS_DO_VOLUME);
    expect(degrauDoVolume(som(0.99))).toBe(DEGRAUS_DO_VOLUME);
  });

  it("sem amostras, zero", () => {
    expect(degrauDoVolume(new Uint8Array(0))).toBe(0);
  });
});

describe("useVolumeDaTrilha", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("mede enquanto há trilha, retoma o contexto suspenso e fecha tudo no fim", () => {
    vi.useFakeTimers();
    const amostras = { atual: som(0.25) };
    const resume = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const disconnect = vi.fn();
    vi.stubGlobal("MediaStream", class { constructor(readonly trilhas: unknown[]) {} });
    vi.stubGlobal("AudioContext", class {
      state = "suspended";
      resume = resume;
      close = close;
      createMediaStreamSource() { return { connect: vi.fn(), disconnect }; }
      createAnalyser() { return { fftSize: 0, getByteTimeDomainData: (destino: Uint8Array) => destino.set(amostras.atual) }; }
    });
    const trilha = { id: "mic" } as unknown as MediaStreamTrack;
    const { result, rerender } = renderHook(({ atual }: { atual: MediaStreamTrack | null }) => useVolumeDaTrilha(atual), { initialProps: { atual: trilha as MediaStreamTrack | null } });
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current).toBe(DEGRAUS_DO_VOLUME);
    expect(resume).toHaveBeenCalled();
    amostras.atual = som(0);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current).toBe(0);
    rerender({ atual: null });
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("o Web Audio que recusa o microfone (Firefox, outra taxa de amostragem) não derruba a antessala e é fechado", () => {
    const close = vi.fn(async () => undefined);
    vi.stubGlobal("MediaStream", class { constructor(readonly trilhas: unknown[]) {} });
    vi.stubGlobal("AudioContext", class {
      close = close;
      createMediaStreamSource() { throw new DOMException("different sample-rate", "NotSupportedError"); }
    });
    const trilha = { id: "mic" } as unknown as MediaStreamTrack;
    const { result } = renderHook(() => useVolumeDaTrilha(trilha));
    expect(result.current).toBe(0);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("sem Web Audio no navegador, fica em zero sem quebrar a antessala", () => {
    vi.stubGlobal("AudioContext", undefined);
    const { result } = renderHook(() => useVolumeDaTrilha({ id: "mic" } as unknown as MediaStreamTrack));
    expect(result.current).toBe(0);
  });
});
