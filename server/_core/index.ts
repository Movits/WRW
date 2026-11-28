import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import { spawnSync } from "child_process";
import { createServer } from "http";
import helmet from "helmet";
import compression from "compression";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { CHAMADAS_POR_LOTE_MAX } from "@shared/lote-do-trpc";
import { registerStorageProxy } from "./storageProxy";
import { registrarRotasDoLinkAberto } from "../link-aberto-da-reuniao";
import { registrarRotaDoAudioDaConsulta } from "../consulta-da-administracao";
import { registrarRotaDoAnexoDoLink } from "../anexos-do-resumo";
import { registrarRotasDaGoogleAgenda } from "../rotas-da-google-agenda";
import { registrarRotasDeEntrarComGoogle } from "../rotas-de-entrar-com-google";
import { registrarAssetLinks } from "../assetlinks";
import { redirecionarAoDominio } from "./redirecionar-ao-dominio";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { montarDiretivasCsp } from "./csp";
import { autenticarCron } from "./cron";
import { cleanupExpiredSessions, createAuditLog } from "../security";
import { corpoGrandeParaUploads } from "./corpo-grande-para-uploads";
import { registrarRotaDasPartes, tratarCorpoGrandeDasPartes } from "./rota-das-partes";
import { registrarRotaDoAudioBaixado } from "./rota-do-audio-baixado";
import { registrarRotaDoDocumento } from "./rota-do-documento";
import { registrarRotaDoWebhookDaSala, tratarCorpoGrandeDoWebhookDaSala } from "./rota-do-webhook-da-sala";
import { registrarArquivosDoLeitorDePdf } from "./arquivos-do-leitor-de-pdf";
import { criarDiagnosticoDoIp, criarLimiteDaApi, criarLimiteGeral } from "./limite-de-requisicoes";
import { linhaDosModelosDeIa } from "./modelos-de-ia";
import { linhaDoRaciocinioDeIa } from "./raciocinio-de-ia";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

// ============================================================
// RATE LIMITERS
// ============================================================

// Por conta quando há sessão, pelo IP real quando não há; estáticos e a API
// fora do geral. Valores, chave e formato do 429 em limite-de-requisicoes.ts.
const globalLimiter = criarLimiteGeral();
const apiLimiter = criarLimiteDaApi();

// ============================================================
// MIDDLEWARE DE SEGURANÇA ADICIONAL
// ============================================================

// Remove headers que revelam tecnologia usada
function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction) {
  res.removeHeader("X-Powered-By");
  // Impede que a página seja carregada em iframes (proteção adicional ao helmet)
  res.setHeader("X-Frame-Options", "DENY");
  // Força HTTPS por 1 ano (HSTS)
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  // Impede MIME sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Controla informações de referrer
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // O microfone é necessário exclusivamente para a gravação privada de reuniões.
  // "self" impede concessão a iframes ou a origens externas; câmera e demais APIs seguem bloqueadas.
  res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=()");
  next();
}

// Middleware anti-scan: bloqueia user-agents de scanners conhecidos
function antiScanMiddleware(req: Request, res: Response, next: NextFunction) {
  const ua = (req.headers["user-agent"] || "").toLowerCase();
  const blockedAgents = [
    "sqlmap", "nikto", "nessus", "openvas", "masscan", "zgrab",
    "nmap", "metasploit", "burpsuite", "dirbuster", "gobuster",
    "wfuzz", "hydra", "medusa", "acunetix", "appscan", "w3af",
  ];
  if (blockedAgents.some(agent => ua.includes(agent))) {
    res.status(403).json({ error: "Acesso negado." });
    return;
  }
  next();
}

