/**
 * De onde o SDK do Daily (@daily-co/daily-js) baixa, na hora da chamada, o
 * código dela: um arquivo de c.daily.co ou, se ele falhar, dos dois domínios
 * reserva. Sem o `avoidEval` o SDK baixa o arquivo com fetch e o executa com
 * Function(), o que exigiria 'unsafe-eval'; com ele
 * (client/src/lib/sala-do-daily.ts), o arquivo entra por uma tag <script>, e
 * bastam estas origens. O guia do Daily
 * (docs.daily.co/docs/guides/privacy-and-security/content-security-policy, lido
 * em 29/11/2026) libera *.daily.co e os dois reservas inteiros; aqui ficam só os
 * hosts que a versão instalada usa, e o server/csp.test.ts os confere no pacote.
 * Os blob: e o worker-src do guia são do fundo virtual, do cancelamento de
 * ruído e do medidor de volume do Daily, que a sala não usa.
 *
 * Não dá para travar o arquivo por hash: o Daily o troca no mesmo endereço.
 */
export const ORIGENS_DO_CODIGO_DO_DAILY = [
  "https://c.daily.co",
  "https://c.dailywebrtc.com",
  "https://c.dailywebrtc.net",
];

/**
 * Diretivas da Content-Security-Policy que o helmet envia em toda resposta.
 *
 * Só o script-src depende do ambiente e da página; o resto é igual em tudo.
 *
 * Desenvolvimento (Vite em middleware, ver setupVite): o @vitejs/plugin-react
 * injeta no HTML um <script> inline com o preâmbulo do React Refresh
 * (window.$RefreshReg$ etc.) e o cliente de HMR. Sem 'unsafe-inline' a página
 * não sobe. O 'unsafe-eval' fica como sempre esteve: não custa nada em dev e
 * evita quebrar ferramenta de depuração.
 *
 * Produção (build estático de dist/public): a política é estrita, script-src
 * só 'self'. Prova, feita sobre o build de 02/09/2026 (417 chunks):
 * - dist/public/index.html tem um único <script type="module" src="/assets/
 *   index-*.js">, nenhum script inline (o Vite emite tudo em arquivo);
 * - nenhum chunk contém eval( nem new Function(. Os "Function(" que o grep
 *   acha são padrões de regex das gramáticas do shiki e o
 *   Function("return this")() do lodash embutido em mermaid e cytoscape, que
 *   nunca executa no browser porque `self` satisfaz o || antes dele;
 * - o único WebAssembly do bundle é o motor oniguruma do shiki, e o Streamdown
 *   passa engine: createJavaScriptRegexEngine(), logo esse chunk nunca é
 *   importado; por isso nem 'wasm-unsafe-eval' entra.
 * Se um dia o build ganhar script inline, o caminho é hash (sha256) ou nonce,
 * nunca voltar 'unsafe-inline'. O teste em server/csp.test.ts trava isto.
 *
 * style-src mantém 'unsafe-inline' nos dois ambientes: Tailwind 4 e Radix
 * injetam <style> e atributos style em tempo de execução.
 *
 * A página da sala de vídeo (V2) é a única exceção do script-src, e só ganha as
 * três origens de ORIGENS_DO_CODIGO_DO_DAILY: nada de unsafe-*, e o resto da
 * política é igual ao do site. Quem escolhe a política de cada página é
 * cspPorPagina (cabecalhos-de-seguranca.ts).
 */
export function montarDiretivasCsp(
  emDesenvolvimento: boolean,
  paginaDaSala = false
): Record<string, string[]> {
  const doAmbiente = emDesenvolvimento
    ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"]
    : ["'self'"];
  return {
    defaultSrc: ["'self'"],
    scriptSrc: paginaDaSala
      ? [...doAmbiente, ...ORIGENS_DO_CODIGO_DO_DAILY]
      : doAmbiente,
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    imgSrc: ["'self'", "data:", "https:", "blob:"],
    // Meetings toca a gravação antes de transcrever com <audio src="blob:...">
    // (URL.createObjectURL) e mede a duração do mesmo jeito; sem media-src o
    // navegador cai em default-src 'self', que não cobre blob:, e bloqueia.
    //
    // `https:` é pelo playback da gravação JÁ GUARDADA: o src é o proxy
    // autenticado (/manus-storage/..., mesma origem), mas ele responde 307
    // para a URL assinada do bucket, e o CSP reavalia a origem depois do
    // redirect. Sem isto o áudio é bloqueado no navegador. É o mesmo motivo
    // pelo qual imgSrc já tem `https:` — as fotos de contexto passam pelo
    // mesmo proxy e só funcionam por causa dele.
    mediaSrc: ["'self'", "blob:", "https:"],
    connectSrc: ["'self'", "wss:", "https:"],
    frameSrc: ["'none'"],
    frameAncestors: ["'none'"], // Proteção adicional contra clickjacking
    objectSrc: ["'none'"],
    baseUri: ["'self'"], // Proteção contra base tag injection
    formAction: ["'self'"], // Formulários só podem enviar para o próprio domínio
    upgradeInsecureRequests: [],
  };
}
