import crypto from "crypto";
import type { Express, Request } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import { nomesDosFalantes, VERSAO_DA_AUTORIZACAO_COM_NOMES } from "@shared/const";
import { ROTA_DA_REUNIAO_ABERTA, ROTA_DA_REUNIAO_COMPARTILHADA, ROTA_DAS_EQUIPES, ROTA_DO_CONVITE, ROTA_DO_CONVITE_DA_EQUIPE, ROTA_DO_VISITANTE_DA_SALA } from "@shared/rotas";
import { ehReuniaoDeDocumento } from "@shared/documento-da-reuniao";
import { MENSAGEM_SENHA_DO_LINK_PEDIDA } from "@shared/senha-do-link";
import { idDoVideoDaReuniao } from "@shared/youtube";
import { auditLogs, meetingAudioSlices, meetingRecordings, meetingTranscripts, meetings, users } from "../drizzle/schema";
import { ACAO_LINK_LIGADO, linkMostraOsNomes } from "./autorizacao-do-link-aberto";
import { descreverErroDeBanco, ehErroDeBancoIndisponivel, MENSAGEM_BANCO_INDISPONIVEL } from "./banco-indisponivel";
import { exigirDb } from "./db";
import { transcricaoEstaEditada } from "./editar-transcricao";
import { estaNaLixeira, foraDaLixeira, reuniaoForaDeVista } from "./reuniao-visivel";
import { gravacaoParaOuvir } from "./meeting-service";
import { comCookiesDoPedido, cookiesDoPedido, entradaValida, gerarSenhaDoLink, hashDaSenhaDoLink, leitoraDoPedido, type LeitoraDoLink } from "./senha-do-link-aberto";
import { reuniaoDaCredencial } from "@shared/participantes-da-reuniao";
import { reuniaoDaParticipante } from "./participantes-da-reuniao";
import { reuniaoDaMembra } from "./espacos-de-equipe";
import { vozesDaReuniao } from "./vozes-da-reuniao";
import { leitoraDaRota } from "./leitora-do-link";
import { storageGetSignedUrl } from "./storage";

/**
 * O link aberto da reunião: pedido do Roberto em 12/11/2026, "por enquanto".
 * A dona liga o link de uma reunião pronta, e quem tem o endereço
 * /r/{token} ouve a gravação, lê e traduz a transcrição e pede à IA o resumo e
 * respostas sobre a reunião, sem conta na WRW. Isto troca, por ora, a reunião
 * compartilhada só com participantes e com a administração (R1 do desenho em
 * docs/arquitetura/gravador-de-reunioes.md).
 *
 * O que o link NÃO abre: o que é da rede particular da dona (sugestões de
 * contato, entidades, pendências do Meu Network Inteligente), o nome dela e
 * qualquer mudança (excluir, reprocessar, decidir). As consultas daqui escolhem
 * as colunas uma a uma: privacidade é regra de consulta, não de tela. Os nomes
 * que a dona deu às vozes saem por decisão do Roberto de 16/11/2026 (H3b), e só
 * quando ela ligou o link com a confirmação que fala deles (verReuniaoPeloLink).
 *
 * O token é o segredo: 24 bytes aleatórios (192 bits) em base64url. Fica em
 * texto no banco, e não em hash, porque a dona copia o link de novo depois; quem
 * lê `meetings` já lê a transcrição ao lado. Desligar apaga o token, e o link
 * novo sai com outro valor: o endereço antigo para de abrir na hora.
 *
 * Desde a H23 (HN-57 do HiNoter), a dona pode pôr no link uma senha de 6
 * dígitos e escolher se ele leva o áudio. A senha é conferida em reuniaoDoLink,
 * o ponto por onde passa tudo o que o link abre: sem o cookie de quem acertou a
 * senha (server/senha-do-link-aberto.ts), a página, o resumo, o mapa, as
 * traduções, a pergunta e o áudio recusam. Sem o áudio, o link não manda a
 * gravação nem assina o endereço dela. O link ligado antes da H23 segue sem
 * senha e com o áudio até a dona mudar.
 */

const BYTES_DO_TOKEN = 24;
export const FORMATO_DO_TOKEN = /^[A-Za-z0-9_-]{32}$/;

/** Onde a página do link toca o áudio: `${ROTA_DO_AUDIO_DO_LINK}/{token}/audio`. */
export const ROTA_DO_AUDIO_DO_LINK = "/reuniao-aberta";

export const MENSAGEM_LINK_NAO_ENCONTRADO = "Este link de reunião não existe ou foi desligado.";
export const MENSAGEM_SO_REUNIAO_PRONTA = "Só dá para compartilhar uma reunião pronta.";
// A frase mora em shared/: a tela a traduz. Sai daqui também, para quem já a importava deste módulo.
export { MENSAGEM_SENHA_DO_LINK_PEDIDA };
export const MENSAGEM_LINK_DESLIGADO = "O link desta reunião está desligado.";
const MENSAGEM_REUNIAO_NAO_ENCONTRADA = "Reunião não encontrada.";

/** As mudanças da dona no link ligado (H23), cada uma com a linha dela em `audit_logs`, na mesma transação. */
export const ACAO_SENHA_DO_LINK_LIGADA = "MEETING_OPEN_LINK_PASSWORD_ON";
export const ACAO_SENHA_DO_LINK_TIRADA = "MEETING_OPEN_LINK_PASSWORD_OFF";
export const ACAO_AUDIO_DO_LINK = "MEETING_OPEN_LINK_AUDIO";

