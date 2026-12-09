/**
 * Menu superior do Portal do Discente (JSCookMenu).
 *
 * Cada item do menu é uma ação JSF escrita no JavaScript da página, por exemplo:
 *   'menu_form_menu_discente_j_id_jsp_123_456_menu:A]#{ portalDiscente.historico }'
 * Clicar no item envia o formulário do menu com o campo `jscook_action` igual a essa string.
 */
import { formFromElement, loadHtml, type JsfForm } from "./jsf.js";
import { ParseError } from "../errors.js";

/** Todas as ações JSCookMenu encontradas na página. */
export function listMenuActions(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(/['"]([\w:.-]+:A\]#\{[^}'"]+\})['"]/g)) {
    if (m[1]) found.add(m[1]);
  }
  return [...found];
}

/**
 * Monta o POST de um item do menu. `patterns` são testados em ordem contra a expressão da
 * ação (ex.: /historico/i), para tolerar nomes diferentes entre versões do SIGAA.
 */
export function menuActionForm(html: string, pageUrl: string, patterns: RegExp[], what: string): JsfForm {
  const actions = listMenuActions(html);
  let action: string | undefined;
  for (const p of patterns) {
    action = actions.find((a) => p.test(a.slice(a.indexOf("#{"))));
    if (action) break;
  }
  if (!action) throw new ParseError(`Item de menu "${what}" não encontrado no portal.`);
  const $ = loadHtml(html);
  const prefix = action.slice(0, action.indexOf(":A]")).replace(/_j_id.*$/, "");
  let form = $("form").filter((_, el) => {
    const id = ($(el).attr("id") ?? $(el).attr("name") ?? "").replace(/:/g, "_");
    return id.length > 0 && prefix.startsWith(id);
  });
  if (!form.length) form = $("form[id^='menu']");
  if (!form.length) throw new ParseError("Formulário do menu do portal não encontrado.");
  const base = formFromElement($, form.first(), pageUrl);
  const formId = form.first().attr("id") ?? form.first().attr("name") ?? "";
  return { action: base.action, fields: { ...base.fields, [formId]: formId, jscook_action: action } };
}
