import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import helmet from "helmet";
import { montarDiretivasCsp, ORIGENS_DO_CODIGO_DO_DAILY } from "./_core/csp";

/**
 * A Content-Security-Policy por ambiente.
 *
 * Existe porque a política nasceu com 'unsafe-inline' e 'unsafe-eval' no
 * script-src "temporariamente" e assim foi para produção. O build de produção
 * não tem script inline nem eval (prova no comentário de _core/csp.ts), então
 * produção fica estrita e só o desenvolvimento, onde o Vite em middleware
 * injeta script inline, mantém as duas liberações.
 */

const semEnvironment = (diretivas: Record<string, string[]>) => {
  const { scriptSrc: _ignorado, ...resto } = diretivas;
  return resto;
};

describe("CSP: script-src por ambiente", () => {
  it("produção: script-src é só 'self', sem 'unsafe-inline' nem 'unsafe-eval'", () => {
    const producao = montarDiretivasCsp(false);
    expect(producao.scriptSrc).toEqual(["'self'"]);
    expect(producao.scriptSrc.join(" ")).not.toMatch(/unsafe-/);
  });

  it("desenvolvimento: mantém 'unsafe-inline' e 'unsafe-eval' para o Vite em middleware", () => {
    const dev = montarDiretivasCsp(true);
    expect(dev.scriptSrc).toContain("'self'");
    expect(dev.scriptSrc).toContain("'unsafe-inline'");
    expect(dev.scriptSrc).toContain("'unsafe-eval'");
  });

  it("o resto da política não muda com o ambiente", () => {
    expect(semEnvironment(montarDiretivasCsp(false))).toEqual(
      semEnvironment(montarDiretivasCsp(true))
    );
  });

  it("media-src libera blob: (áudio recém-gravado) e https: (gravação servida pelo proxy com 307)", () => {
    for (const ambiente of [true, false]) {
      const d = montarDiretivasCsp(ambiente);
      // blob: o player de conferência antes de transcrever;
      // https: o playback da gravação guardada — o proxy responde 307 para a
      // URL assinada do bucket e o CSP reavalia a origem após o redirect.
      // Mesmo motivo do imgSrc, que já precisava disso para as fotos.
      expect(d.mediaSrc).toEqual(["'self'", "blob:", "https:"]);
    }
  });

  it("as fontes do Google seguem liberadas e style-src continua com 'unsafe-inline'", () => {
    const producao = montarDiretivasCsp(false);
    expect(producao.styleSrc).toContain("https://fonts.googleapis.com");
    expect(producao.styleSrc).toContain("'unsafe-inline'");
    expect(producao.fontSrc).toContain("https://fonts.gstatic.com");
    expect(producao.imgSrc).toEqual(["'self'", "data:", "https:", "blob:"]);
    expect(producao.connectSrc).toEqual(["'self'", "wss:", "https:"]);
    expect(producao.frameAncestors).toEqual(["'none'"]);
  });

  // Pedido do estudo da sala de vídeo (V2; a correção do Gabriel na #243): a
  // sala é uma tela nossa, e nada do site abre um quadro de outro site.
  it("frame-src 'none' em todo ambiente e em toda página, a da sala também", () => {
    for (const emDesenvolvimento of [true, false]) {
      for (const paginaDaSala of [true, false]) {
        const d = montarDiretivasCsp(emDesenvolvimento, paginaDaSala);
        expect(d.frameSrc).toEqual(["'none'"]);
        // Sem child-src, que valeria no lugar do frame-src se ele saísse.
        expect(d).not.toHaveProperty("childSrc");
      }
    }
  });
});

describe("CSP: a página da sala de vídeo", () => {
  it("ganha só as origens do código do Daily no script-src, sem unsafe-* novo, e mais nada muda", () => {
    for (const emDesenvolvimento of [true, false]) {
      const doSite = montarDiretivasCsp(emDesenvolvimento);
      const daSala = montarDiretivasCsp(emDesenvolvimento, true);
      expect(daSala.scriptSrc).toEqual([...doSite.scriptSrc, ...ORIGENS_DO_CODIGO_DO_DAILY]);
      expect(semEnvironment(daSala)).toEqual(semEnvironment(doSite));
    }
    expect(montarDiretivasCsp(false, true).scriptSrc.join(" ")).not.toMatch(/unsafe-/);
  });

  it("as origens são https, um host exato cada, sem curinga", () => {
    for (const origem of ORIGENS_DO_CODIGO_DO_DAILY) {
      expect(origem).toMatch(/^https:\/\/c\.[a-z]+\.(?:co|com|net)$/);
    }
  });

  // Trocar a versão do SDK pode trocar de onde o código vem. Se isto falhar,
  // confira o guia do Daily e atualize ORIGENS_DO_CODIGO_DO_DAILY: sem isso a
  // CSP barra a chamada, e nenhum outro teste vê (a suíte nunca a carrega).
  it("as origens são as que o SDK instalado usa, na ordem dele", () => {
    const sdk = readFileSync(resolve(process.cwd(), "node_modules/@daily-co/daily-js/dist/daily-esm.js"), "utf8");
    const lista = sdk.match(/\["daily\.co"(?:,"[a-z.]+")*\]/)?.[0];
    expect(lista, "a lista de domínios do SDK").toBeDefined();
    const dominios = JSON.parse(lista!) as string[];
    expect(dominios.map(dominio => `https://c.${dominio}`)).toEqual(ORIGENS_DO_CODIGO_DO_DAILY);
    expect(sdk).toMatch(/"https:\/\/c\."\.concat\(\w+,"\/call-machine\/versioned\/"/);
    // O caminho sem eval, que põe o arquivo por uma tag <script>, continua existindo.
    expect(sdk).toContain("avoidEval");
  });
});

describe("CSP: o cabeçalho que o helmet emite em produção", () => {
  it("script-src 'self' e nenhum unsafe-* fora do style-src", async () => {
    const app = express();
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: montarDiretivasCsp(false),
          useDefaults: false,
        },
      })
    );
    app.get("/", (_req, res) => res.send("ok"));

    const servidor = createServer(app);
    await new Promise<void>(resolve =>
      servidor.listen(0, "127.0.0.1", resolve)
    );
    try {
      const { port } = servidor.address() as AddressInfo;
      const resposta = await fetch(`http://127.0.0.1:${port}/`);
      const csp = resposta.headers.get("content-security-policy") ?? "";

      const diretivas = Object.fromEntries(
        csp
          .split(";")
          .map(d => d.trim())
          .filter(Boolean)
          .map(d => {
            const [nome, ...valores] = d.split(/\s+/);
            return [nome, valores.join(" ")];
          })
      );

      expect(diretivas["script-src"]).toBe("'self'");
      expect(diretivas["style-src"]).toContain("https://fonts.googleapis.com");
      expect(diretivas["font-src"]).toContain("https://fonts.gstatic.com");
      for (const [nome, valor] of Object.entries(diretivas)) {
        if (nome === "style-src") continue;
        expect(valor, `${nome} não pode liberar unsafe-*`).not.toMatch(
          /unsafe-/
        );
      }
    } finally {
      await new Promise<void>(resolve => servidor.close(() => resolve()));
    }
  });
});
