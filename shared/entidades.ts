/**
 * A base das associações (N1, desenho em docs/arquitetura/entidades.md): a
 * planilha que a entidade (federação, associação, confederação, sindicato)
 * manda, lida igual na tela e no servidor. A tela lê o arquivo, mostra o
 * relatório e manda as linhas em blocos; o servidor NÃO confia na tela e
 * valida cada linha de novo com as mesmas funções daqui.
 *
 * Regras que valem para toda linha:
 * - o documento é genérico (país + tipo): o Brasil usa o CNPJ, inclusive o
 *   alfanumérico que a Receita passou a emitir em 2026; Moçambique (a CTA), o
 *   NUIT. CPF nunca entra (pendência h do Dr. Ronei): a coluna recusa o
 *   arquivo, e o número com cara de CPF recusa a linha;
 * - a CNAE é guardada (o código, para refazer as ofertas) e, no servidor, vira
 *   "o que tem" pela tabela do IBGE (N4, server/cnae.ts). Ela NUNCA vira
 *   necessidade. Atividade é oferta; necessidade é só a declarada;
 * - o "o que tem" e o "o que precisa" são texto livre da entidade: contato
 *   escrito no meio (e-mail, telefone) é mascarado, e o item que repete o
 *   nome da empresa sai, para o cruzamento não expor quem é a empresa;
 * - MEI (pedido da Cris de 26/11): a razão social do MEI costuma ser o nome
 *   da pessoa seguido do CPF. É MEI quem a coluna `mei` diz que é ou quem tem
 *   a razão social terminada em 11 dígitos. O CPF colado na razão social NÃO
 *   recusa a linha (ele não é o documento), mas a razão social do MEI só é
 *   guardada cifrada e nunca aparece: o nome é o fantasia ou "MEI · <atividade>".
 */
import { encontrarContatosEmTexto, mascararContatosEmTexto } from "./contato-em-texto";

/** Linhas de uma planilha (a meta da reunião de 11/11 é de ~30 mil cadastros por convênio). */
export const LINHAS_POR_ARQUIVO_MAX = 50_000;
/**
 * Associados por entidade. Até a N4b era 1000 (a leitura global tinha janela de
 * 1000 contatos de entidade); com o índice de cruzamento (`chaves_de_cruzamento`),
 * a leitura paginada e a fila (N4b, docs/arquitetura/entidades.md, seção 8), sobe
 * para 50 mil (a cliente disse "pelo menos 30 mil associados"; Roberto, 25/11),
 * medida em carga local com 50 e 100 mil associados. O ensaio lê o arquivo
 * inteiro; o aplicar recusa com BASE_ACIMA_DO_TETO.
 */
export const ASSOCIADOS_MAX_POR_ENTIDADE = 50_000;
/** Linhas por bloco: cada bloco é uma chamada e uma transação no servidor. */
export const LINHAS_POR_BLOCO = 500;
/** Itens por lado ("o que tem" e "o que precisa") de cada empresa. */
export const ITENS_POR_LADO_MAX = 20;
/** O tamanho de um item; a coluna tag_label é varchar(200). */
export const ITEM_MAX = 200;
/** Os problemas que o relatório guarda com o número da linha; o resto só conta. */
export const PROBLEMAS_LISTADOS_MAX = 500;
/** Membros por página no painel da entidade. */
export const MEMBROS_POR_PAGINA = 50;

export const TIPOS_DE_ENTIDADE = ["federacao", "associacao", "confederacao", "sindicato", "outra"] as const;
export type TipoDeEntidade = (typeof TIPOS_DE_ENTIDADE)[number];

export const ESTADOS_DO_CONVENIO = ["em_negociacao", "ativo", "encerrado"] as const;
export type EstadoDoConvenio = (typeof ESTADOS_DO_CONVENIO)[number];

export const ESTADOS_DO_MEMBRO = ["importado", "ativado", "removido"] as const;
export type EstadoDoMembro = (typeof ESTADOS_DO_MEMBRO)[number];

/** Os campos canônicos que a tela manda ao servidor; nenhum outro passa. */
export const CAMPOS_DA_PLANILHA = [
  "documento", "nome", "razao_social", "nome_fantasia", "mei", "cnae_principal", "cnaes_secundarios", "uf", "telefone", "email",
  "referencia_da_entidade", "o_que_tem", "o_que_precisa", "data_da_declaracao",
] as const;
export type CampoDaPlanilha = (typeof CAMPOS_DA_PLANILHA)[number];
export type LinhaBruta = Partial<Record<CampoDaPlanilha, string>>;

/**
 * Os nomes de coluna que cada campo aceita, já normalizados (`normalizarCabecalho`).
 * A entidade não precisa renomear a planilha que já tem.
 */
