/** Tela de login, resultado do login e escolha de vínculo. */
import { formFromElement, formFromOnclick, loadHtml, type JsfForm } from "./jsf.js";
import { ACAO_DE_ESCRITA } from "./menu.js";
import { normalize, oneLine } from "./text.js";
import { ParseError } from "../errors.js";

export type PageKind =
  | "portal-discente"
  | "login-invalido"
  | "login-bloqueado"
  | "tela-login"
  | "escolha-vinculo"
  | "aviso-logon"
  | "sessao-expirada"
  | "desconhecida";

/** Formulário de login (logar.do), com os campos ocultos já preenchidos. */
export function parseLoginForm(html: string, pageUrl: string): JsfForm {
  const $ = loadHtml(html);
  const form = $("form[name='loginForm']").first();
  if (!form.length) throw new ParseError("Formulário de login não encontrado.");
  return formFromElement($, form, pageUrl);
}

/** Classifica a página recebida depois do login ou de uma navegação. */
export function classifyPage(html: string, url: string): PageKind {
  const $ = loadHtml(html);
  const text = normalize($("body").text());
  const path = new URL(url).pathname;

  if (path.includes("expirada") || text.includes("sua sessao expirou")) return "sessao-expirada";
  if (
    /(usuario|acesso|conta|login|senha)[^.\n]{0,40}bloquead[oa]|temporariamente bloquead|excedeu o numero|muitas tentativas|tentativas de acesso|aguarde alguns minutos/.test(
      text,
    ) &&
    !$("#portal-discente, #turmas-portal").length
  ) {
    return "login-bloqueado";
  }
  if ($("form[name='loginForm']").length) {
    if (/usuario e\/ou senha invalidos|senha invalida|usuario invalido/.test(text)) return "login-invalido";
    return "tela-login";
  }
  if (path.toLowerCase().includes("telaavisologon")) return "aviso-logon";
  if (path.includes("vinculos") || /escolha (o|um) vinculo|selecione (o|um) vinculo/.test(text)) {
    return "escolha-vinculo";
  }
  // Exige marca do próprio portal no HTML: uma página de erro servida no mesmo caminho não conta.
  if (
    $("#turmas-portal, #avaliacao-portal, #agenda-docente").length > 0 ||
    text.includes("portal do discente")
  ) {
    return "portal-discente";
  }
  // Aviso fora da URL de costume: só pelos botões (Continuar + Não visualizar), nunca pelo texto,
  // que no portal pode vir de notícia de turma.
  if (!$(PORTAL_MARKS).length && continueButtons($).length > 0 && NAO_VISUALIZAR.test(buttonLabels($))) {
    return "aviso-logon";
  }
  return "desconhecida";
}

const PORTAL_MARKS = "#portal-discente, #turmas-portal, #avaliacao-portal, #agenda-docente";
/** Só avanço neutro: "Continuar", "Continuar >>", "Continuar »", "Continuar para o portal". */
const CONTINUAR = /^continuar(?:\s*(?:>+|»|para o (?:portal|sistema)))?$/;
/** "Não visualizar mais" e parecidos gravam preferência; também casa nomes como btnNaoVisualizar. */
const NAO_VISUALIZAR = /nao[\s_-]?(visualizar|exibir|mostrar)/i;
const BUTTONS = "input[type='submit'], input[type='button'], button, a[onclick]";
/** Campos em que a pessoa responde algo: um form com eles não é só um aviso e nunca é enviado. */
const ENTRADA_DE_DADOS =
  "select, textarea, input:not([type='hidden' i]):not([type='submit' i]):not([type='button' i]):not([type='image' i]):not([type='reset' i])";

function buttonLabel(node: ReturnType<ReturnType<typeof loadHtml>>): string {
  return normalize(oneLine(node.is("input") ? (node.attr("value") ?? "") : node.text()));
}

/** Rótulos de todos os botões e links clicáveis (o texto do body não inclui o value de inputs). */
function buttonLabels($: ReturnType<typeof loadHtml>): string {
  return $(BUTTONS)
    .map((_, el) => buttonLabel($(el)))
    .get()
    .join(" ");
}

/** Controle que envia o form de fato: submit, <button> que não seja button/reset, ou link JSF (jsfcljs). */
function submitsForm(node: ReturnType<ReturnType<typeof loadHtml>>): boolean {
  if (node.is("input")) return (node.attr("type") ?? "").toLowerCase() === "submit";
  if (node.is("button")) return !["button", "reset"].includes((node.attr("type") ?? "submit").toLowerCase());
  return /jsfcljs/.test(node.attr("onclick") ?? "");
}

