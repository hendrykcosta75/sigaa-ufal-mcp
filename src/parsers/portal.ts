/** Página inicial do Portal do Discente (/sigaa/portais/discente/discente.jsf). */
import type { CheerioAPI } from "cheerio";
import { blockText, formFromOnclick, loadHtml, type JsfForm } from "./jsf.js";
import { decodeHorario, type SlotHorario } from "./horario.js";
import { clean, normalize, oneLine, parseBrDates } from "./text.js";

export interface Perfil {
  nome: string | null;
  periodoAtual: string | null;
  /** Pares rótulo → valor do quadro de dados do aluno (matrícula, curso, status, IRA…). */
  dados: Record<string, string>;
}

export interface TurmaResumo {
  /** Código do componente (ex.: COMP123), quando o nome vem como "CÓDIGO - NOME". */
  codigo: string | null;
  nome: string;
  local: string | null;
  horario: string | null;
  horarioDecodificado: SlotHorario[];
  idTurma: string | null;
  periodo: string | null;
  /** Formulário que abre a turma virtual. Interno: não é devolvido às ferramentas. */
  form: JsfForm | null;
}

export interface AtividadePortal {
  data: string | null;
  turma: string | null;
  tipo: string | null;
  titulo: string;
  concluida: boolean;
}

const SENSITIVE_LABEL = /\b(cpf|rg|identidade|passaporte|senha|e-?mail|telefone|celular)\b/;

export function parsePerfil(html: string): Perfil {
  const $ = loadHtml(html);
  const info = $("#info-usuario");
  const nome =
    oneLine(info.find(".usuario span, p.usuario, .nome").first().text()) ||
    oneLine(info.find("strong, b").first().text()) ||
    null;
  const periodoAtual =
    oneLine($("p.periodo-atual strong, .periodo-atual strong").first().text()) ||
    oneLine($(".periodo-atual").first().text()).replace(/^.*?:\s*/, "") ||
    null;
  const dados = parseLabelValueTable($, $("#agenda-docente"));
  // Documentos de identificação não ajudam o assistente e não devem circular.
  for (const key of Object.keys(dados)) {
    if (SENSITIVE_LABEL.test(normalize(key))) delete dados[key];
  }
  return { nome, periodoAtual, dados };
}

/** Lê tabelas no formato <td>Rótulo:</td><td>Valor</td>. */
export function parseLabelValueTable($: CheerioAPI, root: ReturnType<CheerioAPI>): Record<string, string> {
  const dados: Record<string, string> = {};
  root.find("tr").each((_, tr) => {
    const cells = $(tr).children("td, th").toArray();
    for (let i = 0; i < cells.length - 1; i++) {
      const label = oneLine($(cells[i]).text());
      if (!label.endsWith(":")) continue;
      const value = oneLine($(cells[i + 1]).text());
      if (value) dados[label.slice(0, -1).trim()] = value;
      i++;
    }
  });
  return dados;
}

/** Separa "COMP123 - ALGORITMOS" em código e nome. */
export function splitCodigoNome(texto: string): { codigo: string | null; nome: string } {
  const t = oneLine(texto);
  const m = t.match(/^([A-Z][A-Z0-9]+) - (.+)$/);
  return m?.[1] && m[2] && /^[A-Z]{2}/.test(m[1]) && /\d/.test(m[1])
    ? { codigo: m[1], nome: m[2] }
    : { codigo: null, nome: t };
}

/** Turmas do período atual no quadro "Turmas do Semestre" do portal. */
export function parseTurmasPortal(html: string, pageUrl: string): TurmaResumo[] {
  const $ = loadHtml(html);
  const root = $("#turmas-portal");
  const out: TurmaResumo[] = [];
  // O painel tem também um quadro rotativo de "atualizações" com links JSF; ele não lista turmas.
  const ignorar = ".rotator, #atualizacoes-turma, form[id^='formAtualizacoes']";
  const colunas = new Map<unknown, { local: number; horario: number }>();
  const colunasDa = (table: ReturnType<typeof $>) => {
    const el = table.get(0);
    let c = colunas.get(el);
    if (!c) {
      const headers = table
        .children("thead")
        .find("th, td")
        .toArray()
        .map((h) => normalize($(h).text()));
      c = {
        local: headers.findIndex((h) => /^local/.test(h)),
        horario: headers.findIndex((h) => /^horario/.test(h)),
      };
      colunas.set(el, c);
    }
    return c;
  };
  let periodo: string | null = null;

  root.find("tr").each((_, tr) => {
    const row = $(tr);
    if (row.closest(ignorar).length) return;
    const cells = row.children("td").toArray();
    const unica = cells.length === 1 ? oneLine($(cells[0]).text()) : "";
    if (/^\d{4}\.\d$/.test(unica)) {
      periodo = unica;
      return;
    }
    const link = row
      .find("a[onclick*='getElementById']")
      .filter((_i, a) => !$(a).closest(ignorar).length)
      .first();
    if (!link.length) return;
    const { local: localIdx, horario: horarioIdx } = colunasDa(row.closest("table"));
    const infoCells = row.children("td.info").toArray();
    const cellText = (idx: number) => (idx >= 0 && cells[idx] ? oneLine($(cells[idx]).text()) || null : null);
    const local = cellText(localIdx) ?? (infoCells[0] ? oneLine($(infoCells[0]).text()) : null);
    let horario = cellText(horarioIdx) ?? (infoCells[1] ? oneLine($(infoCells[1]).text()) : null);
    if (!horario) {
      const anyCode = cells.map((c) => oneLine($(c).text())).find((t) => decodeHorario(t).length > 0);
      horario = anyCode ?? null;
    }
    let form: JsfForm | null;
    try {
      form = formFromOnclick($, link.attr("onclick") ?? "", pageUrl);
    } catch {
      form = null;
    }
    // O id da turma vem no link (idTurma) ou na linha de detalhes logo abaixo (td#linha_<id>).
    const linha = row.next("tr").children("td[id^='linha_']").attr("id")?.slice("linha_".length);
    const idTurma = form?.fields["idTurma"] ?? (linha && /^\d+$/.test(linha) ? linha : null);
    const { codigo, nome } = splitCodigoNome(link.text());
    out.push({
      codigo,
      nome,
      local: local || null,
      horario: horario || null,
      horarioDecodificado: decodeHorario(horario),
      idTurma,
      periodo,
      form,
    });
  });
  return out;
}

/** Quadro "Atividades" (próximas avaliações, tarefas e questionários) do portal. */
export function parseAtividadesPortal(html: string): AtividadePortal[] {
  const $ = loadHtml(html);
  const out: AtividadePortal[] = [];
  $("#avaliacao-portal table tr").each((_, tr) => {
    const cells = $(tr).children("td");
    if (cells.length < 3) return;
    const dataTexto = oneLine(cells.eq(1).text());
    const datas = parseBrDates(dataTexto);
    const descricaoEl = cells.eq(2).find("small").length ? cells.eq(2).find("small") : cells.eq(2);
    const lines = clean(blockText($, descricaoEl))
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const turma = lines.length > 1 ? (lines[0] ?? null) : null;
    const rest = lines.length > 1 ? lines.slice(1).join(" ") : (lines[0] ?? "");
    const sep = rest.indexOf(":");
    const tipo = sep > 0 ? rest.slice(0, sep).trim() : null;
    const titulo = sep > 0 ? rest.slice(sep + 1).trim() : rest;
    const icon = cells.eq(0).find("img").attr("src") ?? "";
    out.push({ data: datas[0] ?? null, turma, tipo, titulo, concluida: /check/i.test(icon) });
  });
  return out;
}
