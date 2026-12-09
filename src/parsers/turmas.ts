/** Lista de turmas de todos os períodos (/sigaa/portais/discente/turmas.jsf, tabela .listagem). */
import { formFromOnclick, loadHtml, type JsfForm } from "./jsf.js";
import { decodeHorario } from "./horario.js";
import { splitCodigoNome, type TurmaResumo } from "./portal.js";
import { normalize, oneLine } from "./text.js";

export function parseTurmasListagem(html: string, pageUrl: string): TurmaResumo[] {
  const $ = loadHtml(html);
  const table = $("table.listagem").first();
  if (!table.length) return [];
  const headers = table
    .find("thead tr")
    .first()
    .children("th, td")
    .toArray()
    .map((el) => normalize($(el).text()));
  const idx = (re: RegExp) => headers.findIndex((h) => re.test(h));
  const nomeIdx = idx(/^(disciplina|componente)/);
  const turmaIdx = idx(/^turma$/);
  const horarioIdx = idx(/^horario/);
  const localIdx = idx(/^local/);

  const out: TurmaResumo[] = [];
  let periodo: string | null = null;
  table.find("tbody > tr").each((_, tr) => {
    const cells = $(tr).children("td");
    if (cells.first().hasClass("periodo")) {
      periodo = oneLine(cells.first().text()) || null;
      return;
    }
    const link = $(tr).find("a[onclick*='getElementById']").first();
    if (!link.length && nomeIdx < 0) return;
    const nomeTexto = oneLine(nomeIdx >= 0 ? cells.eq(nomeIdx).text() : link.text());
    if (!nomeTexto) return;
    let form: JsfForm | null = null;
    if (link.length) {
      try {
        form = formFromOnclick($, link.attr("onclick") ?? "", pageUrl);
      } catch {
        form = null;
      }
    }
    const horario = horarioIdx >= 0 ? oneLine(cells.eq(horarioIdx).text()) || null : null;
    const { codigo, nome } = splitCodigoNome(nomeTexto);
    const turma = turmaIdx >= 0 ? oneLine(cells.eq(turmaIdx).text()) : "";
    out.push({
      codigo,
      nome: turma ? `${nome} (turma ${turma})` : nome,
      local: localIdx >= 0 ? oneLine(cells.eq(localIdx).text()) || null : null,
      horario,
      horarioDecodificado: decodeHorario(horario),
      idTurma: form?.fields["idTurma"] ?? null,
      periodo,
      form,
    });
  });
  return out;
}