/**
 * Botões ou links "Continuar" de um aviso. Nunca o "Não visualizar mais" (grava preferência) nem
 * controle cujo nome, id ou onclick indique escrita (salvar, confirmar, enviar...).
 */
function continueButtons($: ReturnType<typeof loadHtml>) {
  return $(BUTTONS).filter((_, el) => {
    const node = $(el);
    const label = buttonLabel(node);
    const ids = normalize(
      `${node.attr("name") ?? ""} ${node.attr("id") ?? ""} ${node.attr("onclick") ?? ""}`,
    );
    return (
      CONTINUAR.test(label) &&
      submitsForm(node) &&
      !NAO_VISUALIZAR.test(`${label} ${ids}`) &&
      !ACAO_DE_ESCRITA.test(`${label} ${ids}`)
    );
  });
}

/**
 * Tela de aviso depois do login (telaAvisoLogon.jsf: questionários, comunicados).
 * Monta o envio do botão "Continuar", como o clique no navegador: campos do formulário
 * (com o ViewState) mais o nome/valor do botão, ou o objeto do onclick JSF.
 * Sem um "Continuar" utilizável, ou se o form tiver campos de resposta (questionário, termo, caixa
 * marcada), devolve null: nada é enviado e quem chama tenta o GET direto do portal.
 */
export function parseAvisoContinuar(html: string, pageUrl: string): JsfForm | null {
  const $ = loadHtml(html);
  const button = continueButtons($).first();
  if (!button.length) return null;
  const onclick = button.attr("onclick") ?? "";
  const isLink = button.is("a");
  const formId = isLink ? onclick.match(/getElementById\(\s*'([^']+)'\s*\)/)?.[1] : undefined;
  const form = isLink
    ? $("form")
        .filter(
          (_, el) => formId !== undefined && ($(el).attr("id") === formId || $(el).attr("name") === formId),
        )
        .first()
    : button.closest("form");
  if (!form.length || form.find(ENTRADA_DE_DADOS).length > 0) return null;
  if (isLink) return formFromOnclick($, onclick, pageUrl);
  const base = formFromElement($, form, pageUrl);
  const name = button.attr("name");
  if (name) base.fields[name] = button.attr("value") ?? "";
  return base;
}

/**
 * O POST do aviso só vai para um caminho comum dentro de /sigaa/: sem parâmetros de caminho (";",
 * fora um jsessionid simples no fim), sem "%" (codificação que o proxy ou o container podem desfazer),
 * sem segmento "." ou ".." e sem verbo de escrita. O parser de URL já troca a barra invertida por "/"
 * e resolve "..", então o que sobra para barrar é o que o container ainda interpretaria.
 */
export function avisoDestinoSeguro(action: string): boolean {
  const destino = new URL(action).pathname.replace(/;jsessionid=[A-Za-z0-9._-]+$/i, "");
  return (
    destino.startsWith("/sigaa/") &&
    !/[;%\\]/.test(destino) &&
    !/(?:^|\/)\.\.?(?:\/|$)/.test(destino) &&
    !ACAO_DE_ESCRITA.test(normalize(destino))
  );
}

export interface BondChoice {
  /** Texto da linha do vínculo (tipo, curso, matrícula), em uma linha. */
  descricao: string;
  /** URL absoluta para escolher o vínculo. */
  url: string;
  discente: boolean;
}

/** Lê os vínculos oferecidos na tela de escolha (links "escolherVinculo"/"vinculo="). */
export function parseBondChoices(html: string, pageUrl: string): BondChoice[] {
  const $ = loadHtml(html);
  const out: BondChoice[] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (!/vinculo=|escolherVinculo|escolhaVinculo/i.test(href)) return;
    const row = $(el).closest("tr");
    const descricao = oneLine((row.length ? row : $(el)).text());
    out.push({
      descricao,
      url: new URL(href, pageUrl).href,
      discente: /discente|aluno|graduac|pos-grad|mestrado|doutorado/.test(normalize(descricao)),
    });
  });
  return out;
}

/**
 * Escolhe o vínculo de discente; com `matricula`, exatamente o que a contiver.
 * Falha fechado: matrícula que não casa, ou nenhum vínculo de discente, devolve `undefined`
 * (nunca entra num vínculo de servidor ou docente por acaso).
 */
export function chooseBond(choices: BondChoice[], matricula?: string): BondChoice | undefined {
  if (matricula) return choices.find((c) => c.discente && c.descricao.includes(matricula));
  return choices.find((c) => c.discente);
}
