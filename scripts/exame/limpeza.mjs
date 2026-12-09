// Plano de limpeza do exame de produção (scripts/checar-producao.mjs), declarado
// como DADOS para o teste conferir contra drizzle/schema.ts e para a leitora saber
// exatamente o que sai do banco.
//
// Regras:
// - Cada par é (tabela, coluna) com o nome NO BANCO, não a propriedade TypeScript:
//   `private_contacts.ownerId` é camelCase enquanto as irmãs da rede particular
//   (contexts, contact_assets, ai_match_suggestions...) usam `owner_id`. Um nome
//   errado aqui não dá erro de sintaxe no MySQL: dá "Unknown column" que o exame
//   antigo engolia, ou zero linhas apagadas em silêncio.
// - Não há FOREIGN KEY em nenhuma das 50 tabelas, então nada cascateia: o que não
//   estiver listado aqui vira órfão para sempre. A única ordem que importa é a do
//   cabeçalho de conexão, que sai ANTES dos participantes (ver "conexao" abaixo).
// - Chaves: "openId" (varchar, módulo da rede particular), "id" (int, módulo
//   institucional), "email" (login_attempts guarda o e-mail em `identifier`),
//   "opp" (id da oportunidade que o exame cria) e "conexao" (id varchar de
//   conexoes_registradas ocupada só pelas QA, colhido por planejarColetaDeConexoes
//   antes da limpeza: o cabeçalho não tem coluna de usuária e só se acha pelos
//   participantes, que a própria limpeza apaga).
// - Ação: "apagar" para linhas de AUTORIA da conta QA (dona, remetente, publicadora);
//   "alertar" para colunas em que a QA aparece como ator secundário em registro
//   alheio (moderadora, concedente, revogadora). Nessas, a linha é de outra pessoa e
//   o exame nunca deveria ter chegado nela: contar e avisar, não apagar.
// - Este módulo é PURO: não importa mysql2, dotenv nem node:fs, não lê process.env
//   e não tem efeito de topo. Quem abre conexão é só checar-producao.mjs.

export const CHAVES = ["openId", "id", "email", "opp", "conexao"];

// A mesma lista de server/exclusao-de-conta.ts (a R1a somou as duas da consulta das reuniões).
export const ACOES_DE_AUDITORIA_PRESERVADAS = ["GOLD_ACERVO_READ", "REVOKED_SESSION_ACCESS_ATTEMPT", "MEETINGS_ADMIN_LIST", "MEETING_ADMIN_READ"];