type CodigoDaRecusa = "NOT_FOUND" | "PRECONDITION_FAILED" | "UNAUTHORIZED";

/** Recusa com o código que o router repassa e a tela traduz. UNAUTHORIZED: o link pede a senha. */
export class LinkAbertoRecusado extends Error {
  readonly codigo: CodigoDaRecusa;
  constructor(codigo: CodigoDaRecusa, mensagem: string) {
    super(mensagem);
    this.name = "LinkAbertoRecusado";
    this.codigo = codigo;
  }
}

export function gerarTokenDoLink(): string {
  return crypto.randomBytes(BYTES_DO_TOKEN).toString("base64url");
}

export function enderecoDoAudioDoLink(token: string): string {
  return `${ROTA_DO_AUDIO_DO_LINK}/${token}/audio`;
}

// A ação mora em autorizacao-do-link-aberto.ts, que também lê a confirmação;
// sai daqui também, para quem já a importava deste módulo.
export { ACAO_LINK_LIGADO };

/** Quem pediu a mudança no link: a dona da sessão, com o IP e o navegador, para a auditoria. */
type ProvaDaDona = { userId: number; ipAddress: string; userAgent: string | undefined };

/** A palavra da dona ao ligar o link, como vai para a auditoria. */
export type ProvaDoLinkLigado = ProvaDaDona & {
  idioma: string; textoExibido: string;
  versaoDaAutorizacao?: typeof VERSAO_DA_AUTORIZACAO_COM_NOMES;
  /** De onde a dona ligou, quando não foi pelo painel do link: o resumo por e-mail (H22) liga o link junto com o envio. */
  origem?: "resumo_por_email";
};

/** O que a dona escolhe ao ligar o link (H23). Sem escolha, o link de antes: sem senha e com o áudio. */
export type OpcoesDoLink = { comSenha?: boolean; incluirAudio?: boolean };

/** O link ligado e a senha dele, que sai só para quem acabou de criá-lo (null no link que já estava ligado, ou sem senha). */
export type LinkLigado = { token: string; senha: string | null };

// Os mesmos cortes do createAuditLog (server/security.ts).
function quemPediu(prova: ProvaDaDona) {
  return {
    userId: prova.userId,
    ipAddress: prova.ipAddress.substring(0, 45),
    userAgent: prova.userAgent ? prova.userAgent.substring(0, 500) : null,
  };
}

// O freio da força bruta volta a zero junto com a senha nova, a tirada e o link desligado.
const FREIO_DO_LINK_ZERADO = { sharePasswordFailures: 0, sharePasswordFailedAt: null, sharePasswordLockedUntil: null };

/**
 * O link desligado: sem token, sem senha e com o freio zerado. O desligar da
 * dona e a junção de reuniões (H17, server/juntar-reunioes.ts) gravam isto; o
 * link novo sai com o que a dona escolher na hora de ligar.
 */
export const LINK_DESLIGADO = { shareToken: null, sharePasswordHash: null, ...FREIO_DO_LINK_ZERADO };

/**
 * O link de antes da H23, sem senha e com o áudio: liga e devolve só o token
 * (ligarLinkAbertoComOpcoes, abaixo, faz o trabalho). É o que a tela manda
 * quando não escolhe nada, a aba aberta antes do deploy.
 */
export async function ligarLinkAberto(ownerId: string, meetingId: string, prova: ProvaDoLinkLigado): Promise<string> {
  return (await ligarLinkAbertoComOpcoes(ownerId, meetingId, prova)).token;
}

/**
 * Liga o link da reunião e devolve o token, ou devolve o que já está ligado.
 * O UPDATE só grava sobre token nulo: dois pedidos ao mesmo tempo (duplo
 * clique, duas abas) ficam com o MESMO link, porque o segundo não acha mais
 * token nulo e a leitura de depois devolve o do primeiro.
 *
 * A confirmação da dona de que as pessoas que falaram autorizaram é a única
 * prova de que a voz delas pode ficar aberta a quem tiver o link. Por isso ela
 * entra em `audit_logs` na MESMA transação, com IP e user-agent, por insert
 * direto que lança (o `createAuditLog` engole o erro): sem a linha, o link não
 * liga. É o padrão da declaração de maioridade (server/maioridade.ts). Como no
 * aceite do NDA da Deal Room, a linha guarda também o texto que a dona viu e o
 * idioma dele, com o hash: a frase da caixa vai mudar (a Cris revisa), e a
 * prova de um link antigo tem de dizer o que foi confirmado naquele dia.
 *
 * A linha guarda ainda a versão da confirmação (H3b): 2 quando a tela manda a
 * caixa que fala dos nomes das vozes, e 1 quando não manda nada, que é a aba
 * aberta antes do deploy, com a frase antiga. Só a versão 2 deixa o link
 * mostrar os nomes (linkMostraOsNomes, em autorizacao-do-link-aberto.ts).
 *
 * Desde a H23, a dona escolhe ao ligar a senha de 6 dígitos, gerada aqui, e se
 * o link leva o áudio, e a linha da auditoria diz como o link ficou. Tudo no
 * mesmo UPDATE que grava o token: o link pedido com senha nunca abre um
 * instante sem ela. A senha em texto volta só a quem criou o link; o banco
 * guarda o hash. O hash sai antes da transação, para o scrypt não segurar a
 * linha.
 *
 * O scrypt custa 16 MiB e dezenas de milissegundos do pool do libuv (o mesmo
 * do DNS das conexões novas ao banco): antes dele, uma leitura barata recusa a
 * reunião que não é da dona ou não está pronta, e o link que já está ligado
 * fica como está, sem senha sorteada à toa (confirmarLinkJaLigado). O router
 * ainda conta cada ligar com senha no teto das senhas (routers/meetings.ts).
 */
