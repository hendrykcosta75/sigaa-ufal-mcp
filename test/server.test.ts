import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BASE, fakeSigaa } from "./helpers.js";
import { Sigaa, configFromEnv } from "../src/sigaa.js";
import { createServer, toolError, toolResult } from "../src/server.js";

async function connect(password = "senha-certa") {
  const dir = await mkdtemp(join(tmpdir(), "sigaa-mcp-"));
  const fake = fakeSigaa();
  const config = configFromEnv({
    SIGAA_USERNAME: "aluno",
    SIGAA_PASSWORD: password,
    SIGAA_BASE_URL: BASE,
    SIGAA_STATE_DIR: dir,
  });
  const sigaa = new Sigaa({ ...config, fetchImpl: fake.fetchImpl, minIntervalMs: 0 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(sigaa).connect(a);
  const client = new Client({ name: "teste", version: "0" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { error: r.isError ?? false, text: r.content[0]!.text };
  };
  return { client, call, fake };
}

describe("servidor MCP", () => {
  it("expõe só ferramentas de leitura", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "sigaa_atividades",
      "sigaa_avisos",
      "sigaa_boletim",
      "sigaa_comprovante_matricula",
      "sigaa_frequencia",
      "sigaa_historico",
      "sigaa_horarios",
      "sigaa_notas_turma",
      "sigaa_perfil",
      "sigaa_status",
      "sigaa_tarefas",
      "sigaa_turmas",
    ]);
    for (const t of tools)
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it("responde às ferramentas com JSON", async () => {
    const { call } = await connect();
    expect(JSON.parse((await call("sigaa_status")).text)).toMatchObject({ sessaoSalva: false });
    expect(JSON.parse((await call("sigaa_perfil")).text).periodoAtual).toBe("2026.2");
    expect(JSON.parse((await call("sigaa_turmas", { todos_periodos: true })).text)).toHaveLength(2);
    const grade = JSON.parse((await call("sigaa_horarios")).text);
    expect(grade.map((g: { dia: string }) => g.dia)).toEqual([
      "Segunda",
      "Terça",
      "Quarta",
      "Quinta",
      "Sexta",
    ]);
    expect(JSON.parse((await call("sigaa_atividades")).text)).toHaveLength(2);
    expect(JSON.parse((await call("sigaa_notas_turma", { turma: "COMP001" })).text).faltas).toBe(4);
    expect(JSON.parse((await call("sigaa_frequencia", { turma: "COMP001" })).text).maximoFaltas).toBe(18);
    expect(JSON.parse((await call("sigaa_avisos", { turma: "COMP001" })).text)).toHaveLength(2);
    expect(JSON.parse((await call("sigaa_tarefas", { turma: "COMP001" })).text)).toHaveLength(3);
    expect(JSON.parse((await call("sigaa_boletim")).text)).toHaveLength(2);
    expect(JSON.parse((await call("sigaa_historico")).text).tipo).toBe("application/pdf");
    expect(JSON.parse((await call("sigaa_comprovante_matricula")).text).tipo).toBe("text/html");
  });

  it("devolve erro legível, sem a senha", async () => {
    const { call } = await connect("senha-errada-123");
    const r = await call("sigaa_perfil");
    expect(r.error).toBe(true);
    expect(r.text).toMatch(/usuário ou senha inválidos/);
    expect(r.text).not.toContain("senha-errada-123");
    const t = await call("sigaa_notas_turma", { turma: "x" });
    expect(t.error).toBe(true);
  });

  it("helpers de resultado", () => {
    expect(toolResult("oi").content[0]!.text).toBe("oi");
    expect(toolResult(undefined).content[0]!.text).toBe("null");
    expect(toolError("x")).toMatchObject({ isError: true, content: [{ text: "x" }] });
  });
});