const SINONIMOS: Record<CampoDaPlanilha, string[]> = {
  documento: ["cnpj", "documento", "cnpj_da_empresa", "nuit", "numero_do_documento"],
  // `nome` é o da planilha antiga, de um nome só: vale como antes (o nome que aparece).
  nome: ["nome", "nome_da_empresa", "empresa"],
  razao_social: ["razao_social", "nome_empresarial", "razao"],
  nome_fantasia: ["nome_fantasia", "fantasia", "nome_comercial", "marca"],
  mei: ["mei", "e_mei", "eh_mei", "microempreendedor_individual", "optante_mei", "optante_pelo_mei"],
  cnae_principal: ["cnae", "cnae_principal", "atividade_principal", "cnae_fiscal"],
  cnaes_secundarios: ["cnaes_secundarios", "cnae_secundario", "cnae_secundaria", "cnaes_secundarias", "atividades_secundarias"],
  uf: ["uf", "estado", "provincia"],
  telefone: ["telefone", "fone", "celular", "whatsapp", "telefone_da_empresa"],
  email: ["email", "e_mail", "email_da_empresa"],
  referencia_da_entidade: ["referencia", "referencia_da_entidade", "codigo_na_entidade", "matricula", "codigo_do_associado"],
  o_que_tem: ["o_que_tem", "o_que_oferece", "oferta", "ofertas", "produtos_e_servicos", "tenho"],
  o_que_precisa: ["o_que_precisa", "necessidade", "necessidades", "demanda", "demandas", "preciso"],
  data_da_declaracao: ["data_da_declaracao", "data_da_necessidade", "declarado_em"],
};

/** Colunas que recusam o ARQUIVO inteiro: dado que a WRW não recebe (senha, CPF, nascimento). */
const COLUNAS_PROIBIDAS = ["senha", "password", "cpf", "data_de_nascimento", "nascimento", "rg", "cpf_do_socio"];

