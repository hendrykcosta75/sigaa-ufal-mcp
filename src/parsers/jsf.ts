/**
 * Formulários JSF do SIGAA.
 *
 * Quase toda navegação no SIGAA é um POST de formulário JSF disparado por um `onclick` como:
 *   if(typeof jsfcljs == 'function'){jsfcljs(document.getElementById('formX'),{'formX:link':'formX:link','idTurma':'123'},'');}return false
 * Para repetir o clique, pegamos os campos do formulário (inclusive o javax.faces.ViewState)
 * e somamos os parâmetros do objeto literal do onclick.
 */
// "cheerio/slim" + parse5 direto: mesmo resultado do load() padrão (parse5), sem o undici/node:stream
// que o índice do cheerio puxa. Assim o mesmo código roda no Node e no Executor (workerd).
import { load, type CheerioAPI } from "cheerio/slim";
import type { Document } from "domhandler";
import { parse } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import { ParseError } from "../errors.js";

export interface JsfForm {
  /** URL absoluta do action do formulário. */
  action: string;
  /** Campos a enviar (application/x-www-form-urlencoded). */
  fields: Record<string, string>;
}

/** Lê todos os campos de um <form> (inputs, exceto submit/botões, e selects). */
export function formFields($: CheerioAPI, form: ReturnType<CheerioAPI>): Record<string, string> {
  const fields: Record<string, string> = {};
  form.find("input").each((_, el) => {
    const input = $(el);
    const name = input.attr("name");
    const type = (input.attr("type") ?? "text").toLowerCase();
    if (!name || ["submit", "button", "image", "reset", "file"].includes(type)) return;
    if ((type === "checkbox" || type === "radio") && input.attr("checked") === undefined) return;
    fields[name] = input.attr("value") ?? "";
  });
  form.find("select").each((_, el) => {
    const select = $(el);
    const name = select.attr("name");
    if (!name) return;
    const selected = select.find("option[selected]").first();
    const option = selected.length ? selected : select.find("option").first();
    fields[name] = option.attr("value") ?? option.text();
  });
  return fields;
}

/** Monta o formulário a partir do elemento <form>. */
export function formFromElement($: CheerioAPI, form: ReturnType<CheerioAPI>, pageUrl: string): JsfForm {
  const action = form.attr("action");
  if (!action) throw new ParseError("Formulário sem action.");
  return { action: new URL(action, pageUrl).href, fields: formFields($, form) };
}

/** Converte o objeto literal JS do onclick ({'a':'b','c':'d'}) em pares chave/valor. */
export function parseJsObjectLiteral(literal: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g;
  for (const m of literal.matchAll(re)) {
    const key = (m[1] ?? "").replace(/\\(.)/g, "$1");
    out[key] = (m[2] ?? "").replace(/\\(.)/g, "$1");
  }
  return out;
}

/**
 * Converte o `onclick` de um link JSF (jsfcljs) no formulário pronto para enviar.
 * Lança ParseError quando o onclick não segue o padrão ou o formulário não existe na página.
 */
export function formFromOnclick($: CheerioAPI, onclick: string, pageUrl: string): JsfForm {
  const idMatch = onclick.match(/getElementById\(\s*'([^']+)'\s*\)/);
  if (!idMatch?.[1]) throw new ParseError("Link JSF sem formulário (getElementById) no onclick.");
  const formId = idMatch[1];
  const form = $("form").filter((_, el) => $(el).attr("id") === formId || $(el).attr("name") === formId);
  if (!form.length) throw new ParseError(`Formulário "${formId}" não encontrado na página.`);
  const base = formFromElement($, form.first(), pageUrl);
  const literal = onclick.slice(idMatch.index! + idMatch[0].length).match(/\{([^}]*)\}/);
  const extra = literal?.[1] ? parseJsObjectLiteral(literal[1]) : {};
  return { action: base.action, fields: { ...base.fields, ...extra } };
}

/** Texto de um elemento preservando quebras de <br>, <p>, <div> e <li>. */
export function blockText($: CheerioAPI, el: ReturnType<CheerioAPI>): string {
  const copy = el.clone();
  copy.find("br").replaceWith("\n");
  copy.find("p, div, li, tr").each((_, child) => {
    $(child).append("\n");
  });
  return copy.text();
}

/** Atalho para quem tem só o HTML. */
export function loadHtml(html: string): CheerioAPI {
  return load(parse(html, { treeAdapter: adapter }) as unknown as Document);
}
