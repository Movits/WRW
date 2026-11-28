import type { NextFunction, Request, Response } from "express";

/**
 * A8: quem abre uma PÁGINA pelo endereço `.onrender.com` do Render vai, com 301,
 * para o mesmo caminho no domínio próprio (o FRONTEND_URL, hoje
 * https://wrwglobal.org). Lá valem o login com Google, as chaves de acesso e o
 * cookie da sessão; no `.onrender.com` essas funções somem.
 *
 * Só redireciona GET e HEAD fora de `/api/`. Ficam onde estão, de propósito:
 *  - `/api/*` inteiro: o tRPC do exame de produção (`scripts/checar-producao.mjs`
 *    examina o `.onrender.com`), o webhook do Daily (POST com assinatura sobre o
 *    corpo, que um redirecionamento perderia), os retornos do OAuth da Google, as
 *    rotas agendadas e o health check, se apontar para lá;
 *  - todo método que não é GET nem HEAD: um 301 transformaria o POST em GET.
 *
 * Desligado quando o FRONTEND_URL falta, não é https ou não é válido (o
 * desenvolvimento usa http://localhost), e para todo host que não termina em
 * `.onrender.com`: o domínio próprio e o www (que o Render já manda ao domínio
 * com 301) passam direto.
 */
export function destinoNoDominio(
  pedido: { method: string; host: string | undefined; caminho: string },
  frontendUrl: string | undefined,
): string | null {
  if (pedido.method !== "GET" && pedido.method !== "HEAD") return null;
  if (pedido.caminho === "/api" || pedido.caminho.startsWith("/api/")) return null;
  const host = (pedido.host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (!host.endsWith(".onrender.com")) return null;
  let origem: URL;
  try {
    origem = new URL((frontendUrl ?? "").trim());
  } catch {
    return null;
  }
  if (origem.protocol !== "https:" || origem.hostname.toLowerCase() === host) return null;
  return `${origem.origin}${pedido.caminho.startsWith("/") ? pedido.caminho : `/${pedido.caminho}`}`;
}

/** O middleware: lê o FRONTEND_URL a cada pedido, como o resto do servidor. */
export function redirecionarAoDominio(req: Request, res: Response, next: NextFunction): void {
  const destino = destinoNoDominio(
    { method: req.method, host: req.headers.host, caminho: req.originalUrl },
    process.env.FRONTEND_URL,
  );
  if (!destino) return next();
  res.redirect(301, destino);
}