export async function ligarLinkAbertoComOpcoes(
  ownerId: string,
  meetingId: string,
  prova: ProvaDoLinkLigado,
  opcoes: OpcoesDoLink = {},
): Promise<LinkLigado> {
  const db = await exigirDb();
  if (opcoes.comSenha === true) {
    const [atual] = await db.select({ status: meetings.status, shareToken: meetings.shareToken, trashedAt: meetings.trashedAt }).from(meetings)
      .where(and(eq(meetings.id, meetingId), eq(meetings.ownerId, ownerId))).limit(1);
    // A reunião na lixeira (H7d) é "não encontrada", como a excluída.
    if (!atual || reuniaoForaDeVista(atual)) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_REUNIAO_NAO_ENCONTRADA);
    if (atual.status !== "ready") throw new LinkAbertoRecusado("PRECONDITION_FAILED", MENSAGEM_SO_REUNIAO_PRONTA);
    if (atual.shareToken) {
      const confirmado = await db.transaction(tx => confirmarLinkJaLigado(tx, ownerId, meetingId, prova));
      if (confirmado) return confirmado;
      // Desligado nesse meio-tempo: liga abaixo, já com a senha.
    }
  }
  const senha = opcoes.comSenha === true ? gerarSenhaDoLink() : null;
  const hash = senha ? await hashDaSenhaDoLink(senha) : null;
  const ligado = await db.transaction(tx => ligarNaTransacao(tx, ownerId, meetingId, prova, { senha, hash, incluirAudio: opcoes.incluirAudio !== false }));
  return { token: ligado.token, senha: ligado.senha };
}

type Transacao = Parameters<Parameters<Awaited<ReturnType<typeof exigirDb>>["transaction"]>[0]>[0];

/** O link ligado e como ele ficou: se pede a senha e se leva o áudio (H23). */
export type EstadoDoLinkLigado = { token: string; comSenha: boolean; comAudio: boolean };

/**
 * O link de antes da H23 (sem senha e com o áudio), na transação de quem
 * chama: o resumo por e-mail (H22, server/resumo-por-email.ts) liga o link e
 * grava os envios numa transação só, e a recusa de um desfaz o outro. Devolve o
 * token e como o link ficou, que o texto do e-mail segue. Lançar aqui desfaz o
 * UPDATE.
 *
 * `incluirAudio: false` liga o link sem o áudio: é o da reunião sem gravação
 * (a de documento, H12 e H12b, e a de vídeo do YouTube, H13), como o
 * "Compartilhar" a liga. Sem a opção, com o áudio.
 */
export async function ligarLinkAbertoNaTransacao(
  tx: Transacao,
  ownerId: string,
  meetingId: string,
  prova: ProvaDoLinkLigado,
  opcoes: { incluirAudio?: boolean } = {},
): Promise<EstadoDoLinkLigado> {
  const { token, comSenha, comAudio } = await ligarNaTransacao(tx, ownerId, meetingId, prova, { senha: null, hash: null, incluirAudio: opcoes.incluirAudio !== false });
  return { token, comSenha, comAudio };
}

/**
 * O corpo das duas: o token, a senha e o áudio num UPDATE só, e a confirmação
 * da dona em `audit_logs` na mesma transação.
 */
async function ligarNaTransacao(
  tx: Transacao,
  ownerId: string,
  meetingId: string,
  prova: ProvaDoLinkLigado,
  escolha: { senha: string | null; hash: string | null; incluirAudio: boolean },
): Promise<LinkLigado & EstadoDoLinkLigado> {
  const tokenNovo = gerarTokenDoLink();
  const daDona = and(eq(meetings.id, meetingId), eq(meetings.ownerId, ownerId));
  // A reunião na lixeira (H7d) não liga link, nem na corrida com o "mandar
  // para a lixeira", que trava a mesma linha.
  await tx.update(meetings).set({ shareToken: tokenNovo, sharePasswordHash: escolha.hash, shareAudio: escolha.incluirAudio, ...FREIO_DO_LINK_ZERADO })
    .where(and(daDona, eq(meetings.status, "ready"), isNull(meetings.shareToken), foraDaLixeira()));
  const [reuniao] = await tx.select({
    status: meetings.status, shareToken: meetings.shareToken, sharePasswordHash: meetings.sharePasswordHash, shareAudio: meetings.shareAudio,
    trashedAt: meetings.trashedAt,
  }).from(meetings).where(daDona).limit(1);
  // Lançar aqui desfaz o UPDATE.
  if (!reuniao || reuniaoForaDeVista(reuniao)) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_REUNIAO_NAO_ENCONTRADA);
  // Em gravação, processando ou com falha não há o que compartilhar ainda.
  if (reuniao.status !== "ready" || !reuniao.shareToken) throw new LinkAbertoRecusado("PRECONDITION_FAILED", MENSAGEM_SO_REUNIAO_PRONTA);
  // O link já estava ligado (duplo clique, outra aba): fica como estava, e a
  // senha sorteada aqui não vale nada. A dona troca a senha para ver uma.
  const criou = reuniao.shareToken === tokenNovo;
  // Como o link ficou, com a leitura do link (reuniaoDoLink): hash que não é
  // nulo pede a senha, e só o `true` do banco leva o áudio.
  const comSenha = reuniao.sharePasswordHash !== null;
  const comAudio = reuniao.shareAudio === true;
  await tx.insert(auditLogs).values(linhaDaConfirmacao(prova, meetingId, { comSenha, incluirAudio: reuniao.shareAudio }));
  return { token: reuniao.shareToken, senha: criou ? escolha.senha : null, comSenha, comAudio };
}

