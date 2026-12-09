/**
 * Smoke test contra o SIGAA real, só leitura. Mostra apenas contagens e nomes de campos,
 * nunca valores (para a saída poder ser colada numa issue sem expor dados pessoais).
 * Uso: npm run smoke [-- --documentos]
 */
import { Sigaa, configFromEnv } from "./sigaa.js";

const sigaa = new Sigaa(configFromEnv());
const withDocs = process.argv.includes("--documentos");
let failures = 0;

async function step(name: string, fn: () => Promise<unknown>) {
  try {
    const r = await fn();
    const shape = Array.isArray(r)
      ? `${r.length} itens`
      : r && typeof r === "object"
        ? `campos: ${Object.keys(r).join(", ")}`
        : typeof r;
    console.warn(`OK   ${name} (${shape})`);
  } catch (e) {
    failures++;
    console.error(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

await step("perfil", () => sigaa.perfil());
let turmas: Awaited<ReturnType<typeof sigaa.turmas>> = [];
await step("turmas", async () => (turmas = await sigaa.turmas()));
await step("turmas (todos os períodos)", () => sigaa.turmas(true));
await step("atividades", () => sigaa.atividades());
await step("boletim", () => sigaa.boletim());
const primeira = turmas.find((t) => t.idTurma)?.idTurma;
if (primeira) {
  await step("notas da 1ª turma", () => sigaa.notasTurma(primeira));
  await step("frequência da 1ª turma", () => sigaa.frequencia(primeira));
  await step("avisos da 1ª turma", () => sigaa.avisos(primeira, true, 1));
  await step("tarefas da 1ª turma", () => sigaa.tarefas(primeira));
}
if (withDocs) {
  await step("histórico", () => sigaa.historico());
  await step("comprovante de matrícula", () => sigaa.comprovanteMatricula());
}
console.warn(
  `Requisições: ${sigaa.http.requestCount}; logins: ${sigaa.session.loginCount}; falhas: ${failures}.`,
);
process.exitCode = failures ? 1 : 0;
