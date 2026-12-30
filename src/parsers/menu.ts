/**
 * Menu superior do Portal do Discente (JSCookMenu).
 *
 * Cada item do menu é uma ação JSF escrita no JavaScript da página, por exemplo:
 *   'menu_form_menu_discente_j_id_jsp_123_456_menu:A]#{ portalDiscente.historico }'
 * Clicar no item envia o formulário do menu com o campo `jscook_action` igual a essa string.
 */
import { formFromElement, loadHtml, type JsfForm } from "./jsf.js";
import { ParseError } from "../errors.js";

/** Verbos de ações que alteram dados: nunca são disparadas, mesmo que casem com um padrão. */
export const ACAO_DE_ESCRITA =
  /cadastr|salvar|gravar|enviar|submeter|excluir|remover|apagar|trancar|matricul(?!a\b)|alterar|atualizar|cancelar|solicitar|confirmar|inscrever|editar/i;

/** Todas as ações JSCookMenu encontradas nos <script> da página. */
export function listMenuActions(html: string): string[] {
  const found = new Set<string>();
  const $ = loadHtml(html);
  $("script").each((_, el) => {
    for (const m of $(el)
      .text()
      .matchAll(/['"]([\w:.-]+:A\]#\{[^}'"]+\})['"]/g)) {
      if (m[1]) found.add(m[1]);
    }
  });
  return [...found];
}

/** A ação (parte `#{ ... }`) parece de escrita? */
export function isWriteAction(action: string): boolean {
  return ACAO_DE_ESCRITA.test(action.slice(action.indexOf("#{")));
}

/**
 * Monta o POST de um item do menu. `patterns` são testados em ordem contra a expressão da
 * ação (ex.: /historico/i), para tolerar nomes diferentes entre versões do SIGAA.
 */
export function menuActionForm(html: string, pageUrl: string, patterns: RegExp[], what: string): JsfForm {
  const actions = listMenuActions(html).filter((a) => !isWriteAction(a));
  let action: string | undefined;
  for (const p of patterns) {
    action = actions.find((a) => p.test(a.slice(a.indexOf("#{"))));
    if (action) break;
  }
  if (!action) throw new ParseError(`Item de menu "${what}" não encontrado no portal.`);
  const $ = loadHtml(html);
  const prefix = action.slice(0, action.indexOf(":A]")).replace(/_j_id.*$/, "");
  // O formulário certo é o de id mais longo que é prefixo exato da ação (ex.: menu:form_menu_discente).
  const candidatos = $("form")
    .toArray()
    .map((el) => ({ el, id: ($(el).attr("id") ?? $(el).attr("name") ?? "").replace(/:/g, "_") }))
    .filter(({ id }) => id.length > 0 && (prefix === id || prefix.startsWith(id + "_")))
    .sort((a, b) => b.id.length - a.id.length);
  const form = candidatos[0] ? $(candidatos[0].el) : $("form[id^='menu']");
  if (!form.length) throw new ParseError("Formulário do menu do portal não encontrado.");
  const base = formFromElement($, form.first(), pageUrl);
  const formId = form.first().attr("id") ?? form.first().attr("name") ?? "";
  return { action: base.action, fields: { ...base.fields, [formId]: formId, jscook_action: action } };
}