/**
 * Ligar com senha o link que já está ligado (duplo clique, outra aba): nada
 * muda no link e nenhuma senha é sorteada, e a confirmação da dona vai à
 * auditoria como em todo ligar (a mais nova decide os nomes das vozes, H3b).
 * Null se o link foi desligado nesse meio-tempo: quem chama liga com a senha.
 */
async function confirmarLinkJaLigado(tx: Transacao, ownerId: string, meetingId: string, prova: ProvaDoLinkLigado): Promise<LinkLigado | null> {
  const [reuniao] = await tx.select({
    status: meetings.status, shareToken: meetings.shareToken, sharePasswordHash: meetings.sharePasswordHash, shareAudio: meetings.shareAudio, trashedAt: meetings.trashedAt,
  }).from(meetings).where(and(eq(meetings.id, meetingId), eq(meetings.ownerId, ownerId))).limit(1).for("update");
  if (!reuniao || reuniaoForaDeVista(reuniao)) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_REUNIAO_NAO_ENCONTRADA);
  if (reuniao.status !== "ready") throw new LinkAbertoRecusado("PRECONDITION_FAILED", MENSAGEM_SO_REUNIAO_PRONTA);
  if (!reuniao.shareToken) return null;
  await tx.insert(auditLogs).values(linhaDaConfirmacao(prova, meetingId, { comSenha: reuniao.sharePasswordHash !== null, incluirAudio: reuniao.shareAudio }));
  return { token: reuniao.shareToken, senha: null };
}

/** A linha da confirmação da dona em `audit_logs`, a cada ligar, com como o link ficou (H23). */
function linhaDaConfirmacao(prova: ProvaDoLinkLigado, meetingId: string, link: { comSenha: boolean; incluirAudio: boolean | null }) {
  return {
    ...quemPediu(prova),
    action: ACAO_LINK_LIGADO,
    resource: "meetings",
    resourceId: meetingId,
    details: {
      autorizacaoDasPessoas: true,
      // Ausente vale 1: a aba velha, com a frase antiga, nunca grava "2".
      versaoDaAutorizacao: prova.versaoDaAutorizacao === VERSAO_DA_AUTORIZACAO_COM_NOMES ? VERSAO_DA_AUTORIZACAO_COM_NOMES : 1,
      idioma: prova.idioma,
      textoExibido: prova.textoExibido,
      textoHash: crypto.createHash("sha256").update(prova.textoExibido).digest("hex"),
      // Como o link ficou (H23): com o pedido de agora, ou como já estava.
      comSenha: link.comSenha,
      incluirAudio: link.incluirAudio,
      // De onde a dona ligou (H22), quando não foi pelo painel do link.
      ...(prova.origem ? { origem: prova.origem } : {}),
    },
    status: "success" as const,
    riskLevel: "medium" as const,
  };
}

/**
 * Desliga o link: quem tem o endereço perde o acesso na hora. Desligar duas
 * vezes não é erro. A senha sai junto: o link novo sai com o que a dona
 * escolher na hora de ligar.
 */
export async function desligarLinkAberto(ownerId: string, meetingId: string): Promise<void> {
  const db = await exigirDb();
  const daDona = and(eq(meetings.id, meetingId), eq(meetings.ownerId, ownerId));
  await db.update(meetings).set(LINK_DESLIGADO).where(daDona);
  const [reuniao] = await db.select({ id: meetings.id }).from(meetings).where(daDona).limit(1);
  if (!reuniao) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_REUNIAO_NAO_ENCONTRADA);
}

/**
 * A reunião da dona com o link ligado, com a linha travada até o fim da
 * transação, ou a recusa: outra conta e reunião excluída levam NOT_FOUND; o
 * link desligado, PRECONDITION_FAILED.
 */
async function linkLigadoDaDona(tx: Transacao, ownerId: string, meetingId: string) {
  const daDona = and(eq(meetings.id, meetingId), eq(meetings.ownerId, ownerId));
  const [reuniao] = await tx.select({
    status: meetings.status, shareToken: meetings.shareToken, sharePasswordHash: meetings.sharePasswordHash, shareAudio: meetings.shareAudio,
    trashedAt: meetings.trashedAt,
  }).from(meetings).where(daDona).limit(1).for("update");
  if (!reuniao || reuniaoForaDeVista(reuniao)) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_REUNIAO_NAO_ENCONTRADA);
  if (reuniao.status !== "ready" || !reuniao.shareToken) throw new LinkAbertoRecusado("PRECONDITION_FAILED", MENSAGEM_LINK_DESLIGADO);
  return { ...reuniao, daDona };
}

/**
 * Uma senha nova para o link ligado (H23): liga a senha no link que não tinha,
 * ou troca a que havia. A anterior deixa de valer na hora, e quem entrou com
 * ela perde a entrada (o cookie é preso ao hash). Devolve a senha em texto,
 * a única vez que ela sai do servidor.
 */
