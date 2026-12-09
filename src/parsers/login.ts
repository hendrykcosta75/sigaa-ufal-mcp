/** Tela de login, resultado do login e escolha de vínculo. */
import { formFromElement, loadHtml, type JsfForm } from "./jsf.js";
import { normalize, oneLine } from "./text.js";
import { ParseError } from "../errors.js";

export type PageKind =
  | "portal-discente"
  | "login-invalido"
  | "login-bloqueado"
  | "tela-login"
  | "escolha-vinculo"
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
  return "desconhecida";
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
