import type { NextFunction, Request, RequestHandler, Response } from "express";
import helmet from "helmet";
import { ehPaginaDaSala } from "@shared/rotas";
import { montarDiretivasCsp } from "./csp";

/**
 * Os cabeçalhos de segurança que mudam com a página. Só a sala de vídeo
 * (/sala/{id}, V2, e a página do visitante, /visitante-da-sala, V3) é diferente
 * do resto do site, em duas coisas: a CSP dela aceita o código da chamada que
 * vem do Daily, e o Permissions-Policy dela libera a câmera. Nas outras páginas
 * fica tudo como era antes da sala. Quem decide é ehPaginaDaSala (shared/rotas.ts).
 *
 * Fica fora do index.ts, que sobe o servidor ao ser importado, para o teste
 * montar os dois num Express de verdade (server/cabecalhos-de-seguranca.test.ts).
 */

/** A Content-Security-Policy da página pedida; as diretivas estão em csp.ts. */
export function cspPorPagina(emDesenvolvimento: boolean): RequestHandler {
  const doSite = helmet.contentSecurityPolicy({
    directives: montarDiretivasCsp(emDesenvolvimento),
    useDefaults: false,
  });
  const daSala = helmet.contentSecurityPolicy({
    directives: montarDiretivasCsp(emDesenvolvimento, true),
    useDefaults: false,
  });
  return (req, res, next) =>
    (ehPaginaDaSala(req.path) ? daSala : doSite)(req, res, next);
}

/**
 * O Permissions-Policy da página. "self" impede a concessão a iframes e a
 * outras origens; a câmera só existe na sala de vídeo, e a permissão que a
 * pessoa deu a ela não vale nas outras páginas. O microfone é da gravação de
 * reuniões, do ditado, da voz do contato, do perfil de voz e da sala, e nenhum
 * outro site o recebe. Compartilhar a tela
 * (display-capture) não entra na lista: o padrão do navegador já é "self", e
 * ele pergunta à pessoa a cada vez.
 */
export function permissoesDaPagina(caminho: string): string {
  const camera = ehPaginaDaSala(caminho) ? "(self)" : "()";
  return `camera=${camera}, microphone=(self), geolocation=(), payment=()`;
}

/** Os demais cabeçalhos, e a remoção do que revela a tecnologia usada. */
export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  res.removeHeader("X-Powered-By");
  // Impede que a página seja carregada em iframes (proteção adicional ao helmet)
  res.setHeader("X-Frame-Options", "DENY");
  // Força HTTPS por 1 ano (HSTS)
  res.setHeader(
    "Strict-Transport-Security",
    "max-age=31536000; includeSubDomains; preload"
  );
  // Impede MIME sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Controla informações de referrer
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", permissoesDaPagina(req.path));
  next();
}