export async function novaSenhaDoLink(ownerId: string, meetingId: string, prova: ProvaDaDona): Promise<string> {
  const senha = gerarSenhaDoLink();
  const hash = await hashDaSenhaDoLink(senha);
  const db = await exigirDb();
  return db.transaction(async tx => {
    const reuniao = await linkLigadoDaDona(tx, ownerId, meetingId);
    await tx.update(meetings).set({ sharePasswordHash: hash, ...FREIO_DO_LINK_ZERADO }).where(reuniao.daDona);
    await tx.insert(auditLogs).values({
      ...quemPediu(prova),
      action: ACAO_SENHA_DO_LINK_LIGADA, resource: "meetings", resourceId: meetingId,
      details: { troca: reuniao.sharePasswordHash !== null },
      status: "success", riskLevel: "medium",
    });
    return senha;
  });
}

/**
 * Tira a senha do link ligado: quem tem o endereço volta a abrir sem senha.
 * Tirar o que não existe não é erro nem vai à auditoria.
 */
export async function tirarSenhaDoLink(ownerId: string, meetingId: string, prova: ProvaDaDona): Promise<void> {
  const db = await exigirDb();
  await db.transaction(async tx => {
    const reuniao = await linkLigadoDaDona(tx, ownerId, meetingId);
    if (reuniao.sharePasswordHash === null) return;
    await tx.update(meetings).set({ sharePasswordHash: null, ...FREIO_DO_LINK_ZERADO }).where(reuniao.daDona);
    await tx.insert(auditLogs).values({
      ...quemPediu(prova),
      action: ACAO_SENHA_DO_LINK_TIRADA, resource: "meetings", resourceId: meetingId,
      status: "success", riskLevel: "medium",
    });
  });
}

/**
 * Se o link ligado leva o áudio (H23). Desligado, a página do link deixa de
 * receber a gravação e a rota do áudio recusa na hora; quem já tinha o áudio
 * carregado segue ouvindo até a URL assinada vencer (1 hora), como ao desligar
 * o link. A mesma escolha de novo não muda nada nem vai à auditoria.
 */
export async function mudarAudioDoLink(ownerId: string, meetingId: string, incluirAudio: boolean, prova: ProvaDaDona): Promise<void> {
  const db = await exigirDb();
  await db.transaction(async tx => {
    const reuniao = await linkLigadoDaDona(tx, ownerId, meetingId);
    if (reuniao.shareAudio === incluirAudio) return;
    await tx.update(meetings).set({ shareAudio: incluirAudio }).where(reuniao.daDona);
    await tx.insert(auditLogs).values({
      ...quemPediu(prova),
      action: ACAO_AUDIO_DO_LINK, resource: "meetings", resourceId: meetingId,
      details: { incluirAudio },
      status: "success", riskLevel: incluirAudio ? "medium" : "low",
    });
  });
}

/**
 * A reunião por trás de um link ligado; null quando não há (link que não
 * existe, desligado, de reunião que não está pronta ou de conta inativa); ou
 * "senha", quando o link tem senha e o pedido não traz o cookie de quem a
 * acertou (H23). Só reunião pronta, de conta ativa: a conta desativada pela
 * administração (ou pelo bloqueio automático) deixa de servir o que
 * compartilhou, como deixa de entrar.
 *
 * Os cookies vêm do contexto do pedido (comCookiesDoPedido, que o router do
 * link e a rota do áudio abrem). Fora dele não há cookie, e o link com senha
 * recusa.
 */
async function reuniaoDoLink(token: string) {
  // A credencial da participante (R1b): a mesma leitura do link, aberta pela
  // participação ativa da conta logada, e não pelo token. Sem sessão, ou sem
  // participação, é o link que não existe.
  const daParticipante = reuniaoDaCredencial(token);
  if (daParticipante) return leituraDaParticipante(daParticipante);
  if (!FORMATO_DO_TOKEN.test(token)) return null;
  const db = await exigirDb();
  const [reuniao] = await db.select({
    id: meetings.id,
    ownerId: meetings.ownerId,
    title: meetings.title,
    status: meetings.status,
    createdAt: meetings.createdAt,
    shareToken: meetings.shareToken,
    audioPipeline: meetings.audioPipeline,
    sharePasswordHash: meetings.sharePasswordHash,
    shareAudio: meetings.shareAudio,
    origem: meetings.origem,
    sourceUrl: meetings.sourceUrl,
    contaAtiva: users.isActive,
    // A lixeira (H7d), no fim: as leituras em posição (os dublês) não mudam.
    trashedAt: meetings.trashedAt,
  }).from(meetings)
    .innerJoin(users, eq(users.openId, meetings.ownerId))
    .where(eq(meetings.shareToken, token))
    .limit(1);
  // A coluna herda a collation do banco, que não distingue maiúsculas (a
  // ressalva de server/db.ts sobre os nomes de contexto): no SQL, "AbC..." e
  // "abc..." acham a mesma linha. A igualdade exata fica aqui, em JS, para a
  // variação de caixa não abrir o link nem virar outro balde do teto.
  // A reunião na lixeira (H7d) não abre pelo link: mandar para a lixeira já
  // desliga o link, e esta regra cobre a corrida e o que escapar dela.
  if (!reuniao || reuniao.shareToken !== token || reuniao.status !== "ready" || !reuniao.contaAtiva || estaNaLixeira(reuniao.trashedAt)) return null;
  // As duas regras da H23 falham fechadas: hash que não é nulo pede a entrada,
  // e só o `true` do banco serve o áudio.
  if (reuniao.sharePasswordHash !== null && !entradaValida(token, reuniao.sharePasswordHash, cookiesDoPedido())) return "senha" as const;
  return {
    id: reuniao.id, ownerId: reuniao.ownerId, title: reuniao.title, createdAt: reuniao.createdAt, emPartes: reuniao.audioPipeline === "slices",
    comAudio: reuniao.shareAudio === true, participante: false, membraDaEquipe: false,
    // A reunião que nasceu de um documento (H12): o link mostra o texto e o
    // resumo, como a transcrição de sempre, e NUNCA o arquivo, que é só da dona.
    documento: ehReuniaoDeDocumento(reuniao.origem),
    // A reunião que veio de um vídeo do YouTube (H13): só o id do vídeo, que é
    // o que o "▶" precisa para abrir o vídeo no segundo da fala. O vídeo é
    // público (o Gemini só lê vídeo público), e a URL guardada não sai inteira.
    videoDoYoutube: idDoVideoDaReuniao(reuniao),
  };
}

