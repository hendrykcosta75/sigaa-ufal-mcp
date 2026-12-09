/** Utilitários de texto usados por todos os parsers. Funções puras, sem I/O. */

/** Junta espaços, tira quebras extras e apara as pontas. */
export function clean(text: string | undefined | null): string {
  return (text ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Texto numa linha só. */
export function oneLine(text: string | undefined | null): string {
  return clean(text).replace(/\n/g, " ");
}

/** Minúsculas e sem acentos, para comparar rótulos do SIGAA que mudam de grafia. */
export function normalize(text: string | undefined | null): string {
  return oneLine(text).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** "7,5" → 7.5; vazio, "-" ou texto → null. */
export function parseNumber(text: string | undefined | null): number | null {
  const t = oneLine(text).replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/**
 * Converte "dd/mm/aaaa" ou "dd/mm/aaaa hh:mm" (horário de Brasília) em ISO 8601 com fuso -03:00.
 * Retorna todas as datas encontradas no texto, na ordem.
 */
export function parseBrDates(text: string | undefined | null): string[] {
  const out: string[] = [];
  const re = /(\d{2})\/(\d{2})\/(\d{4})(?:\s*\([^)]*\))?(?:\s*(?:às|as|-)?\s*(\d{1,2})[:h](\d{2}))?/g;
  for (const m of oneLine(text).matchAll(re)) {
    const [, d, mo, y, h, mi] = m;
    if (h !== undefined && mi !== undefined) {
      out.push(`${y}-${mo}-${d}T${h.padStart(2, "0")}:${mi}:00-03:00`);
    } else {
      out.push(`${y}-${mo}-${d}`);
    }
  }
  return out;
}
