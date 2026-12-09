/** Páginas de dentro da turma virtual: menu lateral, notas, frequência, notícias e tarefas. */
import { blockText, formFromOnclick, loadHtml, type JsfForm } from "./jsf.js";
import { normalize, oneLine, parseBrDates, parseNumber, clean } from "./text.js";
import { ParseError } from "../errors.js";

/** Item do menu lateral da turma virtual (div.itemMenu dentro de um link com onclick). */
export function findTurmaMenuForm(html: string, pageUrl: string, labels: string[]): JsfForm {
  const $ = loadHtml(html);
  const wanted = labels.map(normalize);
  // Só o menu lateral da turma: nunca um "itemMenu" que apareça no conteúdo.
  const items = $("#formMenu div.itemMenu, .menuTurma div.itemMenu").toArray();
  for (const want of wanted) {
    const item = items.find((el) => normalize($(el).text()) === want);
    if (!item) continue;
    const clickable = $(item).closest("[onclick]");
    const onclick = clickable.attr("onclick");
    if (onclick) return formFromOnclick($, onclick, pageUrl);
  }
  throw new ParseError(`Item "${labels[0]}" não encontrado no menu da turma virtual.`);
}

/** Confere se a página é de uma turma virtual (o SIGAA às vezes devolve outra página). */
export function isTurmaVirtual(html: string): boolean {
  const $ = loadHtml(html);
  return $("div.itemMenu").length > 0 || normalize($("body").text()).includes("menu turma virtual");
}

export interface NotaAvaliacao {
  grupo: string;
  avaliacao: string;
  sigla: string | null;
  nota: number | null;
  notaTexto: string;
  peso: number | null;
  notaMaxima: number | null;
}

export interface NotasTurma {
  avaliacoes: NotaAvaliacao[];
  situacao: string | null;
  faltas: number | null;
  /** Colunas de resumo (Resultado, Média, Recuperação…) por rótulo. */
  resumo: Record<string, string>;
}

const IGNORAR_COLUNAS = /^(matricula|nome|aluno|discente|)$/;

/** Página "Ver Notas" da turma (table.tabelaRelatorio com cabeçalho em até duas linhas). */
export function parseNotasTurma(html: string): NotasTurma {
  const $ = loadHtml(html);
  const table = $("table.tabelaRelatorio").first();
  if (!table.length) throw new ParseError("Tabela de notas não encontrada.");
  const headRows = table.find("thead tr").toArray();
  const row1 = headRows[0] ? $(headRows[0]).children("th, td").toArray() : [];
  const row2 = headRows[1] ? $(headRows[1]).children("th, td").toArray() : [];
  const spanOf = (th: (typeof row1)[number]) => {
    const n = Math.trunc(Number($(th).attr("colspan") ?? 1));
    return Number.isFinite(n) ? Math.min(Math.max(n, 1), 100) : 1;
  };
  const total = row1.reduce((n, th) => n + spanOf(th), 0);
  const row2Absolute = row2.length === total;

  interface Leaf {
    grupo: string;
    el: (typeof row2)[number] | undefined;
    label: string;
  }
  // Com rowspan no cabeçalho, toda coluna sem rowspan tem subcélula(s) na 2ª linha, mesmo com colspan 1.
  const rowspanOf = (th: (typeof row1)[number]) => Number($(th).attr("rowspan") ?? 1) || 1;
  const usaRowspan = row1.some((th) => rowspanOf(th) > 1);
  const leaves: Leaf[] = [];
  let seq = 0;
  for (const th of row1) {
    const grupo = oneLine($(th).text());
    const span = spanOf(th);
    if (usaRowspan && rowspanOf(th) > 1) {
      leaves.push({ grupo, el: undefined, label: grupo });
      continue;
    }
    if (span === 1 && !usaRowspan) {
      if (row2Absolute) seq++;
      leaves.push({ grupo, el: undefined, label: grupo });
      continue;
    }
    for (let k = 0; k < span; k++) {
      const el = row2[seq++];
      leaves.push({ grupo, el, label: el ? oneLine($(el).text()) : "" });
    }
  }

  const values = table.find("tbody tr").first().children("td").toArray();
  if (!values.length) throw new ParseError("Tabela de notas sem linha do aluno.");

  const out: NotasTurma = { avaliacoes: [], situacao: null, faltas: null, resumo: {} };
  leaves.forEach((leaf, i) => {
    const raw = values[i] ? oneLine($(values[i]).text()) : "";
    const g = normalize(leaf.grupo);
    if (IGNORAR_COLUNAS.test(g)) return;
    if (/^sit/.test(g)) {
      out.situacao = raw || null;
      return;
    }
    if (/^faltas?$/.test(g)) {
      out.faltas = parseNumber(raw);
      return;
    }
    if (!leaf.el) {
      out.resumo[leaf.grupo] = raw;
      return;
    }
    const id = ($(leaf.el).attr("id") ?? "").replace(/^aval_/, "");
    const input = (prefix: string) =>
      id
        ? ($("input")
            .filter((_, el) => $(el).attr("id") === `${prefix}_${id}`)
            .first()
            .attr("value") ?? null)
        : null;
    const nome = input("denAval") ?? leaf.label;
    if (!id && /^(media|nota|resultado)?$/i.test(normalize(leaf.label))) {
      out.resumo[`${leaf.grupo} (média)`] = raw;
      return;
    }
    out.avaliacoes.push({
      grupo: leaf.grupo,
      avaliacao: nome || leaf.label,
      sigla: input("abrevAval"),
      nota: parseNumber(raw),
      notaTexto: raw,
      peso: parseNumber(input("pesoAval")),
      notaMaxima: parseNumber(input("notaAval")),
    });
  });
  return out;
}

