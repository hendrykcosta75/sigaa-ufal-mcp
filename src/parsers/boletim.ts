/**
 * Relatório "Consultar Minhas Notas" (todas as disciplinas, por período).
 * O layout varia entre versões; por isso a leitura é genérica: cada tabela de período vira uma
 * lista de linhas com as colunas pelo rótulo do cabeçalho.
 */
import { loadHtml } from "./jsf.js";
import { normalize, oneLine } from "./text.js";
import { splitCodigoNome } from "./portal.js";

export interface DisciplinaBoletim {
  codigo: string | null;
  disciplina: string;
  situacao: string | null;
  /** Todas as colunas da linha, pelo rótulo do cabeçalho (Unid. 1, Rec., Resultado, Faltas…). */
  colunas: Record<string, string>;
}

export interface PeriodoBoletim {
  periodo: string | null;
  disciplinas: DisciplinaBoletim[];
}

const PERIODO_RE = /\b(\d{4}\.\d)\b/;

export function parseBoletim(html: string): PeriodoBoletim[] {
  const $ = loadHtml(html);
  const out: PeriodoBoletim[] = [];
  const tables = $("table.tabelaRelatorio, #relatorio table, table.listagem").toArray();
  const seen = new Set<unknown>();
  for (const table of tables) {
    if (seen.has(table)) continue;
    seen.add(table);
    const t = $(table);
    if (t.find("table").length) continue; // tabela de layout que contém outras
    const temThead = t.find("thead tr").length > 0;
    const headerRow = temThead ? t.find("thead tr").last() : t.find("tr").first();
    const headers = headerRow
      .children("th, td")
      .toArray()
      .map((el) => oneLine($(el).text()));
    const discIdx = headers.findIndex((h) => /^(disciplina|componente)/.test(normalize(h)));
    const codIdx = headers.findIndex((h) => /^codigo$/.test(normalize(h)));
    if (discIdx < 0) continue;
    const sitIdx = headers.findIndex((h) => /^sit/.test(normalize(h)));

    const caption = oneLine(t.find("caption").first().text());
    const before = oneLine(t.prevAll("h3, h4, .periodo, caption, strong").first().text());
    const periodo = (caption.match(PERIODO_RE) ?? before.match(PERIODO_RE))?.[1] ?? null;

    const disciplinas: DisciplinaBoletim[] = [];
    // Sem <thead>, o parser cria um <tbody> implícito que inclui a linha de cabeçalho: pula a 1ª.
    const bodyRows = temThead ? t.find("tbody tr") : t.find("tr").slice(1);
    bodyRows.each((_, tr) => {
      const cells = $(tr).children("td").toArray();
      if (cells.length < headers.length - 1) return;
      const colunas: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h && cells[i]) colunas[h] = oneLine($(cells[i]).text());
      });
      const nomeTexto = colunas[headers[discIdx] ?? ""] ?? "";
      if (!nomeTexto) return;
      const split = splitCodigoNome(nomeTexto);
      const codigo = codIdx >= 0 ? colunas[headers[codIdx] ?? ""] || null : split.codigo;
      disciplinas.push({
        codigo,
        disciplina: split.nome,
        situacao: sitIdx >= 0 ? colunas[headers[sitIdx] ?? ""] || null : null,
        colunas,
      });
    });
    if (disciplinas.length) out.push({ periodo, disciplinas });
  }
  return out;
}
