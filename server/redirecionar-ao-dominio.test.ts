import { describe, expect, it } from "vitest";
import { destinoNoDominio } from "./_core/redirecionar-ao-dominio";

const SITE = "https://wrwglobal.org";
const RENDER = "mmm-gud5.onrender.com";

describe("A8: o .onrender.com vai ao domínio próprio", () => {
  it("manda a página, com o caminho e a busca, ao FRONTEND_URL", () => {
    expect(destinoNoDominio({ method: "GET", host: RENDER, caminho: "/dashboard?aba=2" }, SITE)).toBe(
      "https://wrwglobal.org/dashboard?aba=2",
    );
    expect(destinoNoDominio({ method: "HEAD", host: RENDER, caminho: "/" }, SITE)).toBe("https://wrwglobal.org/");
    expect(destinoNoDominio({ method: "GET", host: "MMM-GUD5.OnRender.com:443", caminho: "/login" }, `${SITE}/`)).toBe(
      "https://wrwglobal.org/login",
    );
  });

  it("deixa a API inteira no .onrender.com (exame, webhook do Daily, OAuth, health check)", () => {
    for (const caminho of ["/api", "/api/trpc/system.health", "/api/sala-de-video/avisos", "/api/entrar-com-google/retorno"]) {
      expect(destinoNoDominio({ method: "GET", host: RENDER, caminho }, SITE)).toBeNull();
    }
    // "/apis" não é a API: é uma página como outra qualquer.
    expect(destinoNoDominio({ method: "GET", host: RENDER, caminho: "/apis" }, SITE)).toBe("https://wrwglobal.org/apis");
  });

  it("não redireciona método que não é GET nem HEAD (o 301 viraria GET)", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect(destinoNoDominio({ method, host: RENDER, caminho: "/" }, SITE)).toBeNull();
    }
  });

  it("deixa passar o domínio próprio, o www e o localhost", () => {
    for (const host of ["wrwglobal.org", "www.wrwglobal.org", "localhost:3000", undefined]) {
      expect(destinoNoDominio({ method: "GET", host, caminho: "/" }, SITE)).toBeNull();
    }
  });

  it("fica desligado sem FRONTEND_URL https válido", () => {
    for (const url of [undefined, "", "  ", "http://wrwglobal.org", "wrwglobal.org", "https://"]) {
      expect(destinoNoDominio({ method: "GET", host: RENDER, caminho: "/" }, url)).toBeNull();
    }
    // FRONTEND_URL apontando para o próprio .onrender.com não entra em laço.
    expect(destinoNoDominio({ method: "GET", host: RENDER, caminho: "/" }, `https://${RENDER}`)).toBeNull();
  });
});
