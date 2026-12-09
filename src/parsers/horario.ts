/**
 * Códigos de horário do SIGAA, ex.: "24M12" = segunda e quarta, manhã, 1º e 2º horários.
 * Dígitos antes do turno: dias (2=segunda … 7=sábado). Letra: M manhã, T tarde, N noite.
 * Dígitos depois: posição da aula no turno. Os horários de relógio de cada aula variam por
 * instituição, por isso não são inventados aqui.
 */

const DIAS: Record<string, string> = {
  "1": "Domingo",
  "2": "Segunda",
  "3": "Terça",
  "4": "Quarta",
  "5": "Quinta",
  "6": "Sexta",
  "7": "Sábado",
};
const TURNOS: Record<string, string> = { M: "Manhã", T: "Tarde", N: "Noite" };

export interface SlotHorario {
  dia: string;
  diaNumero: number;
  turno: string;
  aulas: number[];
  codigo: string;
}

/** Decodifica todos os blocos de horário encontrados no texto. Texto sem código → lista vazia. */
export function decodeHorario(texto: string | undefined | null): SlotHorario[] {
  const out: SlotHorario[] = [];
  for (const m of (texto ?? "").matchAll(/\b([1-7]+)([MTN])([1-7]+)\b/g)) {
    const [codigo, dias = "", turno = "", aulas = ""] = m;
    for (const d of dias) {
      out.push({
        dia: DIAS[d] ?? d,
        diaNumero: Number(d),
        turno: TURNOS[turno] ?? turno,
        aulas: [...aulas].map(Number),
        codigo,
      });
    }
  }
  return out;
}
