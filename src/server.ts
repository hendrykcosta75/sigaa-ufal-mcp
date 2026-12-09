/** Registro das ferramentas MCP (todas somente leitura). */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { decodeHorario } from "./parsers/horario.js";
import type { Sigaa } from "./sigaa.js";
import { VERSION } from "./version.js";

const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export function toolResult(data: unknown) {
  const text = typeof data === "string" ? data : JSON.stringify(data ?? null, null, 2);
  return { content: [{ type: "text" as const, text }] };
}

export function toolError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: msg }], isError: true };
}

const turmaArg = z
  .string()
  .min(2)
  .describe("Turma do período atual: código (ex.: COMP123), trecho do nome ou idTurma. Veja sigaa_turmas.");

const ORDEM_TURNO: Record<string, number> = { Manhã: 1, Tarde: 2, Noite: 3 };
export function createServer(sigaa: Sigaa): McpServer {
  const server = new McpServer({ name: "sigaa-ufal", version: VERSION });

  function tool<S extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    inputSchema: S,
    fn: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (server.registerTool as any)(
      name,
      { title, description, inputSchema, annotations: READ },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (args: any) => {
        try {
          return toolResult(await fn(args));
        } catch (e) {
          return toolError(e);
        }
      },
    );
  }

  tool(
    "sigaa_status",
    "Estado da conexão",
    "Mostra se há sessão salva, quantos logins houve na última hora e se o login está travado. Não acessa o SIGAA.",
    {},
    () => sigaa.status(),
  );

  tool(
    "sigaa_perfil",
    "Dados do aluno",
    "Nome, período atual e dados acadêmicos do portal (curso, matrícula, status, índices). Sem documentos pessoais.",
    {},
    () => sigaa.perfil(),
  );

  tool(
    "sigaa_turmas",
    "Turmas",
    "Turmas do período atual com local e horário. Com todos_periodos=true, lista as turmas de todos os períodos.",
    { todos_periodos: z.boolean().default(false) },
    ({ todos_periodos }) => sigaa.turmas(todos_periodos),
  );

  tool(
    "sigaa_horarios",
    "Horários da semana",
    "Grade semanal das turmas do período atual, por dia e turno, a partir dos códigos de horário do SIGAA (ex.: 24M12).",
    {},
    async () => {
      const turmas = await sigaa.turmas(false);
      const grade = turmas.flatMap((t) =>
        decodeHorario(t.horario).map((s) => ({
          ...s,
          turma: t.codigo ? `${t.codigo} - ${t.nome}` : t.nome,
          local: t.local,
        })),
      );
      grade.sort(
        (a, b) =>
          a.diaNumero - b.diaNumero ||
          (ORDEM_TURNO[a.turno] ?? 9) - (ORDEM_TURNO[b.turno] ?? 9) ||
          (a.aulas[0] ?? 0) - (b.aulas[0] ?? 0),
      );
      return grade;
    },
  );

  tool(
    "sigaa_atividades",
    "Próximas atividades",
    "Avaliações, tarefas e questionários próximos de todas as turmas, como no quadro do portal.",
    {},
    () => sigaa.atividades(),
  );

  tool(
    "sigaa_notas_turma",
    "Notas de uma turma",
    "Notas por avaliação/unidade, situação e faltas de uma turma do período atual.",
    { turma: turmaArg },
    ({ turma }) => sigaa.notasTurma(turma),
  );

  tool(
    "sigaa_boletim",
    "Notas de todas as disciplinas",
    "Relatório 'Consultar Minhas Notas': notas, faltas e situação de cada disciplina, por período.",
    {},
    () => sigaa.boletim(),
  );

  tool(
    "sigaa_frequencia",
    "Frequência de uma turma",
    "Presenças e faltas por aula, total de faltas e máximo permitido de uma turma do período atual.",
    { turma: turmaArg },
    ({ turma }) => sigaa.frequencia(turma),
  );

  tool(
    "sigaa_avisos",
    "Notícias da turma",
    "Notícias publicadas na turma virtual. Com conteudo=true, abre as mais recentes (até `limite`) e traz o texto.",
    {
      turma: turmaArg,
      conteudo: z.boolean().default(false),
      limite: z.number().int().min(1).max(10).default(5),
    },
    ({ turma, conteudo, limite }) => sigaa.avisos(turma, conteudo, limite),
  );

  tool(
    "sigaa_tarefas",
    "Tarefas da turma",
    "Tarefas da turma virtual com prazo, se valem nota e se já há envio. Só leitura: não envia tarefas.",
    { turma: turmaArg },
    ({ turma }) => sigaa.tarefas(turma),
  );

  tool(
    "sigaa_historico",
    "Histórico escolar",
    "Baixa o histórico escolar emitido pelo SIGAA e salva em arquivo local (PDF). Devolve o caminho do arquivo.",
    {},
    () => sigaa.historico(),
  );

  tool(
    "sigaa_comprovante_matricula",
    "Comprovante de matrícula",
    "Baixa o atestado/comprovante de matrícula do período e salva em arquivo local. Devolve o caminho do arquivo.",
    {},
    () => sigaa.comprovanteMatricula(),
  );

  return server;
}