async function startServer() {
  // Os modelos de IA em uso, já depois da guarda do modelo concreto: um id
  // recusado aparece no log do boot, e não só na primeira chamada à IA. Sem a
  // chave, de propósito.
  console.log(linhaDosModelosDeIa());
  // E o raciocínio que cada função pede: "padrão do modelo" enquanto nenhuma
  // LLM_RACIOCINIO_* estiver definida, e o aviso de recusa sai aqui também.
  console.log(linhaDoRaciocinioDeIa());

  // Migrações no boot, ANTES de aceitar tráfego — só em produção. O deploy do
  // Render publica o código na hora, mas ninguém no time roda migração na mão:
  // a 0003 ficou dias pendente na produção, e a 0004 sem este passo derrubaria
  // toda a leitura de contatos (o drizzle nomeia as colunas nos selects).
  // Processo filho de propósito: migrar.mjs tem modo CLI idempotente com
  // código de saída honesto, e bundlá-lo no dist dispararia o guard de
  // "rodado direto" dele. Falhar aqui mata a subida: o Render mantém a versão
  // antiga no ar e o erro fica no log do deploy — servidor de pé com schema
  // errado é pior do que não subir. A instância é única; se duas correrem, o
  // PK de _migracoes faz a segunda falhar em vez de aplicar duas vezes. O
  // fluxo local de desenvolvimento não muda: pnpm db:migrate continua manual.
  if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL) {
    const migracao = spawnSync(process.execPath, ["scripts/migrar.mjs"], {
      stdio: "inherit",
      env: process.env,
    });
    if (migracao.status !== 0) {
      console.error("[Boot] Migrações pendentes não aplicadas; abortando a subida.");
      process.exit(1);
    }
  }

  const app = express();
  const server = createServer(app);

  // Reuniões presas em "processing". Nenhuma requisição do processo anterior
  // sobreviveu ao restart (todo merge na main é deploy), então o que ficou
  // "Processando" por mais de 15 min não vai terminar nunca: vira 'failed'
  // com o código ERRO_INTERROMPIDO, que a tela traduz. Fica depois de
  // `const app = express()` e das migrações de propósito: o boot em produção
  // só pode tocar o banco com o schema já nivelado. Sem DATABASE_URL (dev sem
  // banco) pula; qualquer erro aqui é log, não aborta a subida — servidor de
  // pé com uma reunião presa é melhor do que servidor fora.
  //
  // Uma passada no boot e outra a cada 5 min: o endpoint de cron
  // (/api/scheduled/mark-interrupted-meetings, abaixo) não tem chamador desde
  // a saída do Manus, e uma reunião derrubada ENTRE deploys (proxy do Render
  // encerrando a requisição, exceção fora do try) ficaria presa até o
  // próximo restart — e a tela deixa excluir, mas a dona não deveria precisar.
  // `unref()`: o timer não segura o processo vivo num shutdown.
  if (process.env.DATABASE_URL) {
    const { marcarReunioesInterrompidas } = await import("../meeting-service");
    const varrerReunioesPresas = async (origem: string) => {
      try {
        const presas = await marcarReunioesInterrompidas();
        if (presas.encontradas) console.warn(`[${origem}] Reuniões interrompidas marcadas como falha: ${presas.marcadas} de ${presas.encontradas}.`);
      } catch (erro) {
        console.error(`[${origem}] Não foi possível varrer as reuniões presas em processamento:`, erro instanceof Error ? erro.message : erro);
      }
    };
    await varrerReunioesPresas("Boot");
    setInterval(() => { void varrerReunioesPresas("Varredura"); }, 5 * 60_000).unref();
  }

  // Confiar no proxy reverso (req.protocol decide o cookie `secure`). No Render
  // `req.ip` sai um proxy interno, não a visitante: o limite por IP usa o
  // CF-Connecting-IP (ver ip-da-cliente.ts). Não mexer sem medir os saltos.
  app.set("trust proxy", 1);

  // A8: a página aberta pelo .onrender.com vai, com 301, ao domínio próprio
  // (FRONTEND_URL). A API fica onde está (ver redirecionar-ao-dominio.ts).
  app.use(redirecionarAoDominio);

  // V-05: Headers de segurança HTTP via Helmet (CSP rigoroso). As diretivas
  // vivem em csp.ts; o script-src só afrouxa quando o Vite roda em middleware
  // (a mesma condição que escolhe setupVite lá embaixo). Sem NODE_ENV, ou em
  // produção, os arquivos estáticos de dist/public recebem a política estrita.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: montarDiretivasCsp(process.env.NODE_ENV === "development"),
        useDefaults: false,
      },
      crossOriginEmbedderPolicy: false, // Necessário para Vite HMR
      crossOriginOpenerPolicy: { policy: "same-origin" },
      crossOriginResourcePolicy: { policy: "same-origin" },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true,
      },
      noSniff: true,
      xssFilter: true,
      hidePoweredBy: true,
    })
  );

  // Gzip nas respostas. O Render não comprime no proxy: sem isto, os ~900 KB
  // de JS+CSS viajavam crus para cada visitante.
  app.use(compression());

  // Headers de segurança adicionais
  app.use(securityHeadersMiddleware);

  // Anti-scan middleware
  app.use(antiScanMiddleware);

  // Rate limiting global
  app.use(globalLimiter);

  // Rate limiting específico para API tRPC — ANTES dos leitores de corpo: o
  // geral não conta /api/trpc, e um pedido excedente (ou com JSON malformado,
  // que o express.json recusa pelo caminho de erro e pularia qualquer
  // middleware posterior) seria lido inteiro, até 15 MB, antes do 429. A chave
  // só lê cabeçalhos. No Render, antes dele, uma linha de log (só contagens)
  // diz se o CF-Connecting-IP chega (ver ip-da-cliente.ts).
  if (process.env.RENDER === "true") app.use("/api/trpc", criarDiagnosticoDoIp());
  app.use("/api/trpc", apiLimiter);

  // As partes da reunião gravada em partes chegam em binário (G5): a rota tem o
  // próprio leitor de corpo (express.raw, até 16 MB) e PRECISA vir antes do
  // express.json e do urlencoded, que senão leriam o corpo primeiro. Guarda:
  // server/agendados-autenticacao.test.ts confere a ordem no index.ts real.
  // O documento da reunião (H12: o PDF, ou as fotos de um texto juntas num PDF)
  // chega do mesmo jeito, cru, até 15 MB; vem antes do tratador do corpo
  // grande, que responde o 413 em JSON às duas rotas de /api/reunioes/. O GET
  // do mesmo endereço devolve o PDF guardado à dona, para a tela mostrar as
  // páginas, e os decodificadores de imagem do leitor de PDF (H12b) saem por
  // /pdfjs/<versão>/, sem sessão (server/_core/arquivos-do-leitor-de-pdf.ts).
  registrarRotaDoDocumento(app);
  registrarArquivosDoLeitorDePdf(app);
  registrarRotaDasPartes(app);
  app.use(tratarCorpoGrandeDasPartes);
  // Os avisos do Daily sobre as salas de vídeo (V1): a assinatura é conferida
  // sobre o corpo cru, então a rota lê o próprio corpo e vem antes de todo
  // express.json, como as partes (server/_core/rota-do-webhook-da-sala.ts).
  registrarRotaDoWebhookDaSala(app);
  app.use(tratarCorpoGrandeDoWebhookDaSala);

  // Uploads dentro de um LOTE do tRPC ("/api/trpc/a,b"): os recortes por
  // caminho abaixo não casam com a lista; este middleware reconhece cada
  // procedimento da URL (ver server/_core/corpo-grande-para-uploads.ts).
  app.use(corpoGrandeParaUploads);

  // Mesmo caso para os anexos de contexto (fotos/PDF de até 10 MB em Base64):
  // sem este recorte, o limite global de 5 MB devolveria 413 para qualquer
  // arquivo acima de ~3,7 MB — antes de o tRPC sequer validar.
  app.use("/api/trpc/contexts.uploadMedia", express.json({ limit: "15mb" }));
  // As fotos e os desenhos do resumo da reunião (H4g e H4h), até 10 MB de imagem.
  app.use("/api/trpc/meetings.anexarAoResumo", express.json({ limit: "15mb" }));

  // Mesmo caso para foto e cartão de visita do contato (etapa 1, até 10 MB em
  // Base64 — MAX_CONTACT_IMAGE_BYTES em contact-media.ts): sem este recorte,
  // o limite global de 5 MB barrava qualquer arquivo acima de ~3,7 MB antes
  // de o tRPC sequer validar (quadro Notion, prazo 05/09).
  app.use("/api/trpc/network.uploadPhoto", express.json({ limit: "15mb" }));
  app.use("/api/trpc/network.uploadCard", express.json({ limit: "15mb" }));

  // Mesmo caso para o documento confidencial da Deal Room e o documento de
  // verificação do SIVC (até 10 MB em Base64 — MAX_DOCUMENTO_BYTES em
  // documento-base64.ts): eram os dois últimos uploads presos no limite
  // global de 5 MB (quadro Notion, prazo 08/09).
  app.use("/api/trpc/dealRoom.uploadDocument", express.json({ limit: "15mb" }));
  app.use("/api/trpc/sivc.uploadDocument", express.json({ limit: "15mb" }));

  // V-09: Limite reduzido para 5MB no restante da aplicação.
  app.use(express.json({ limit: "5mb" }));
  app.use(express.urlencoded({ limit: "5mb", extended: true }));

  registerStorageProxy(app);
  // O áudio do link aberto da reunião, pelo token e sem sessão, e a página
  // /r/{token} fora dos buscadores (server/link-aberto-da-reuniao.ts).
  registrarRotasDoLinkAberto(app);
  // O áudio da consulta da administração (R1a): sessão de staff e consulta aberta na última hora.
  registrarRotaDoAudioDaConsulta(app);
  // As fotos e os desenhos do resumo pelo link aberto (H4g e H4h), com a mesma senha.
  registrarRotaDoAnexoDoLink(app);
  // O download do áudio da reunião (H8c): só com a ficha de uso único que
  // meetings.baixarAudio emitiu para a sessão da dona; o arquivo é convertido
  // pelo ffmpeg enquanto sai (server/_core/rota-do-audio-baixado.ts).
  registrarRotaDoAudioBaixado(app);
  // A ida à Google e a volta da conexão com a Google Agenda (H16b), antes do
  // Vite e do estático, que responderiam a página no lugar delas. Sem as
  // variáveis, 404 (server/rotas-da-google-agenda.ts).
  registrarRotasDaGoogleAgenda(app);
  // Continuar com Google (A8): a ida e a volta da entrada, do cadastro e do
  // ligar no Perfil. Sem ENTRAR_COM_GOOGLE=ligado e o cliente OAuth, 404
  // (server/rotas-de-entrar-com-google.ts).
  registrarRotasDeEntrarComGoogle(app);
  // O Digital Asset Links do app das lojas (M1), antes do Vite e do estático:
  // o express.static ignora /.well-known e o pedido cairia no index.html
  // (server/assetlinks.ts).
  registrarAssetLinks(app);

  // ============================================================
  // JOB PERIÓDICO: Limpeza de sessões expiradas
  // Endpoint: POST /api/scheduled/cleanup-sessions
  // Exige sessão de cron: JWT assinado com o JWT_SECRET, openId "cron_..."
  // e claim taskUid (ver autenticarCron e sdk.authenticateRequest). Nenhum
  // agendador externo está configurado hoje; o endpoint fica pronto para
  // quando houver.
  // ============================================================
  app.post("/api/scheduled/cleanup-sessions", async (req: Request, res: Response) => {
    const user = await autenticarCron(req, res);
    if (!user) return;
    try {
      const cleaned = await cleanupExpiredSessions();

      await createAuditLog({
        userId: null,
        action: "CRON_CLEANUP_SESSIONS",
        resource: "sessions",
        status: "success",
        riskLevel: "low",
        details: {
          cleanedCount: cleaned,
          taskUid: user.taskUid,
          triggeredAt: new Date().toISOString(),
        },
      }).catch(() => {});

      return res.json({ ok: true, cleaned, timestamp: new Date().toISOString() });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return res.status(500).json({
        error,
        context: { url: req.url },
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ============================================================
  // JOB PERIÓDICO: arquivos de reunião marcados para sair
  // Endpoint: POST /api/scheduled/cleanup-recordings
  // Mesma sessão de cron da limpeza de sessões.
  //
  // Desde 26/11/2026 o áudio e os arquivos das reuniões não vencem: ficam até a
  // dona excluir a reunião ou encerrar a conta. Esta limpeza tira do bucket o
  // que a exclusão mandou sair e o bucket recusou na hora. O laço da varredura
  // (server/varredura-de-gravacoes.ts, ligado lá embaixo, depois do listen) já
  // a faz no boot e a cada 5 min; o endpoint fica para o dia em que houver um
  // agendador externo.
  // ============================================================
  app.post("/api/scheduled/cleanup-recordings", async (req: Request, res: Response) => {
    const user = await autenticarCron(req, res);
    if (!user) return;
    try {
      const { limparGravacoesVencidas } = await import("../meeting-service");
      const resultado = await limparGravacoesVencidas();

      await createAuditLog({
        userId: null,
        action: "CRON_CLEANUP_RECORDINGS",
        resource: "meeting_recordings",
        status: "success",
        riskLevel: "low",
        details: { ...resultado, taskUid: user.taskUid, triggeredAt: new Date().toISOString() },
      }).catch(() => {});

      return res.json({ ok: true, ...resultado, timestamp: new Date().toISOString() });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return res.status(500).json({
        error,
        context: { url: req.url },
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ============================================================
  // JOB PERIÓDICO: reuniões presas em "processing"
  // Endpoint: POST /api/scheduled/mark-interrupted-meetings
  // Mesma sessão de cron das limpezas acima.
  //
  // O boot e o setInterval lá em cima já fazem esta varredura (e o laço da
  // varredura das gravações faz a de cima); o endpoint fica ao lado das outras
  // duas rotas de cron para o dia em que houver um agendador externo (hoje
  // nenhuma delas tem chamador).
  // ============================================================
  app.post("/api/scheduled/mark-interrupted-meetings", async (req: Request, res: Response) => {
    const user = await autenticarCron(req, res);
    if (!user) return;
    try {
      const { marcarReunioesInterrompidas } = await import("../meeting-service");
      const resultado = await marcarReunioesInterrompidas();

      await createAuditLog({
        userId: null,
        action: "CRON_MARK_INTERRUPTED_MEETINGS",
        resource: "meetings",
        status: "success",
        riskLevel: "low",
        details: { ...resultado, taskUid: user.taskUid, triggeredAt: new Date().toISOString() },
      }).catch(() => {});

      return res.json({ ok: true, ...resultado, timestamp: new Date().toISOString() });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return res.status(500).json({
        error,
        context: { url: req.url },
        timestamp: new Date().toISOString(),
      });
    }
  });

  // tRPC API (o limite dela está montado lá em cima, antes dos leitores de corpo)
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // O lote tem teto (shared/lote-do-trpc.ts): sem ele, um pedido levava
      // centenas de chamadas a um procedimento caro, e o limite contava uma.
      maxBatchSize: CHAMADAS_POR_LOTE_MAX,
    })
  );

  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");

  // Em produção a porta é imposta pela plataforma (Railway, Render, Fly) e o
  // roteador só entrega tráfego nela. Cair para outra porta faria o container
  // subir "com sucesso" e não responder nada, então aqui falhar é melhor.
  const port =
    process.env.NODE_ENV === "production"
      ? preferredPort
      : await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });

  // A fila da reunião gravada em partes (G7) transcreve as partes e monta as
  // reuniões; a do resumo guardado (H4) escreve o resumo das reuniões prontas;
  // o laço dos lembretes (H15) põe no sino os da próxima ação e os da agenda.
  // Os três rodam no próprio processo, cada um com o seu laço. O quarto laço é
  // a varredura das gravações vencidas (server/varredura-de-gravacoes.ts): tira
  // do bucket, com todas as versões, o áudio de reunião que passou dos 30 dias,
  // já no boot (sem atrasar o listen, que já foi chamado aqui) e de 5 em 5 min.
  // O quinto é a fila do cruzamento grande (N4b, server/fila-de-cruzamento.ts):
  // a busca na rede global e o motor privado da conta com milhares de contatos,
  // em lotes, e o índice de cruzamento em dia.
  // Sem banco (dev sem DATABASE_URL), nenhum liga.
  if (process.env.DATABASE_URL) {
    const { iniciarFila, pararFila } = await import("../fila-de-transcricao");
    const { iniciarFilaDoResumo, pararFilaDoResumo } = await import("../fila-do-resumo");
    const { iniciarVarreduraDeGravacoes, pararVarreduraDeGravacoes } = await import("../varredura-de-gravacoes");
    const { iniciarLembretes, pararLembretes } = await import("../lembretes");
    const { iniciarFilaDeCruzamento, pararFilaDeCruzamento } = await import("../fila-de-cruzamento");
    const { iniciarPush, pararPush } = await import("../push-no-celular");
    const { descreverErroDeBanco } = await import("../banco-indisponivel");
    iniciarFila();
    iniciarFilaDoResumo();
    iniciarVarreduraDeGravacoes();
    iniciarLembretes();
    iniciarFilaDeCruzamento();
    // O push no celular dos avisos do sino (server/push-no-celular.ts). Sem
    // aparelho registrado, não envia nada.
    iniciarPush();
    // Desligamento: o Render manda SIGTERM no deploy; no dev, o Ctrl+C é
    // SIGINT. Os três laços param de reservar e devolvem as reservas desta
    // instância ANTES de o processo sair, para o próximo retomar na hora (e não
    // depois de a reserva vencer), e a varredura das gravações não começa outro
    // áudio; a falha de um laço não segura os outros. Depois, o servidor fecha e
    // o processo sai.
    let saindo = false;
    const desligar = (sinal: string) => {
      if (saindo) return;
      saindo = true;
      console.log(`[Fila] ${sinal}: devolvendo as reservas antes de sair.`);
      pararPush();
      Promise.allSettled([
        pararFila()
          .then(r => console.log(`[Fila] devolvidas: ${r.partes} parte(s), ${r.reunioes} reunião(ões).`))
          .catch(erro => console.error("[Fila] não foi possível devolver as reservas:", descreverErroDeBanco(erro))),
        pararFilaDoResumo()
          .then(r => console.log(`[Resumo] devolvidos: ${r.resumos} resumo(s).`))
          .catch(erro => console.error("[Resumo] não foi possível devolver as reservas:", descreverErroDeBanco(erro))),
        pararVarreduraDeGravacoes()
          .then(r => console.log(`[Gravações] varredura parada${r.emCurso ? (r.terminou ? "; a passada em curso terminou." : "; a passada em curso fica para a próxima instância.") : "."}`))
          .catch(erro => console.error("[Gravações] não foi possível parar a varredura:", descreverErroDeBanco(erro))),
        pararLembretes()
          .then(r => console.log(`[Lembretes] devolvidos: ${r.lembretes} lembrete(s).`))
          .catch(erro => console.error("[Lembretes] não foi possível devolver as reservas:", descreverErroDeBanco(erro))),
        pararFilaDeCruzamento()
          .then(r => console.log(`[Cruzamento] ${r.trabalhos} lote(s) em andamento: a reserva vence depois da saída do processo.`))
          .catch(erro => console.error("[Cruzamento] não foi possível encurtar as reservas:", descreverErroDeBanco(erro))),
      ]).finally(() => {
          server.close(() => process.exit(0));
          // Conexão presa não segura o processo: o Render mata em 30 s de todo jeito.
          setTimeout(() => process.exit(0), 10_000).unref();
        });
    };
    process.once("SIGTERM", () => desligar("SIGTERM"));
    process.once("SIGINT", () => desligar("SIGINT"));
  }
}

startServer().catch(console.error);