/** Um par por coluna; a ordem é a ordem de execução. */
export const PLANO_DE_LIMPEZA = [
  // ── rede particular: chave openId (varchar) ─────────────────────────────
  { tabela: "ai_match_suggestions", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "contact_assets", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "contact_needs", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O índice de cruzamento e a fila do cruzamento grande (N4b).
  { tabela: "chaves_de_cruzamento", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "fila_de_cruzamento", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // A mesma linha, pelo id da conta (o regex reconhece user_id desde a revisão da N4b).
  { tabela: "fila_de_cruzamento", coluna: "user_id", chave: "id", acao: "apagar" },
  { tabela: "memory_documents", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_contact_suggestions", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_entities", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_transcript_translations", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_transcripts", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // As próximas ações (H5a), que nascem dos itens do resumo ou à mão.
  { tabela: "proximas_acoes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // Os lembretes no sino (H15) da próxima ação e da agenda.
  { tabela: "lembretes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O resumo guardado da reunião (H4), as traduções dele (H11) e os itens.
  { tabela: "meeting_summary_translations", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O resumo por e-mail (H22): o exame não manda e-mail, mas a conta QA que mandar sai com o resto.
  { tabela: "resumo_por_email", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O Pergunte a várias reuniões (H6c): uma linha por pergunta, sem o conteúdo. O exame
  // não pergunta, mas a conta QA que perguntar sai com o resto.
  { tabela: "perguntas_entre_reunioes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // Os modelos de resumo da dona, as preferências do resumo e o teto do refazer (H4e).
  { tabela: "modelos_de_resumo_proprios", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "preferencias_do_resumo", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "resumos_refeitos", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O áudio do resumo (H19b) e as buscas do complemento (H4i), só para o teto de 24 h.
  // O exame não gera áudio nem busca; a conta QA que fizer sai com o resto.
  { tabela: "resumo_em_audio", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O perfil de voz (H3d) e o registro dos consentimentos dele. O exame não grava
  // perfil de voz (nenhum objeto vai ao bucket); a conta QA que gravar sai com o
  // resto. Na conta real, o registro fica (server/exclusao-de-conta.ts); a conta QA
  // não é gente, e o dela sai.
  { tabela: "voice_profiles", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "voice_profile_consents", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O aceite do aviso de gravação na conta (gravar com um toque). O exame não grava
  // reunião; a conta QA que aceitar sai com o resto.
  { tabela: "recording_notice_acceptances", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "buscas_do_complemento", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_summary_items", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_summaries", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // Partes do áudio da gravação em partes. O exame não grava reunião, então as
  // contas QA não têm parte nem objeto no bucket, e este DELETE não olha o
  // bucket. Se o exame passar a gravar, a linha é o ponteiro para o objeto:
  // crie em checar-producao.mjs a guarda que context_media tem, para ela só
  // sair depois dele.
  { tabela: "meeting_audio_slices", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_recordings", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // O PDF da reunião de documento (H12). O exame não envia documento, então as
  // contas QA não têm linha nem objeto no bucket; se passar a enviar, vale o
  // mesmo aviso das partes acima: a linha só sai depois do objeto.
  { tabela: "meeting_documents", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // As fotos e os desenhos do resumo (H4g e H4h). O exame não anexa imagem, então as
  // contas QA não têm linha nem objeto no bucket; se passar a anexar, vale o mesmo
  // aviso das partes acima: a linha só sai depois do objeto.
  { tabela: "meeting_attachments", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // A agenda de reuniões (H16a): o exame não marca reunião, mas a conta QA que
  // marcar sai com o resto.
  { tabela: "agenda_reunioes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // As participantes das reuniões (R1b): as da dona QA e a conta QA como
  // participante. O exame não convida ninguém; a conta QA que convidar sai com o resto.
  { tabela: "meeting_participants", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_participants", coluna: "userId", chave: "id", acao: "apagar" },
  // A sala de vídeo (V1): as salas da dona QA, as presenças nelas e a conta QA
  // como participante na sala de outra. O exame não abre sala; a conta QA que
  // abrir sai com o resto. O consumo do mês não tem coluna de pessoa e fica.
  { tabela: "meeting_room_presences", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_room_presences", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "meeting_rooms", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meetings", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // Os espaços de equipe (R2): o exame não cria equipe, mas a conta QA que
  // criar, ou que entrar numa, sai com o resto. Antes das pastas.
  { tabela: "meeting_folder_members", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "meeting_folder_members", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "meeting_folder_tasks", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // As pastas das reuniões (H7d): o exame não cria pasta, mas a conta QA que
  // criar sai com o resto. Depois das reuniões, que apontam para elas.
  { tabela: "meeting_folders", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "enrichment_suggestions", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "enrichment_messages", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "enrichment_sessions", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "context_media", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "context_media", coluna: "uploaded_by", chave: "openId", acao: "apagar" },
  { tabela: "context_participants", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "contact_contexts", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "contexts", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "network_sugestoes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // Cabeçalho da conexão registrada (o recálculo do motor privado grava um por par
  // PRIVATE_NETWORK_MATCH). Sem coluna de usuária, escapa à direção B do teste; sai
  // por id e ANTES dos participantes, só quando todos os lados são QA. O de conexão
  // com gente real fica, como na exclusão de conta.
  { tabela: "conexoes_registradas", coluna: "id", chave: "conexao", acao: "apagar" },
  { tabela: "conexoes_participantes", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "consumo_de_minutos", coluna: "owner_id", chave: "openId", acao: "apagar" },
  // A base das associações (N1): o exame não cria entidade, mas a conta QA não pode deixar rastro.
  { tabela: "pedidos_pela_entidade", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "importacao_documentos_vistos", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "importacoes_de_entidade", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "entidade_membros", coluna: "owner_id", chave: "openId", acao: "apagar" },
  { tabela: "private_contacts", coluna: "ownerId", chave: "openId", acao: "apagar" },
  { tabela: "entidades", coluna: "owner_id", chave: "openId", acao: "apagar" },

  // ── oportunidade do exame: chave opp ────────────────────────────────────
  { tabela: "president_validations", coluna: "opportunityId", chave: "opp", acao: "apagar" },
  { tabela: "opportunity_documents", coluna: "opportunityId", chave: "opp", acao: "apagar" },
  // Interesse ou sala aberta por conta REAL na oportunidade do exame: humano decide.
  // `excetoSe` tira da contagem as linhas cuja dona principal é a própria QA (essas
  // saem na passada de apagar); só sobra o que é de terceiros de verdade.
  { tabela: "opportunity_interests", coluna: "opportunityId", chave: "opp", acao: "alertar", excetoSe: { coluna: "userId", chave: "id" } },
  { tabela: "saved_opportunities", coluna: "opportunityId", chave: "opp", acao: "alertar", excetoSe: { coluna: "userId", chave: "id" } },
  { tabela: "deal_rooms", coluna: "opportunityId", chave: "opp", acao: "alertar", excetoSe: { coluna: "interestedId", chave: "id" } },

  // ── módulo institucional: chave id (int) ────────────────────────────────
  { tabela: "consents", coluna: "userId", chave: "id", acao: "apagar" },
  // A conexão com a Google Agenda (H16b). O exame não conecta conta Google,
  // então o DELETE não encontra nada; se um dia conectar, a linha sai com o
  // resto (a revogação na Google fica com a exclusão de conta, não com o exame).
  { tabela: "google_agenda_conexoes", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "conexoes_participantes", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "pedidos_pela_entidade", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "assinaturas_de_minutos", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "sivc_documents", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "sivc_consents", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "sivc_verifications", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "national_leaders", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "national_leaders", coluna: "nominatedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "userId", chave: "id" } },
  { tabela: "national_leaders", coluna: "revokedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "userId", chave: "id" } },
  { tabela: "president_validations", coluna: "validatedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "opportunityId", chave: "opp" } },
  { tabela: "deal_room_documents", coluna: "uploadedBy", chave: "id", acao: "apagar" },
  { tabela: "deal_room_messages", coluna: "senderId", chave: "id", acao: "apagar" },
  // Trilha de auditoria do NDA (etapa 13): hoje o exame não aceita NDA com as
  // contas QA, então o DELETE não encontra nada — mas se um dia aceitar, a
  // prova sintética sai junto com o resto.
  { tabela: "nda_acceptances", coluna: "userId", chave: "id", acao: "apagar" },
  // Sala de negociação: só sai quando as DUAS pontas são QA. A sala que uma membra
  // REAL abre na oportunidade do exame tem ownerId = QA presidente (dealRoom.ts grava
  // ownerId = opp.publishedBy) e não pode cair no DELETE: ela é alertada pelo par
  // deal_rooms.opportunityId acima e fica para decisão humana.
  // O registro do negócio fechado (A11): o exame não encerra sala, então o DELETE
  // não encontra nada; se um dia encerrar, sai antes da sala.
  { tabela: "deal_closures", coluna: "closedByUserId", chave: "id", acao: "apagar" },
  { tabela: "deal_rooms", coluna: "ownerId", chave: "id", acao: "apagar", filtroChave: { coluna: "interestedId", chave: "id" } },
  { tabela: "deal_rooms", coluna: "interestedId", chave: "id", acao: "apagar", filtroChave: { coluna: "ownerId", chave: "id" } },
  { tabela: "connections", coluna: "requesterId", chave: "id", acao: "apagar" },
  { tabela: "connections", coluna: "recipientId", chave: "id", acao: "apagar" },
  // O distribuidor do Smart Match decidiu pedidos de OUTRAS duas: fica para decisão humana.
  { tabela: "connections", coluna: "moderatedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "requesterId", chave: "id" } },
  { tabela: "matches", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "matches", coluna: "matchedUserId", chave: "id", acao: "apagar" },
  { tabela: "password_reset_tokens", coluna: "userId", chave: "id", acao: "apagar" },
  // As chaves de acesso (A6) e os desafios de cadastro delas. O exame não
  // cadastra chave, então os DELETEs não encontram nada; se um dia cadastrar, a
  // chave sintética sai junto com o resto.
  { tabela: "chaves_de_acesso", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "desafios_de_chave_de_acesso", coluna: "userId", chave: "id", acao: "apagar" },
  // Os aparelhos do push no celular. O exame não usa o app, então o DELETE não
  // encontra nada.
  { tabela: "dispositivos_de_push", coluna: "userId", chave: "id", acao: "apagar" },
  // As críticas ao app mandadas pelo menu. O exame não manda crítica, então o
  // DELETE não encontra nada.
  { tabela: "criticas_do_app", coluna: "userId", chave: "id", acao: "apagar" },
  // A conta Google ligada para entrar (A8). O exame não entra com o Google.
  { tabela: "contas_google", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "trusted_devices", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "security_events", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "security_events", coluna: "resolvedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "userId", chave: "id" } },
  { tabela: "sessions", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "platform_notifications", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "direct_messages", coluna: "senderId", chave: "id", acao: "apagar" },
  { tabela: "direct_messages", coluna: "recipientId", chave: "id", acao: "apagar" },
  { tabela: "saved_opportunities", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "opportunity_interests", coluna: "userId", chave: "id", acao: "apagar" },
  { tabela: "opportunity_documents", coluna: "uploadedBy", chave: "id", acao: "apagar" },
  { tabela: "opportunities", coluna: "publishedBy", chave: "id", acao: "apagar" },
  { tabela: "opportunities", coluna: "moderatedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "publishedBy", chave: "id" } },
  { tabela: "strategic_groups", coluna: "createdBy", chave: "id", acao: "apagar" },
  { tabela: "gold_access_grants", coluna: "grantedTo", chave: "id", acao: "apagar" },
  { tabela: "gold_access_grants", coluna: "grantedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "grantedTo", chave: "id" } },
  { tabela: "gold_access_grants", coluna: "revokedBy", chave: "id", acao: "alertar", excetoSe: { coluna: "grantedTo", chave: "id" } },
  { tabela: "user_profiles", coluna: "userId", chave: "id", acao: "apagar" },
  // Trilha de auditoria: sai o ruído do exame (LOGIN, OPPORTUNITY_CREATE...), ficam
  // as leituras do acervo Ouro e as tentativas com sessão revogada (decisão do
  // Roberto em 02/09/2026): respondem "quem viu meus contatos" mesmo para conta
  // encerrada. Nunca UPDATE aqui: a tabela é imutável por desenho.
  {
    tabela: "audit_logs", coluna: "userId", chave: "id", acao: "apagar",
    filtroExtra: "`action` NOT IN (" + ACOES_DE_AUDITORIA_PRESERVADAS.map(() => "?").join(", ") + ")",
    paramsExtra: ACOES_DE_AUDITORIA_PRESERVADAS,
  },

  // ── login_attempts guarda o e-mail em minúsculas, não o id ──────────────
  { tabela: "login_attempts", coluna: "identifier", chave: "email", acao: "apagar" },
];

/**
 * Pares (tabela, coluna) de usuária que existem no schema e ficam de fora do plano
 * de propósito. O teste exige justificativa escrita para cada um.
 */
export const EXCECOES = [
  { tabela: "strategic_groups", coluna: "memberIds", motivo: "array JSON de ids; o exame não cria nem entra em grupos, e um DELETE por coluna não se aplica" },
  { tabela: "audit_logs", coluna: "userId", motivo: "coberta pelo plano com filtro que preserva GOLD_ACERVO_READ, REVOKED_SESSION_ACCESS_ATTEMPT, MEETINGS_ADMIN_LIST e MEETING_ADMIN_READ (ver ACOES_DE_AUDITORIA_PRESERVADAS)", cobertaComFiltro: true },
];

/** Colunas do schema que apontam para usuária; o teste deriva os pares a partir delas. */
export const COLUNAS_DE_USUARIA = /^(userId|ownerId|owner_id|grantedTo|grantedBy|revokedBy|senderId|recipientId|interestedId|publishedBy|moderatedBy|uploadedBy|uploaded_by|user_id|validatedBy|resolvedBy|createdBy|nominatedBy|matchedUserId|identifier|requesterId|memberIds)$/;

function placeholders(valores) {
  return valores.map(() => "?").join(", ");
}

/**
 * Monta os comandos da limpeza para as contas e a oportunidade do exame.
 * Devolve [{ descricao, acao, sql, params }], na ordem de execução; não executa nada.
 *
 * - ids: users.id das contas QA; openIds: users.openId; emails: users.email;
 *   oppIds: ids das oportunidades criadas pelo exame; conexaoIds: o que
 *   planejarColetaDeConexoes devolveu ANTES da limpeza.
 * - `users` vem por último e exige as duas chaves (id E openId com prefixo qa_exame),
 *   para um id errado nunca apagar conta de gente.
 */
export function planejarLimpeza({ ids = [], openIds = [], emails = [], oppIds = [], conexaoIds = [], prefixoQa = "qa_exame" } = {}) {
  const valoresPor = { id: ids, openId: openIds, email: emails.map(e => e.toLowerCase()), opp: oppIds, conexao: conexaoIds };
  const comandos = [];

  for (const par of PLANO_DE_LIMPEZA) {
    const valores = valoresPor[par.chave];
    if (!valores || !valores.length) continue;
    const where = ["`" + par.coluna + "` IN (" + placeholders(valores) + ")"];
    const params = [...valores];
    if (par.filtroExtra) {
      where.push(par.filtroExtra);
      params.push(...(par.paramsExtra || []));
    }
    if (par.filtroChave) {
      // Segunda coluna que também precisa ser QA (ex.: as duas pontas da sala).
      const outros = valoresPor[par.filtroChave.chave];
      if (!outros || !outros.length) continue;
      where.push("`" + par.filtroChave.coluna + "` IN (" + placeholders(outros) + ")");
      params.push(...outros);
    }
    if (par.excetoSe) {
      // Linha cuja dona principal é QA não é "de terceiros": sai na passada de apagar.
      const proprios = valoresPor[par.excetoSe.chave];
      if (proprios && proprios.length) {
        where.push("`" + par.excetoSe.coluna + "` NOT IN (" + placeholders(proprios) + ")");
        params.push(...proprios);
      }
    }
    const verbo = par.acao === "apagar" ? "DELETE FROM" : "SELECT COUNT(*) AS n FROM";
    comandos.push({
      descricao: `${par.tabela}.${par.coluna} (${par.chave})`,
      acao: par.acao,
      sql: `${verbo} \`${par.tabela}\` WHERE ${where.join(" AND ")}`,
      params,
    });
  }

  // Notificações que a oportunidade do exame gerou em contas REAIS (alerta de
  // compatibilidade e aprovação): a chave é a URL da oportunidade, não a usuária.
  if (oppIds.length) {
    comandos.push({
      descricao: "platform_notifications.actionUrl (opp)",
      acao: "apagar",
      sql: "DELETE FROM `platform_notifications` WHERE `actionUrl` IN (" + placeholders(oppIds) + ")",
      params: oppIds.map(id => `/opportunities/${id}`),
    });
    // Só as publicadas pela QA, ou órfãs (publicadora já apagada por uma execução
    // anterior que morreu no meio). Nunca a de uma conta real com o mesmo título.
    const autoria = ids.length
      ? "(`publishedBy` IN (" + placeholders(ids) + ") OR `publishedBy` NOT IN (SELECT `id` FROM `users`))"
      : "`publishedBy` NOT IN (SELECT `id` FROM `users`)";
    comandos.push({
      descricao: "opportunities.id (opp, só as publicadas pela QA ou órfãs)",
      acao: "apagar",
      sql: "DELETE FROM `opportunities` WHERE `id` IN (" + placeholders(oppIds) + ") AND " + autoria,
      params: [...oppIds, ...ids],
    });
  }

  if (ids.length) {
    comandos.push({
      descricao: "users.id (só openId com prefixo do exame)",
      acao: "apagar",
      sql: "DELETE FROM `users` WHERE `id` IN (" + placeholders(ids) + ") AND `openId` LIKE ?",
      params: [...ids, `${prefixoQa}%`],
    });
  }

  return comandos;
}

/**
 * SELECT que colhe os ids de conexoes_registradas em que as QA participam e em que
 * NENHUM participante é de fora das QA. Roda antes de planejarLimpeza: depois que
 * os participantes saem, o cabeçalho não tem mais como ser achado.
 *
 * "De fora" é o participante cujo owner_id e userId não são QA; NULL conta como
 * "não é QA" (contato tem userId nulo, membro tem owner_id nulo), e por isso o
 * `IS NULL OR ... NOT IN`: um `NOT IN` sozinho daria NULL e esconderia o
 * participante real, apagando a conexão de alguém. Devolve null sem chave.
 */
export function planejarColetaDeConexoes({ ids = [], openIds = [] } = {}) {
  const daQa = [];
  const deFora = [];
  const paramsDaQa = [];
  const paramsDeFora = [];
  if (openIds.length) {
    daQa.push("`owner_id` IN (" + placeholders(openIds) + ")");
    paramsDaQa.push(...openIds);
    deFora.push("(`owner_id` IS NULL OR `owner_id` NOT IN (" + placeholders(openIds) + "))");
    paramsDeFora.push(...openIds);
  }
  if (ids.length) {
    daQa.push("`userId` IN (" + placeholders(ids) + ")");
    paramsDaQa.push(...ids);
    deFora.push("(`userId` IS NULL OR `userId` NOT IN (" + placeholders(ids) + "))");
    paramsDeFora.push(...ids);
  }
  if (!daQa.length) return null;
  return {
    descricao: "conexoes_registradas.id (coleta: só participantes QA)",
    sql:
      "SELECT DISTINCT `conexao_id` AS id FROM `conexoes_participantes` WHERE (" + daQa.join(" OR ") + ")" +
      " AND `conexao_id` NOT IN (SELECT `conexao_id` FROM `conexoes_participantes` WHERE " + deFora.join(" AND ") + ")",
    params: [...paramsDaQa, ...paramsDeFora],
  };
}

/**
 * Comandos da faxina de ABERTURA que não dependem de id: chaves duráveis que
 * sobrevivem à morte do processo anterior. O corpo da notificação começa com
 * aspas + título da oportunidade (opportunities.ts e matching.ts montam assim).
 */
export function planejarFaxinaDuravel({ tituloDaOportunidade }) {
  return [
    {
      descricao: "platform_notifications.body (título do exame)",
      acao: "apagar",
      sql: "DELETE FROM `platform_notifications` WHERE `body` LIKE ?",
      params: [`"${tituloDaOportunidade}%`],
    },
    {
      descricao: "security_events brute_force sem usuária (identifier do exame)",
      acao: "apagar",
      sql: "DELETE FROM `security_events` WHERE `userId` IS NULL AND `eventType` = 'brute_force_attempt' AND JSON_UNQUOTE(JSON_EXTRACT(`details`, '$.identifier')) LIKE ?",
      params: ["%@exame.invalid"],
    },
  ];
}