export function normalizarCabecalho(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export type MapaDoCabecalho =
  | { ok: true; colunas: Partial<Record<CampoDaPlanilha, number>>; ignoradas: string[] }
  | { ok: false; codigo: "COLUNA_PROIBIDA"; coluna: string }
  | { ok: false; codigo: "FALTA_COLUNA"; coluna: CampoDaPlanilha };

/** Liga cada coluna do arquivo a um campo. A primeira coluna que casar vence. */
export function mapearCabecalho(cabecalho: string[]): MapaDoCabecalho {
  const colunas: Partial<Record<CampoDaPlanilha, number>> = {};
  const ignoradas: string[] = [];
  for (let i = 0; i < cabecalho.length; i += 1) {
    const original = String(cabecalho[i] ?? "").trim();
    const nome = normalizarCabecalho(original);
    if (!nome) continue;
    if (COLUNAS_PROIBIDAS.includes(nome)) return { ok: false, codigo: "COLUNA_PROIBIDA", coluna: original };
    const campo = (Object.keys(SINONIMOS) as CampoDaPlanilha[]).find(c => SINONIMOS[c].includes(nome));
    if (!campo) { ignoradas.push(original); continue; }
    if (colunas[campo] === undefined) colunas[campo] = i;
  }
  if (colunas.documento === undefined) return { ok: false, codigo: "FALTA_COLUNA", coluna: "documento" };
  // O nome pode vir como nome, razão social ou nome fantasia: uma das três basta.
  if (colunas.nome === undefined && colunas.razao_social === undefined && colunas.nome_fantasia === undefined) {
    return { ok: false, codigo: "FALTA_COLUNA", coluna: "nome" };
  }
  return { ok: true, colunas, ignoradas };
}

/** Uma linha do arquivo vira o objeto que vai ao servidor, só com os campos conhecidos. */
export function linhaDaPlanilha(celulas: string[], colunas: Partial<Record<CampoDaPlanilha, number>>): LinhaBruta {
  const linha: LinhaBruta = {};
  for (const campo of CAMPOS_DA_PLANILHA) {
    const indice = colunas[campo];
    if (indice === undefined) continue;
    const valor = String(celulas[indice] ?? "").trim();
    if (valor) linha[campo] = valor;
  }
  return linha;
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

/**
 * Lê CSV com `;`, `,` ou tabulação (o separador é o que mais aparece na
 * primeira linha fora de aspas), aspas duplas com "" dentro, CRLF e BOM.
 * Devolve as linhas como listas de células; linha toda vazia sai.
 */
export function lerCsv(texto: string): string[][] {
  const fonte = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const separador = detectarSeparador(fonte);
  const linhas: string[][] = [];
  let celula = "";
  let linha: string[] = [];
  let entreAspas = false;
  for (let i = 0; i < fonte.length; i += 1) {
    const c = fonte[i];
    if (entreAspas) {
      if (c === '"') {
        if (fonte[i + 1] === '"') { celula += '"'; i += 1; } else entreAspas = false;
      } else celula += c;
      continue;
    }
    if (c === '"') entreAspas = true;
    else if (c === separador) { linha.push(celula); celula = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && fonte[i + 1] === "\n") i += 1;
      linha.push(celula); celula = "";
      if (linha.some(v => v.trim())) linhas.push(linha);
      linha = [];
    } else celula += c;
  }
  linha.push(celula);
  if (linha.some(v => v.trim())) linhas.push(linha);
  return linhas;
}

function detectarSeparador(texto: string): string {
  const contagem: Record<string, number> = { ";": 0, ",": 0, "\t": 0 };
  let entreAspas = false;
  for (const c of texto) {
    if (c === '"') entreAspas = !entreAspas;
    else if (!entreAspas && (c === "\n" || c === "\r")) break;
    else if (!entreAspas && c in contagem) contagem[c] += 1;
  }
  const [maisVisto, vezes] = Object.entries(contagem).sort((x, y) => y[1] - x[1])[0];
  return vezes > 0 ? maisVisto : ";";
}

// ─── Documento ───────────────────────────────────────────────────────────────

export type TipoDeDocumento = "cnpj" | "nuit";
/** O documento de cada país. País novo (a ACDF, outro convênio) entra aqui, com teste. */
export const DOCUMENTO_DO_PAIS: Record<string, TipoDeDocumento> = { BR: "cnpj", MZ: "nuit" };
export const PAISES_DE_ENTIDADE = Object.keys(DOCUMENTO_DO_PAIS);

/** Tira pontuação e espaço; letras em maiúscula (o CNPJ alfanumérico). */
export function normalizarDocumento(valor: string): string {
  return valor.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function digitoVerificador(base: string, pesos: number[]): number {
  let soma = 0;
  for (let i = 0; i < pesos.length; i += 1) soma += (base.charCodeAt(i) - 48) * pesos[i];
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/**
 * CNPJ numérico ou alfanumérico (IN RFB 2.229/2024: as 12 primeiras posições
 * aceitam letras, cada caractere vale o código ASCII menos 48, e os dois
 * verificadores continuam numéricos, no mesmo módulo 11). Recebe já normalizado.
 */
export function cnpjValido(cnpj: string): boolean {
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  const dv1 = digitoVerificador(cnpj.slice(0, 12), PESOS_DV1);
  if (dv1 !== Number(cnpj[12])) return false;
  return digitoVerificador(cnpj.slice(0, 13), PESOS_DV2) === Number(cnpj[13]);
}

/**
 * NUIT de Moçambique: 9 dígitos. O dígito de controle NÃO é conferido (o
 * algoritmo não foi achado em fonte oficial; decisão vetável, ver o desenho).
 */
export function nuitValido(nuit: string): boolean {
  return /^\d{9}$/.test(nuit);
}

export function formatarDocumento(tipo: TipoDeDocumento, valor: string): string {
  if (tipo === "cnpj" && valor.length === 14) {
    return `${valor.slice(0, 2)}.${valor.slice(2, 5)}.${valor.slice(5, 8)}/${valor.slice(8, 12)}-${valor.slice(12)}`;
  }
  return valor;
}

// ─── CNAE, UF, data, contato ─────────────────────────────────────────────────

/**
 * Subclasse da CNAE 2.3 (7 dígitos: "4711-3/02" ou "4711302"). Só a forma: se o
 * código existe, quem diz é a tabela do IBGE, que fica no servidor (server/cnae.ts),
 * para não pesar na tela.
 */
export function normalizarCnae(valor: string): string | null {
  const digitos = valor.replace(/[^0-9]/g, "");
  return /^\d{7}$/.test(digitos) ? digitos : null;
}

export const UFS_DO_BRASIL = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO",
];

/** A data da declaração: dd/mm/aaaa, aaaa-mm-dd ou o número de série do Excel. Meia-noite UTC. */
export function lerData(valor: string, agora = Date.now()): number | null {
  const texto = valor.trim();
  let ano: number, mes: number, dia: number;
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(texto);
  if (m) { dia = Number(m[1]); mes = Number(m[2]); ano = Number(m[3]); }
  else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(texto))) { ano = Number(m[1]); mes = Number(m[2]); dia = Number(m[3]); }
  else if (/^\d{5}(\.\d+)?$/.test(texto)) {
    // Série do Excel: dias desde 30/12/1899.
    const ms = Date.UTC(1899, 11, 30) + Math.floor(Number(texto)) * 86_400_000;
    return ms > agora ? null : ms;
  } else return null;
  const ms = Date.UTC(ano, mes - 1, dia);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  if (ano < 1990 || ms > agora) return null;
  return ms;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export function normalizarTelefone(valor: string): string | null {
  const limpo = valor.replace(/[^\d+]/g, "");
  const digitos = limpo.replace(/\D/g, "");
  if (digitos.length < 8 || digitos.length > 15) return null;
  return limpo.startsWith("+") ? `+${digitos}` : digitos;
}

/** Comparação sem acento nem caixa, só letras e dígitos. */
export function chaveDeTexto(valor: string): string {
  return valor.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// ─── MEI ─────────────────────────────────────────────────────────────────────

/** 11 dígitos no fim do texto (o CPF colado na razão social do MEI), com ou sem pontuação. */
const CPF_NO_FIM = /(^|\D)(\d{3}\.?\d{3}\.?\d{3}-?\d{2})\s*$/;

/** O texto termina num número com cara de CPF (11 dígitos, sem outro dígito colado antes). */
export function terminaComCpf(texto: string): boolean {
  return CPF_NO_FIM.test(texto);
}

/** O CPF do fim do texto, só os dígitos, ou null. */
function cpfNoFim(texto: string): string | null {
  return CPF_NO_FIM.exec(texto)?.[2]?.replace(/\D/g, "") ?? null;
}

/** O texto sem o CPF do fim (para o filtro do item que repete o nome). */
function semCpfNoFim(texto: string): string {
  return texto.replace(CPF_NO_FIM, "$1").replace(/[\s,.;:–—-]+$/, "").trim();
}

const SIM = ["sim", "s", "x", "true", "1", "yes", "y"];
const NAO = ["nao", "n", "false", "0", "no"];

/** A coluna `mei`: sim, não, ou null quando o valor não é nenhum dos dois. */
export function lerSimOuNao(valor: string): boolean | null {
  const chave = valor.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  if (SIM.includes(chave)) return true;
  if (NAO.includes(chave)) return false;
  return null;
}

/** O nome que aparece de um MEI sem nome fantasia: "MEI · <atividade da CNAE principal>", ou "MEI". */
export function nomeDoMeiSemFantasia(descricaoDaCnae: string | null): string {
  const descricao = (descricaoDaCnae ?? "").replace(/\s+/g, " ").trim();
  return (descricao ? `MEI · ${descricao}` : "MEI").slice(0, 200);
}

// ─── Validação da linha ──────────────────────────────────────────────────────

/** O que recusa a linha (nada dela é gravado). */
export const RECUSAS_DA_LINHA = [
  "DOCUMENTO_AUSENTE", "DOCUMENTO_INVALIDO", "DOCUMENTO_E_CPF", "NOME_AUSENTE", "REPETIDO_NO_ARQUIVO", "MEMBRO_REMOVIDO",
] as const;
/** O que só avisa (a linha entra, sem o pedaço com problema). */
export const AVISOS_DA_LINHA = [
  "CNAE_INVALIDO", "CNAE_INEXISTENTE", "CNAE_FORA_DO_BRASIL", "UF_INVALIDA", "TELEFONE_INVALIDO", "EMAIL_INVALIDO", "CONTATO_NO_TEXTO",
  "ITEM_COM_NOME", "ITENS_DEMAIS", "DATA_INVALIDA", "NECESSIDADE_SEM_DATA", "SEM_OFERTA_NEM_NECESSIDADE",
  "MEMBRO_ATIVADO_NAO_ALTERADO", "MEI_SEM_NOME_FANTASIA", "MEI_INVALIDO",
] as const;
export type RecusaDaLinha = (typeof RECUSAS_DA_LINHA)[number];
export type AvisoDaLinha = (typeof AVISOS_DA_LINHA)[number];
export type ProblemaDaLinha = { linha: number; codigo: RecusaDaLinha | AvisoDaLinha; primeira?: number };

/**
 * Os problemas do relatório em ordem de linha (o servidor acha os repetidos e
 * os removidos depois da validação, e eles chegavam depois das linhas seguintes).
 * A ordem entre as mensagens da mesma linha fica a de chegada.
 */
export function ordenarProblemas(problemas: ProblemaDaLinha[]): ProblemaDaLinha[] {
  return problemas.map((p, i) => ({ p, i })).sort((a, b) => a.p.linha - b.p.linha || a.i - b.i).map(x => x.p);
}

/** Quantas LINHAS têm recusa ou aviso: uma linha pode ter várias mensagens. */
export function linhasComProblema(problemas: ProblemaDaLinha[]): number {
  return new Set(problemas.map(p => p.linha)).size;
}

/**
 * A base passaria do teto (ASSOCIADOS_MAX_POR_ENTIDADE) com os novos desta planilha?
 * `base` é o que a entidade já tem fora os removidos; `novos`, os documentos que
 * ainda não estão nela. O ensaio avisa com isto; o aplicar recusa no servidor.
 */
export function passaDoTeto(base: number, novos: number): boolean {
  return base + novos > ASSOCIADOS_MAX_POR_ENTIDADE;
}

export type LinhaValida = {
  linha: number;
  documento: { pais: string; tipo: TipoDeDocumento; valor: string };
  /** O nome que aparece (vai a private_contacts.full_name). Do MEI, nunca a razão social. */
  nome: string;
  mei: boolean;
  /** A razão social do MEI, só para ser guardada cifrada; null fora do MEI. Nunca aparece. */
  razaoSocial: string | null;
  cnaePrincipal: string | null;
  cnaesSecundarios: string[];
  uf: string | null;
  telefone: string | null;
  email: string | null;
  referencia: string | null;
  tenho: string[];
  preciso: string[];
  /** Quando a empresa declarou a necessidade à entidade (ou, sem a coluna, o dia da carga). */
  declaradoEm: number | null;
};

export type ResultadoDaLinha =
  | { ok: true; valida: LinhaValida; avisos: AvisoDaLinha[] }
  | { ok: false; recusa: RecusaDaLinha };

function itensDoTexto(texto: string | undefined, nomesDaEmpresa: string[], avisos: Set<AvisoDaLinha>, cpf: string | null = null): string[] {
  if (!texto) return [];
  const nomes = nomesDaEmpresa.map(chaveDeTexto).filter(n => n.length >= 4);
  const vistos = new Set<string>();
  const itens: string[] = [];
  for (const bruto of texto.split(/[;\n|]+/)) {
    let item = bruto.replace(/\s+/g, " ").trim();
    if (!item) continue;
    // O CPF da razão social do MEI escrito num item: o item sai, como o que repete o nome
    // (antes da máscara de contato, que esconderia os 11 dígitos como se fossem telefone).
    if (cpf && item.replace(/\D/g, "").includes(cpf)) { avisos.add("ITEM_COM_NOME"); continue; }
    if (encontrarContatosEmTexto(item).length) {
      avisos.add("CONTATO_NO_TEXTO");
      item = mascararContatosEmTexto(item);
    }
    if (nomes.some(nome => chaveDeTexto(item).includes(nome))) { avisos.add("ITEM_COM_NOME"); continue; }
    item = item.slice(0, ITEM_MAX);
    const chave = chaveDeTexto(item);
    if (!chave || vistos.has(chave)) continue;
    vistos.add(chave);
    if (itens.length >= ITENS_POR_LADO_MAX) { avisos.add("ITENS_DEMAIS"); break; }
    itens.push(item);
  }
  return itens;
}

/**
 * Valida e normaliza uma linha para a entidade do país `pais`. `agora` é o dia
 * da carga: a necessidade sem data leva esse dia e um aviso.
 */
export function validarLinha(
  bruta: LinhaBruta, numero: number, pais: string, agora = Date.now(),
  opcoes: { cnaeExiste?: (codigo: string) => boolean; descricaoDoCnae?: (codigo: string) => string | null } = {},
): ResultadoDaLinha {
  const tipo = DOCUMENTO_DO_PAIS[pais];
  const documento = normalizarDocumento(bruta.documento ?? "");
  if (!documento) return { ok: false, recusa: "DOCUMENTO_AUSENTE" };
  if (tipo === "cnpj" && /^\d{11}$/.test(documento)) return { ok: false, recusa: "DOCUMENTO_E_CPF" };
  const valido = tipo === "cnpj" ? cnpjValido(documento) : tipo === "nuit" ? nuitValido(documento) : false;
  if (!valido) return { ok: false, recusa: "DOCUMENTO_INVALIDO" };
  const limpar = (valor: string | undefined) => (valor ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const nomeEscrito = limpar(bruta.nome);
  // A planilha antiga só tem `nome`: ele vale como antes (o nome que aparece), salvo
  // quando termina num CPF, que é a cara da razão social do MEI.
  const razao = limpar(bruta.razao_social) || (terminaComCpf(nomeEscrito) ? nomeEscrito : "");
  const fantasiaEscrita = limpar(bruta.nome_fantasia) || (nomeEscrito !== razao ? nomeEscrito : "");
  if (!razao && !fantasiaEscrita) return { ok: false, recusa: "NOME_AUSENTE" };

  const avisos = new Set<AvisoDaLinha>();
  let meiDeclarado: boolean | null = null;
  if (bruta.mei) {
    meiDeclarado = lerSimOuNao(bruta.mei);
    if (meiDeclarado === null) avisos.add("MEI_INVALIDO");
  }
  const mei = meiDeclarado === true || terminaComCpf(razao) || terminaComCpf(fantasiaEscrita);
  // Nome com CPF no fim nunca aparece, nem como nome fantasia.
  const fantasia = terminaComCpf(fantasiaEscrita) ? "" : fantasiaEscrita;
  const cpfDaRazao = cpfNoFim(razao) ?? cpfNoFim(fantasiaEscrita);
  let cnaePrincipal: string | null = null;
  const cnaesSecundarios: string[] = [];
  if (bruta.cnae_principal || bruta.cnaes_secundarios) {
    if (pais !== "BR") avisos.add("CNAE_FORA_DO_BRASIL");
    else {
      if (bruta.cnae_principal) {
        cnaePrincipal = normalizarCnae(bruta.cnae_principal);
        if (!cnaePrincipal) avisos.add("CNAE_INVALIDO");
        else if (opcoes.cnaeExiste && !opcoes.cnaeExiste(cnaePrincipal)) { avisos.add("CNAE_INEXISTENTE"); cnaePrincipal = null; }
      }
      for (const pedaco of (bruta.cnaes_secundarios ?? "").split(/[;,|\s]+/).filter(Boolean)) {
        const cnae = normalizarCnae(pedaco);
        if (!cnae) { avisos.add("CNAE_INVALIDO"); continue; }
        if (opcoes.cnaeExiste && !opcoes.cnaeExiste(cnae)) { avisos.add("CNAE_INEXISTENTE"); continue; }
        if (cnae !== cnaePrincipal && !cnaesSecundarios.includes(cnae) && cnaesSecundarios.length < 99) cnaesSecundarios.push(cnae);
      }
    }
  }

  let uf: string | null = null;
  if (bruta.uf) {
    const valor = bruta.uf.trim().toUpperCase();
    if (pais === "BR") {
      if (UFS_DO_BRASIL.includes(valor)) uf = valor; else avisos.add("UF_INVALIDA");
    } else uf = bruta.uf.trim().slice(0, 100);
  }

  let telefone: string | null = null;
  if (bruta.telefone) {
    telefone = normalizarTelefone(bruta.telefone);
    if (!telefone) avisos.add("TELEFONE_INVALIDO");
  }
  let email: string | null = null;
  if (bruta.email) {
    const valor = bruta.email.trim().toLowerCase();
    if (EMAIL.test(valor) && valor.length <= 254) email = valor; else avisos.add("EMAIL_INVALIDO");
  }

  let nome: string;
  if (mei) {
    if (fantasia) nome = fantasia;
    else {
      avisos.add("MEI_SEM_NOME_FANTASIA");
      nome = nomeDoMeiSemFantasia(cnaePrincipal && opcoes.descricaoDoCnae ? opcoes.descricaoDoCnae(cnaePrincipal) : null);
    }
  } else nome = fantasia || razao;
  // O item que repete o nome sai, inclusive o da razão social do MEI (sem o CPF) e o próprio CPF.
  const nomesDaEmpresa = [fantasia, semCpfNoFim(razao), semCpfNoFim(fantasiaEscrita)].filter(Boolean);
  const tenho = itensDoTexto(bruta.o_que_tem, nomesDaEmpresa, avisos, cpfDaRazao);
  const preciso = itensDoTexto(bruta.o_que_precisa, nomesDaEmpresa, avisos, cpfDaRazao);
  let declaradoEm: number | null = null;
  if (preciso.length) {
    if (bruta.data_da_declaracao) {
      declaradoEm = lerData(bruta.data_da_declaracao, agora);
      if (declaradoEm === null) avisos.add("DATA_INVALIDA");
    } else avisos.add("NECESSIDADE_SEM_DATA");
    if (declaradoEm === null) {
      const hoje = new Date(agora);
      declaradoEm = Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate());
    }
  }
  // "Não conecta": sem oferta nem necessidade (nem CNAE, que vira oferta no servidor) a empresa entra, mas não cruza.
  if (!tenho.length && !preciso.length && !cnaePrincipal && !cnaesSecundarios.length) avisos.add("SEM_OFERTA_NEM_NECESSIDADE");

  const referencia = (bruta.referencia_da_entidade ?? "").trim().slice(0, 100) || null;
  return {
    ok: true,
    avisos: Array.from(avisos),
    valida: {
      linha: numero, documento: { pais, tipo, valor: documento }, nome, mei, razaoSocial: mei ? (razao || fantasiaEscrita) : null,
      cnaePrincipal, cnaesSecundarios, uf,
      telefone, email, referencia, tenho, preciso, declaradoEm,
    },
  };
}

// ─── Códigos de erro (a tela traduz) ─────────────────────────────────────────

export const ERROS_DA_ENTIDADE = {
  naoEhEntidade: "ENTIDADE_NAO_ENCONTRADA",
  convenioInativo: "CONVENIO_INATIVO",
  chavesAusentes: "ENTIDADES_CHAVES_AUSENTES",
  importacaoNaoEncontrada: "IMPORTACAO_NAO_ENCONTRADA",
  importacaoEncerrada: "IMPORTACAO_ENCERRADA",
  blocoForaDeOrdem: "BLOCO_FORA_DE_ORDEM",
  membroNaoEncontrado: "MEMBRO_NAO_ENCONTRADO",
  conviteNaoEncontrado: "CONVITE_NAO_ENCONTRADO",
  soPrivado: "ENTIDADE_SO_PRIVADO",
  contaNaoEncontrada: "CONTA_NAO_ENCONTRADA",
  contaDaEquipe: "CONTA_DA_EQUIPE",
  contaJaEhEntidade: "CONTA_JA_EH_ENTIDADE",
  paisSemDocumento: "PAIS_SEM_DOCUMENTO",
  // O pedido de contato pela entidade (N2, shared/pedidos-pela-entidade.ts).
  pedidoNaoEncontrado: "PEDIDO_NAO_ENCONTRADO",
  pedidoJaDecidido: "PEDIDO_JA_DECIDIDO",
  pedidoJaExiste: "PEDIDO_JA_EXISTE",
  pedidoIndisponivel: "PEDIDO_INDISPONIVEL",
  pedidosDemais: "PEDIDOS_DEMAIS",
  canalIndisponivel: "CANAL_INDISPONIVEL",
  // A ativação do cadastro importado (N3).
  ativacaoNaoEncontrada: "ATIVACAO_NAO_ENCONTRADA",
  ativacaoEmailJaCadastrado: "ATIVACAO_EMAIL_JA_CADASTRADO",
  // O associado ativado decide por si: a entidade não devolve a cópia dele à rede global.
  associadoAtivado: "ASSOCIADO_ATIVADO",
  // A base de uma entidade tem teto (ASSOCIADOS_MAX_POR_ENTIDADE, 50 mil desde a N4b).
  baseAcimaDoTeto: "BASE_ACIMA_DO_TETO",
  // O aviso aos associados 15 dias antes da carga (conferirAvisoDaCarga).
  avisoAusente: "AVISO_AUSENTE",
  avisoNoFuturo: "AVISO_NO_FUTURO",
  avisoRecente: "AVISO_RECENTE",
  provaDoAvisoAusente: "PROVA_DO_AVISO_AUSENTE",
  // O "sim" da empresa no aceite do pedido: quem autorizou e por qual meio.
  autorizacaoAusente: "AUTORIZACAO_AUSENTE",
} as const;
export type CodigoDeErroDaEntidade = (typeof ERROS_DA_ENTIDADE)[keyof typeof ERROS_DA_ENTIDADE];
const CODIGOS = new Set<string>(Object.values(ERROS_DA_ENTIDADE));
export function ehErroDaEntidade(mensagem: unknown): mensagem is CodigoDeErroDaEntidade {
  return typeof mensagem === "string" && CODIGOS.has(mensagem);
}

/** O convênio vale hoje: ativo e, se tiver fim, o fim não passou (o dia do fim ainda vale). */
export function convenioVigente(convenio: { estado: string; fim: number | null }, agora = Date.now()): boolean {
  if (convenio.estado !== "ativo") return false;
  return convenio.fim === null || convenio.fim + 86_400_000 > agora;
}

// ─── O aviso aos associados antes da carga ────────────────────────────────────

/**
 * A entidade avisa os associados de que os dados vão entrar na plataforma e só
 * carrega a base 15 dias ou mais depois do aviso, guardando ela mesma a prova
 * do envio (pedido da Cris de 26/11, decisão do Roberto de 28/11). O ensaio é
 * livre; o aplicar é recusado no servidor sem a data, sem a declaração da
 * prova, com a data no futuro ou antes dos 15 dias.
 */
export const DIAS_ENTRE_O_AVISO_E_A_CARGA = 15;
const DIA_MS = 86_400_000;

/**
 * O dia de hoje no horário de Brasília, como meia-noite UTC daquele dia (a mesma
 * forma de `lerDiaDoAviso`). O fuso fixo é o mais a oeste dos convênios de hoje
 * (Brasil e Moçambique): a carga nunca é liberada antes do dia 15 em Brasília.
 */
export function diaDeHoje(agora = Date.now()): number {
  const [ano, mes, dia] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(agora)).split("-").map(Number);
  return Date.UTC(ano, mes - 1, dia);
}

/** A data do aviso como a tela manda (aaaa-mm-dd), em meia-noite UTC; null se não for uma data real. */
export function lerDiaDoAviso(texto: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((texto ?? "").trim());
  if (!m) return null;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(ano, mes - 1, dia);
  const d = new Date(ms);
  if (ano < 2000 || d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return ms;
}

/** O primeiro dia em que a carga pode ser gravada (o próprio dia 15 já vale). */
export function cargaLiberadaEm(diaDoAviso: number): number {
  return diaDoAviso + DIAS_ENTRE_O_AVISO_E_A_CARGA * DIA_MS;
}

export type AvisoDaCarga =
  | { ok: true; diaDoAviso: number; liberadaEm: number }
  | { ok: false; codigo: "AVISO_AUSENTE" | "AVISO_NO_FUTURO" | "PROVA_DO_AVISO_AUSENTE" | "AVISO_RECENTE"; liberadaEm: number | null };

/** O aplicar pode gravar? A tela usa para liberar o botão; o servidor, para recusar. */
export function conferirAvisoDaCarga(
  entrada: { avisoAosAssociadosEm?: string | null; provaDoAvisoGuardada?: boolean | null }, agora = Date.now(),
): AvisoDaCarga {
  const dia = lerDiaDoAviso(entrada.avisoAosAssociadosEm);
  if (dia === null) return { ok: false, codigo: "AVISO_AUSENTE", liberadaEm: null };
  const hoje = diaDeHoje(agora);
  if (dia > hoje) return { ok: false, codigo: "AVISO_NO_FUTURO", liberadaEm: null };
  const liberadaEm = cargaLiberadaEm(dia);
  if (!entrada.provaDoAvisoGuardada) return { ok: false, codigo: "PROVA_DO_AVISO_AUSENTE", liberadaEm };
  if (hoje < liberadaEm) return { ok: false, codigo: "AVISO_RECENTE", liberadaEm };
  return { ok: true, diaDoAviso: dia, liberadaEm };
}

/** A data do aviso que o servidor guardou (meia-noite UTC), de volta à forma aaaa-mm-dd. */
export function diaDoAvisoComoTexto(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// ─── O convite da entidade ao app (N1) ────────────────────────────────────────

/**
 * O caminho do convite que a entidade divulga: `/convite-da-entidade/<token>`.
 * Não é `/convite`: esse é o convite para uma reunião (R1b, ROTA_DO_CONVITE de
 * shared/rotas.ts), já em produção.
 */
export const ROTA_DO_CONVITE_DA_ENTIDADE = "/convite-da-entidade";

// ─── A ativação do cadastro importado (N3) ───────────────────────────────────

/** O caminho do link de ativação que a entidade distribui: `/ativar/<token>`. */
export const ROTA_DA_ATIVACAO = "/ativar";

/** Quanto tempo o link de ativação vale depois de gerado (decisão vetável: 30 dias). */
export const VALIDADE_DA_ATIVACAO_MS = 30 * 86_400_000;

/** Quantos links uma chamada gera (o painel gera em lotes e monta a planilha no aparelho). */
export const LINKS_DE_ATIVACAO_POR_CHAMADA = 500;

/** O formato do token (24 bytes em base64url, como o convite); o resto nem chega ao banco. */
export const FORMATO_DO_TOKEN_DE_ATIVACAO = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * O que a pessoa CONFIRMOU do que a entidade mandou: só os itens que estavam
 * na importação (o texto idêntico), sem repetir e na ordem da importação. O que
 * ela quiser acrescentar entra depois, no cadastro, como qualquer item dela.
 */
export function itensConfirmados(importados: string[], escolhidos: string[]): string[] {
  const escolhido = new Set(escolhidos.map(e => e.trim()));
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const item of importados) {
    const chave = item.trim();
    if (!chave || !escolhido.has(chave) || vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(chave);
  }
  return saida;
}

/** A planilha dos links que a entidade baixa: código, nome, referência, link e validade. CSV com ";" e aspas. */
export function planilhaDeLinks(
  linhas: Array<{ codigo: string | null; nome: string; referencia: string | null; link: string; validoAte: string }>,
  cabecalho: [string, string, string, string, string],
): string {
  const celula = (valor: string | null) => {
    const texto = (valor ?? "").replace(/\r?\n/g, " ");
    // Fórmula no começo vira texto: a planilha abre no Excel da entidade.
    const seguro = /^[=+\-@]/.test(texto) ? `'${texto}` : texto;
    return `"${seguro.replace(/"/g, '""')}"`;
  };
  return [cabecalho, ...linhas.map(l => [l.codigo, l.nome, l.referencia, l.link, l.validoAte])]
    .map(colunas => colunas.map(celula).join(";")).join("\r\n") + "\r\n";
}

