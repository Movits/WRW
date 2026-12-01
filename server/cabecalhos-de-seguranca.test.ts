import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import helmet from "helmet";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORIGENS_DO_CODIGO_DO_DAILY } from "./_core/csp";
import { cspPorPagina, permissoesDaPagina, securityHeadersMiddleware } from "./_core/cabecalhos-de-seguranca";

/**
 * Os cabeçalhos que mudam com a página (V2 da sala de vídeo), num Express de
 * verdade, montados como no index.ts. Só /sala/{id} e a página do visitante
 * (V3, /visitante-da-sala) ganham o código do Daily no script-src e a câmera; o
 * resto do site fica como estava: script-src só 'self',
 * que o exame de produção confere na página inicial, e a câmera proibida.
 */

const ID = "8b1f6a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b";

/** São as páginas da sala para o wouter (`/sala/:id` e `/visitante-da-sala`): maiúsculas, barra no fim, busca e letra codificada não mudam isso. */
const DA_SALA = [
  `/sala/${ID}`, `/sala/${ID}/`, `/SALA/${ID}`, `/sala/${ID}?x=1`, "/sala/qualquer", `/%73ala/${ID}`,
  "/visitante-da-sala", "/visitante-da-sala/", "/Visitante-Da-Sala", "/visitante-da-sala?x=1", "/%76isitante-da-sala",
];

/** Parecem, mas não são: se uma ganhasse a exceção, ela sairia da página da sala. */
const FORA_DA_SALA = [
  "/", "/login", "/meetings", `/meetings/${ID}`, "/gravar", "/r/token", "/sala", "/sala/", `/sala/${ID}/outra`,
  // O segredo do visitante nunca vai no caminho: com ele ali, a página nem existe.
  "/visitante-da-sala/segredo", "/visitante-da-sala2", "/x/visitante-da-sala", "/visitante", "/%2576isitante-da-sala",
  "/api/trpc/salaDeVideo.verLinkDeVisitante",
  `/salas/${ID}`, `/sala-de-video/${ID}`, `/x/sala/${ID}`, "/?voltar=/sala/x", `/%2573ala/${ID}`, `/sala%2F${ID}`,
  "/api/trpc/salaDeVideo.estado", "/api/sala-de-video/avisos",
];

function diretivas(csp: string): Record<string, string> {
  return Object.fromEntries(csp.split(";").map(d => d.trim()).filter(Boolean).map(d => {
    const [nome, ...valores] = d.split(/\s+/);
    return [nome, valores.join(" ")];
  }));
}

let servidor: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cspPorPagina(false));
  app.use(securityHeadersMiddleware);
  app.use((_req, res) => res.send("ok"));
  servidor = createServer(app);
  await new Promise<void>(pronto => servidor.listen(0, "127.0.0.1", pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(pronto => servidor.close(() => pronto())));

async function pedir(caminho: string) {
  const resposta = await fetch(base + caminho);
  return { csp: diretivas(resposta.headers.get("content-security-policy") ?? ""), permissoes: resposta.headers.get("permissions-policy") };
}

describe("a página da sala", () => {
  it.each(DA_SALA)("%s: o código do Daily no script-src, sem nenhum unsafe-*, e a câmera liberada", async caminho => {
    const { csp, permissoes } = await pedir(caminho);
    expect(csp["script-src"]).toBe(`'self' ${ORIGENS_DO_CODIGO_DO_DAILY.join(" ")}`);
    for (const [nome, valor] of Object.entries(csp)) {
      if (nome !== "style-src") expect(valor, `${nome} não pode liberar unsafe-*`).not.toMatch(/unsafe-/);
    }
    expect(permissoes).toBe("camera=(self), microphone=(self), geolocation=(), payment=()");
  });

  it("compartilhar a tela fica no padrão do navegador (self): a política não a proíbe", () => {
    expect(permissoesDaPagina(`/sala/${ID}`)).not.toContain("display-capture");
  });
});

describe("o resto do site", () => {
  it.each(FORA_DA_SALA)("%s: script-src só 'self' e a câmera proibida", async caminho => {
    const { csp, permissoes } = await pedir(caminho);
    expect(csp["script-src"]).toBe("'self'");
    expect(permissoes).toBe("camera=(), microphone=(self), geolocation=(), payment=()");
  });
});

describe("em toda página", () => {
  it.each([...DA_SALA, ...FORA_DA_SALA])("%s: frame-src e frame-ancestors 'none', X-Frame-Options DENY", async caminho => {
    const resposta = await fetch(base + caminho);
    const csp = diretivas(resposta.headers.get("content-security-policy") ?? "");
    expect(csp["frame-src"]).toBe("'none'");
    expect(csp["frame-ancestors"]).toBe("'none'");
    expect(resposta.headers.get("x-frame-options")).toBe("DENY");
    expect(resposta.headers.has("x-powered-by")).toBe(false);
  });
});

describe("montagem em server/_core/index.ts", () => {
  const fonte = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");

  it("a CSP sai do cspPorPagina, e o helmet não manda outra por cima", () => {
    expect(fonte).toContain("contentSecurityPolicy: false");
    expect(fonte).not.toContain("montarDiretivasCsp");
    expect(fonte).toContain('app.use(cspPorPagina(process.env.NODE_ENV === "development"))');
    expect(fonte.match(/app\.use\(securityHeadersMiddleware\)/g)).toHaveLength(1);
  });

  it("os dois vêm antes da API e das páginas", () => {
    const posicao = (trecho: string) => {
      const i = fonte.indexOf(trecho);
      expect(i, `não achei ${trecho} em index.ts`).toBeGreaterThanOrEqual(0);
      return i;
    };
    const primeira = Math.min(posicao("createExpressMiddleware("), posicao("await setupVite("), posicao("serveStatic(app)"));
    expect(posicao("app.use(cspPorPagina(")).toBeLessThan(primeira);
    expect(posicao("app.use(securityHeadersMiddleware)")).toBeLessThan(primeira);
  });
});