/**
 * A reunião que a participante lê (R1b), na forma da leitura do link: sempre
 * com o áudio (a gravação é dela também, como a transcrição), e marcada como
 * da participante, para os nomes das vozes não dependerem da confirmação do
 * link. A participação é conferida a cada leitura: removida, saiu, reunião na
 * lixeira ou dona desativada, e a próxima leitura já recusa.
 */
async function leituraDaParticipante(meetingId: string) {
  const leitora = leitoraDoPedido();
  if (!leitora) return null;
  // A membra da equipe (R2) lê as reuniões da pasta pela mesma credencial:
  // a participação vem primeiro, e sem ela vale a equipe ativa da pasta.
  const daParticipante = await reuniaoDaParticipante(leitora, meetingId);
  const reuniao = daParticipante ?? await reuniaoDaMembra(leitora, meetingId);
  if (!reuniao) return null;
  return {
    id: reuniao.id, ownerId: reuniao.ownerId, title: reuniao.title, createdAt: reuniao.createdAt, emPartes: reuniao.audioPipeline === "slices",
    // A membra da equipe lê como a participante, mas os nomes das contas das
    // participantes (H3c) não saem para ela (vozesDoLink, abaixo).
    comAudio: true, participante: true, membraDaEquipe: !daParticipante,
    documento: ehReuniaoDeDocumento(reuniao.origem),
    videoDoYoutube: idDoVideoDaReuniao(reuniao),
  };
}

/** Os segmentos no contrato do desenho ({inicio, fim, falante, texto, lacuna?}), sem outro campo. */
export function segmentosDoContrato(bruto: unknown): Array<{ inicio: number; fim: number; falante: string; texto: string; lacuna?: true }> {
  if (!Array.isArray(bruto)) return [];
  const saida: Array<{ inicio: number; fim: number; falante: string; texto: string; lacuna?: true }> = [];
  for (const s of bruto) {
    if (!s || typeof s !== "object") continue;
    const { inicio, fim, falante, texto, lacuna } = s as Record<string, unknown>;
    if (!Number.isFinite(inicio) || !Number.isFinite(fim) || typeof falante !== "string" || typeof texto !== "string") continue;
    saida.push({ inicio: Number(inicio), fim: Number(fim), falante: falante.slice(0, 4), texto, ...(lacuna === true ? { lacuna: true as const } : {}) });
  }
  return saida;
}

/**
 * A reunião do link, ou a recusa: NOT_FOUND para o link que não existe e o
 * desligado, que parecem iguais; UNAUTHORIZED para o link com senha sem a
 * entrada de quem a acertou (H23).
 */
export async function exigirReuniaoDoLink(token: string) {
  const reuniao = await reuniaoDoLink(token);
  if (!reuniao) throw new LinkAbertoRecusado("NOT_FOUND", MENSAGEM_LINK_NAO_ENCONTRADO);
  if (reuniao === "senha") throw new LinkAbertoRecusado("UNAUTHORIZED", MENSAGEM_SENHA_DO_LINK_PEDIDA);
  return reuniao;
}

/**
 * Os nomes que a dona deu às vozes, para a página do link (H3b, decisão do
 * Roberto de 16/11/2026): só se o link foi ligado com a confirmação que fala
 * deles; senão, nenhum, e a página mostra "Falante n". Saem por
 * nomesDosFalantes, como na tela da dona: só as chaves F1 a F99, cada nome
 * aparado e cortado em 60 caracteres, e o par inválido da coluna (JSON livre)
 * cai. Nada além do mapa: nem o nome da dona, nem conta, nem id.
 */
async function vozesDoLink(db: Awaited<ReturnType<typeof exigirDb>>, reuniao: { id: string; ownerId: string; participante: boolean; membraDaEquipe: boolean }) {
  // A participante (R1b) vê os nomes sempre, como a dona: ela aceitou entrar
  // com o aviso de que os nomes das vozes aparecem. Os nomes das contas
  // ligadas às vozes (H3c) entram para a participante e no link com os nomes;
  // as juntadas, sem dado pessoal, saem sempre. A membra da equipe (R2) vê os
  // nomes que a dona deu e o da dona, mas NUNCA o da conta de uma
  // participante: a participante aceitou aparecer para a dona, para as outras
  // participantes e para o link aberto, não para a equipe da pasta.
  const comNomes = reuniao.participante || await linkMostraOsNomes(db, reuniao.id);
  return vozesDaReuniao(db, reuniao, { comNomes, contasDasParticipantes: !reuniao.membraDaEquipe });
}