export interface Frequencia {
  aulas: { data: string | null; registro: string; faltas: number | null }[];
  totalFaltas: number | null;
  maximoFaltas: number | null;
}

/** Página "Frequência" da turma. */
export function parseFrequencia(html: string): Frequencia {
  const $ = loadHtml(html);
  const aulas: Frequencia["aulas"] = [];
  $(".listing tr, table.listagem tbody tr").each((_, tr) => {
    const cells = $(tr).children("td");
    if (cells.length < 2) return;
    const data = parseBrDates(cells.eq(0).text())[0] ?? null;
    if (!data) return;
    const registro = oneLine(cells.eq(1).text());
    let faltas: number | null = null;
    const n = normalize(registro);
    if (n === "presente") faltas = 0;
    else if (/falta/.test(n) && !/nao lancad|sem registro/.test(n)) {
      const num = registro.match(/\d+/)?.[0];
      faltas = num && !/^\d{1,2}\/\d/.test(registro.slice(registro.indexOf(num))) ? Number(num) : 1;
    }
    aulas.push({ data, registro, faltas });
  });
  const text = normalize($("body").text());
  const total = text.match(/total de faltas\s*:?\s*(\d+)/);
  const max = text.match(/maximo de faltas permitid[oa]s?\s*:?\s*(\d+)/);
  return {
    aulas,
    totalFaltas: total?.[1] ? Number(total[1]) : null,
    maximoFaltas: max?.[1] ? Number(max[1]) : null,
  };
}

export interface Noticia {
  titulo: string;
  data: string | null;
  /** Formulário para abrir a notícia. Interno. */
  form: JsfForm | null;
}

/** Página "Notícias" da turma. */
export function parseNoticias(html: string, pageUrl: string): Noticia[] {
  const $ = loadHtml(html);
  const out: Noticia[] = [];
  $(".listing tr").each((_, tr) => {
    const cells = $(tr).children("td");
    if (cells.length < 2) return;
    const titulo = oneLine(cells.eq(0).text());
    if (!titulo) return;
    // Só o botão de visualizar, na coluna de ações (nunca editar/remover de um perfil de monitor).
    const ver = cells
      .slice(2)
      .find("[onclick*='getElementById']")
      .filter((_, el) => {
        const rotulo = normalize(
          `${$(el).text()} ${$(el).attr("title") ?? ""} ${$(el).find("img").attr("alt") ?? ""} ${$(el).find("img").attr("title") ?? ""}`,
        );
        return (
          /\b(ver|visualizar|exibir|view|abrir)\b/.test(rotulo) &&
          !/excluir|remover|apagar|editar|alterar/.test(rotulo)
        );
      });
    const onclick = ver.first().attr("onclick");
    let form: JsfForm | null = null;
    if (onclick) {
      try {
        form = formFromOnclick($, onclick, pageUrl);
      } catch {
        form = null;
      }
    }
    out.push({ titulo, data: parseBrDates(cells.eq(1).text())[0] ?? null, form });
  });
  return out;
}

/** Corpo de uma notícia aberta. */
export function parseNoticiaConteudo(html: string): string {
  const $ = loadHtml(html);
  const el = $(".conteudoNoticia, #conteudo .conteudo, .noticia").first();
  return clean(blockText($, el.length ? el : $("#conteudo")));
}

export interface Tarefa {
  titulo: string;
  descricao: string;
  inicio: string | null;
  fim: string | null;
  valeNota: boolean | null;
  emGrupo: boolean;
  /** Verdadeiro quando há botão para ver o envio já feito. */
  enviada: boolean;
}

/** Página "Tarefas" da turma: cada tarefa ocupa duas linhas (dados + descrição). */
export function parseTarefas(html: string): Tarefa[] {
  const $ = loadHtml(html);
  const out: Tarefa[] = [];
  $(".listing").each((_, table) => {
    const legend = normalize($(table).closest("fieldset").children("legend").text());
    const emGrupo = legend.includes("grupo");
    const rows = $(table)
      .find("tr")
      .toArray()
      .filter((tr) => $(tr).children("td").length > 0 && !$(tr).closest("thead").length);
    for (let i = 0; i < rows.length; i++) {
      const row = $(rows[i]);
      const cells = row.children("td");
      if (cells.length < 3) continue;
      const titulo = oneLine(cells.eq(1).text());
      if (!titulo) continue;
      // A linha seguinte é a descrição só quando tem uma única célula (colspan).
      const next = rows[i + 1] ? $(rows[i + 1]) : null;
      const temDescricao = next !== null && next.children("td").length === 1;
      if (temDescricao) i++;
      const datas = parseBrDates(cells.eq(2).text());
      const nota = normalize(cells.eq(3).text());
      const acoes = row
        .find("a, [onclick], img")
        .toArray()
        .map((el) => normalize(`${$(el).text()} ${$(el).attr("title") ?? ""} ${$(el).attr("alt") ?? ""}`));
      out.push({
        titulo,
        descricao: temDescricao && next ? clean(blockText($, next)) : "",
        inicio: datas[0] ?? null,
        fim: datas[1] ?? null,
        valeNota: nota === "sim" ? true : nota === "nao" ? false : null,
        emGrupo,
        enviada: acoes.some((a) =>
          /(ver|visualizar|consultar) (o )?envio|ver resposta|alterar envio/.test(a),
        ),
      });
    }
  });
  return out;
}