/**
 * O que a página do link mostra: título, data, transcrição, gravação e os
 * nomes das vozes. O endereço do áudio é o da rota do link, nunca o do proxy
 * da dona (/manus-storage/, que pede a sessão dela), e nada aqui traz o id da
 * dona, o da reunião ou a chave do bucket (a rota do áudio, abaixo, revela o
 * caminho no destino do 307). Sem o áudio (H23), a gravação nem é lida:
 * `audioIncluido` falso, sem gravação e sem os avisos dela.
 */
export async function verReuniaoPeloLink(token: string) {
  const reuniao = await exigirReuniaoDoLink(token);
  const db = await exigirDb();
  // As falas por falante (D1) vão junto: são o mesmo texto da transcrição,
  // separado por voz e tempo, com o rótulo F1, F2... A página troca o rótulo
  // pelo nome do `vozes`, ou por "Falante n".
  // A versão que a dona vê, editada ou não (H18). A da IA (original_transcript
  // e original_segments) nunca é selecionada: do link sai só se a dona editou.
  const [transcricao] = await db.select({
    texto: meetingTranscripts.transcript, idioma: meetingTranscripts.language, segmentos: meetingTranscripts.segments,
    editada: transcricaoEstaEditada,
  })
    .from(meetingTranscripts)
    .where(and(eq(meetingTranscripts.meetingId, reuniao.id), eq(meetingTranscripts.ownerId, reuniao.ownerId)))
    .limit(1);
  // Só reunião pronta tem link aberto (reuniaoDoLink recusa as outras). A de
  // documento não tem áudio, e o PDF dela não sai pelo link: nem consulta. O
  // link sem o áudio (H23) também não lê a gravação.
  const { recording, recordingExpired, recordingDeletionPending } = reuniao.documento || !reuniao.comAudio
    ? { recording: null, recordingExpired: false, recordingDeletionPending: false }
    : await gravacaoParaOuvir(db, reuniao.ownerId, reuniao.id, { createdAt: reuniao.createdAt, status: "ready", emPartes: reuniao.emPartes });
  const { nomes: vozes, juntadas } = await vozesDoLink(db, reuniao);
  return {
    titulo: reuniao.title,
    criadaEm: reuniao.createdAt,
    // A página troca "Transcrição" por "Texto do documento" e não fala de áudio.
    documento: reuniao.documento,
    // Só os campos do contrato do segmento, e só segmentos nesse formato: a coluna
    // é JSON livre, e nada além da fala, da voz e do tempo sai pelo link público.
    // `editada`: a dona corrigiu a transcrição (H18), e a página diz isso a quem lê.
    transcricao: transcricao
      ? { texto: transcricao.texto, idioma: transcricao.idioma, segmentos: segmentosDoContrato(transcricao.segmentos), editada: !!Number(transcricao.editada) }
      : null,
    gravacao: recording
      ? {
          url: enderecoDoAudioDoLink(token), mimeType: recording.mimeType, durationSeconds: recording.durationSeconds, expiresAt: recording.expiresAt,
          // Cada parte pela rota do link (nunca o proxy da dona), com ?parte.
          partes: recording.partes.map(p => ({
            seq: p.seq, url: reuniao.emPartes ? `${enderecoDoAudioDoLink(token)}?parte=${p.seq}` : enderecoDoAudioDoLink(token),
            mimeType: p.mimeType, inicioSegundos: p.inicioSegundos, duracaoSegundos: p.duracaoSegundos,
          })),
        }
      : null,
    // "Foi apagada" só quando o áudio saiu do bucket; vencido e ainda saindo é outro aviso.
    gravacaoExpirada: recordingExpired,
    gravacaoSaindo: recordingDeletionPending,
    // A dona tirou o áudio do link (H23): a página diz isso no lugar do player.
    audioIncluido: reuniao.comAudio,
    // O resumo guardado e a resposta da IA chegam com o rótulo ({F2}): a página
    // os troca pelo nome com este mesmo mapa. A IA nunca recebe os nomes.
    vozes,
    // As vozes juntadas pela dona (H3c, { F3: "F1" }): a página mostra {F3}
    // como a principal. Sem dado pessoal: sai também no link sem os nomes.
    juntadas,
    // A leitura da participante (R1b), e não do link: a página dela mostra a
    // dona e o "Sair desta reunião".
    participante: reuniao.participante,
    // O vídeo do YouTube de onde a reunião veio (H13), ou null: a página não
    // tem player (a CSP não deixa embutir o YouTube), e o "▶" de cada fala abre
    // o vídeo no segundo dela, numa aba nova.
    videoDoYoutube: reuniao.videoDoYoutube,
  };
}

/**
 * A chave do áudio que o link toca agora, ou null: link desligado, com senha
 * sem a entrada, sem o áudio (H23), sem gravação ou com o áudio vencido.
 */
export async function chaveDoAudioDoLink(token: string, parte?: number): Promise<string | null> {
  const reuniao = await reuniaoDoLink(token);
  if (!reuniao || reuniao === "senha" || !reuniao.comAudio) return null;
  const db = await exigirDb();
  // A reunião em partes toca cada parte pela posição (?parte); sem ela, a primeira.
  if (reuniao.emPartes) {
    const [linha] = await db.select({ storageKey: meetingAudioSlices.storageKey, expiresAt: meetingAudioSlices.expiresAt, status: meetingAudioSlices.status })
      .from(meetingAudioSlices)
      .where(and(eq(meetingAudioSlices.meetingId, reuniao.id), eq(meetingAudioSlices.ownerId, reuniao.ownerId), eq(meetingAudioSlices.seq, parte ?? 0)))
      .limit(1);
    if (!linha || linha.expiresAt <= Date.now() || (linha.status !== "received" && linha.status !== "transcribed")) return null;
    return linha.storageKey;
  }
  // A mais recente, como em gravacaoParaOuvir: é a que a página mostra.
  const [gravacao] = await db.select({ storageKey: meetingRecordings.storageKey, expiresAt: meetingRecordings.expiresAt })
    .from(meetingRecordings)
    .where(and(eq(meetingRecordings.meetingId, reuniao.id), eq(meetingRecordings.ownerId, reuniao.ownerId)))
    .orderBy(desc(meetingRecordings.createdAt))
    .limit(1);
  if (!gravacao || gravacao.expiresAt <= Date.now()) return null;
  return gravacao.storageKey;
}

/**
 * As duas rotas Express do link, antes do tRPC e da página:
 *  - a página /r/{token} é a mesma aplicação de sempre; o servidor só pede aos
 *    buscadores que não a guardem, se alguém publicar o endereço;
 *  - o áudio responde 307 para a URL assinada, como o proxy da dona, mas pelo
 *    token, sem sessão. O destino do 307 traz o caminho do arquivo no bucket
 *    (o openId da dona, aleatório, e o id da reunião), como no proxy da dona;
 *    nenhum dos dois abre nada sem sessão. A URL assinada vale 1 hora
 *    (server/storage.ts): desligar o link barra a página e os pedidos novos na
 *    hora, mas quem já tinha a gravação carregada segue ouvindo até ela vencer.
 *    O áudio do link com senha (H23) pede o cookie de quem a acertou, que o
 *    navegador manda junto com o pedido do player.
 * As dependências entram por parâmetro só para o teste da rota trocá-las.
 */
export function registrarRotasDoLinkAberto(
  app: Express,
  { acharChave, assinar, lerLeitora = leitoraDaRota }: {
    acharChave: (token: string, parte?: number) => Promise<string | null>; assinar: (chave: string) => Promise<string>;
    lerLeitora?: (req: Request, token: string) => Promise<LeitoraDoLink | null>;
  } = { acharChave: chaveDoAudioDoLink, assinar: storageGetSignedUrl },
) {
  // O convite (R1b) e a reunião compartilhada com a participante ganham a
  // mesma marca: o endereço do convite leva o token, e nenhum buscador o guarda.
  // O convite da equipe e as páginas da equipe (R2) também, e a do visitante da sala (V3).
  for (const rota of [
    ROTA_DA_REUNIAO_ABERTA, ROTA_DO_CONVITE, ROTA_DA_REUNIAO_COMPARTILHADA, ROTA_DO_CONVITE_DA_EQUIPE, ROTA_DAS_EQUIPES, ROTA_DO_VISITANTE_DA_SALA,
  ]) {
    app.use(rota, (_req, res, next) => {
      res.set("X-Robots-Tag", "noindex, nofollow");
      next();
    });
  }

  app.get(`${ROTA_DO_AUDIO_DO_LINK}/:token/audio`, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    let chave: string | null;
    try {
      // ?parte só vale como número inteiro pequeno; qualquer outra coisa é a primeira.
      const parte = /^\d{1,4}$/.test(String(req.query.parte ?? "")) ? Number(req.query.parte) : undefined;
      // Os cookies do pedido vão ao contexto: é por eles que o link com senha abre.
      // A participante (R1b) abre o áudio pela sessão dela, com a credencial no endereço.
      const token = String(req.params.token ?? "");
      const leitora = await lerLeitora(req, token);
      chave = await comCookiesDoPedido(req.headers.cookie, () => acharChave(token, parte), leitora);
    } catch (erro) {
      // Banco fora do ar não é "link desligado": 404 faria a página dizer que
      // a gravação sumiu. Fora do tRPC não há middleware que traduza.
      if (ehErroDeBancoIndisponivel(erro)) {
        console.error(`[LinkAberto] banco indisponível ao achar o áudio: ${descreverErroDeBanco(erro)}`);
        res.status(503).send(MENSAGEM_BANCO_INDISPONIVEL);
        return;
      }
      // Sem o objeto do erro: o do drizzle traz os parâmetros da consulta, e
      // um deles é o token, que abre a reunião. A descrição tira os parâmetros.
      console.error(`[LinkAberto] a busca do áudio falhou: ${descreverErroDeBanco(erro)}`);
      res.status(500).send("Erro ao buscar a gravação");
      return;
    }
    if (!chave) {
      res.status(404).send("Gravação não encontrada");
      return;
    }
    try {
      res.redirect(307, await assinar(chave));
    } catch (erro) {
      console.error(`[LinkAberto] a URL assinada do áudio falhou: ${descreverErroDeBanco(erro)}`);
      res.status(503).send("Storage não configurado ou indisponível");
    }
  });
}
