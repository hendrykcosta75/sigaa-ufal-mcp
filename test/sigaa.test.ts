import { mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BASE, fakeSigaa } from "./helpers.js";
import { Sigaa, configFromEnv, resolveTurma } from "../src/sigaa.js";
import { LoginBlockedError, SigaaError } from "../src/errors.js";
import { parseTurmasPortal } from "../src/parsers/portal.js";
import { fixture } from "./helpers.js";

let dir: string;
let clock: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "sigaa-test-"));
  clock = Date.parse("2026-12-09T12:00:00Z");
});

function make(
  fake: ReturnType<typeof fakeSigaa>,
  password = "senha-certa",
  extra: Partial<Parameters<typeof configFromEnv>[0]> = {},
) {
  const config = configFromEnv({
    SIGAA_USERNAME: "aluno",
    SIGAA_PASSWORD: password,
    SIGAA_BASE_URL: BASE,
    SIGAA_STATE_DIR: dir,
    ...extra,
  });
  return new Sigaa({ ...config, fetchImpl: fake.fetchImpl, minIntervalMs: 0, now: () => clock });
}

async function stateFile(): Promise<string> {
  const files = (await readdir(dir)).filter((f) => f.startsWith("sessao-"));
  return join(dir, files[0]!);
}

describe("configFromEnv", () => {
  it("exige credenciais e aplica padrões", () => {
    expect(() => configFromEnv({})).toThrow(SigaaError);
    const c = configFromEnv({
      SIGAA_USERNAME: "u",
      SIGAA_PASSWORD: "p",
      HOME: "/h",
      SIGAA_MAX_LOGINS_PER_HOUR: "x",
    });
    expect(c.baseUrl).toBe("https://sigaa.sig.ufal.br");
    expect(c.stateDir).toBe("/h/.cache/sigaa-ufal-mcp");
    expect(c.downloadDir).toBe("/h/.cache/sigaa-ufal-mcp/downloads");
    expect(c.maxLoginsPerHour).toBe(3);
    expect(c.minIntervalMs).toBe(800);
  });
});

describe("login e sessão", () => {
  it("faz login uma vez e reaproveita a sessão salva em outro processo", async () => {
    const fake = fakeSigaa();
    const a = make(fake);
    expect((await a.perfil()).periodoAtual).toBe("2026.2");
    await a.turmas();
    expect(fake.logins()).toBe(1);

    const saved = await readFile(await stateFile(), "utf8");
    expect(saved).not.toContain("senha-certa");
    expect(saved).not.toContain('"aluno"');
    expect((await stat(await stateFile())).mode & 0o777).toBe(0o600);

    const b = make(fake);
    await b.perfil();
    expect(fake.logins()).toBe(1);
    expect(b.session.loginCount).toBe(0);
  });

  it("senha errada trava novos logins, sem nova tentativa ao SIGAA", async () => {
    const fake = fakeSigaa();
    const s = make(fake, "errada");
    await expect(s.perfil()).rejects.toThrow(/usuário ou senha inválidos/);
    await expect(s.perfil()).rejects.toThrow(/travado/);
    await expect(make(fake, "errada").perfil()).rejects.toThrow(LoginBlockedError);
    expect(fake.logins()).toBe(1);
    expect((await s.status()).travado).toBe("usuário ou senha inválidos");

    // Corrigir a senha libera.
    await expect(make(fake).perfil()).resolves.toMatchObject({ periodoAtual: "2026.2" });
    expect(fake.logins()).toBe(2);
  });

  it("bloqueio informado pelo SIGAA trava o login", async () => {
    const fake = fakeSigaa({ afterLogin: "bloqueado" });
    await expect(make(fake).perfil()).rejects.toThrow(/bloqueio/);
    await expect(make(fake).perfil()).rejects.toThrow(/travado/);
    expect(fake.logins()).toBe(1);
  });

  it("limita logins por hora", async () => {
    let expireOnce = false;
    const fake = fakeSigaa({
      expireNext: () => {
        const e = expireOnce;
        expireOnce = false;
        return e;
      },
    });
    const s = make(fake, "senha-certa", { SIGAA_MAX_LOGINS_PER_HOUR: "2" });
    await s.perfil();
    expireOnce = true;
    await s.perfil(); // sessão expirou: segundo login, ainda dentro do limite
    expect(fake.logins()).toBe(2);
    expireOnce = true;
    await expect(s.perfil()).rejects.toThrow(/Limite de 2 logins por hora/);
    expect(fake.logins()).toBe(2);
    clock += 61 * 60 * 1000;
    await expect(s.perfil()).resolves.toBeTruthy();
    expect(fake.logins()).toBe(3);
  });

  it("falha desconhecida espera intervalo crescente", async () => {
    const fake = fakeSigaa({ afterLogin: "estranha" });
    const s = make(fake);
    await expect(s.perfil()).rejects.toThrow(/voltou para a tela de login/);
    await expect(s.perfil()).rejects.toThrow(/nova tentativa só em 1 min/);
    clock += 61 * 1000;
    await expect(s.perfil()).rejects.toThrow(/voltou para a tela de login/);
    await expect(s.perfil()).rejects.toThrow(/só em 2 min/);
    expect(fake.logins()).toBe(2);
    expect((await s.status()).falhasSeguidas).toBe(2);
  });

  it("erro de rede conta como falha com espera", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const s = make({ fetchImpl: failing } as ReturnType<typeof fakeSigaa>);
    await expect(s.perfil()).rejects.toThrow(/erro de rede/);
    expect((await s.status()).proximaTentativaPermitida).not.toBeNull();
  });

  it("escolhe o vínculo de discente quando a conta tem vários", async () => {
    const fake = fakeSigaa({ afterLogin: "vinculos" });
    await expect(make(fake).perfil()).resolves.toMatchObject({ nome: "ALUNO DE TESTE" });
    expect(fake.log.some((l) => l.path === "/sigaa/escolhaVinculo.do")).toBe(true);
  });

  it("sessão salva expirada leva a um único novo login", async () => {
    const fake = fakeSigaa();
    await make(fake).perfil();
    const file = await stateFile();
    const st = JSON.parse(await readFile(file, "utf8"));
    st.cookies = { JSESSIONID: "velha" };
    await writeFile(file, JSON.stringify(st));
    await make(fake).perfil();
    expect(fake.logins()).toBe(2);
  });

  it("status sem acessar o SIGAA", async () => {
    const fake = fakeSigaa();
    const st = await make(fake).status();
    expect(st).toMatchObject({ sessaoSalva: false, loginsNaUltimaHora: 0, travado: null });
    expect(fake.log).toHaveLength(0);
  });
});

describe("consultas", () => {
  it("turmas, horários, atividades e todos os períodos (sem formulários internos)", async () => {
    const s = make(fakeSigaa());
    const turmas = await s.turmas();
    expect(turmas).toHaveLength(2);
    expect(turmas[0]).not.toHaveProperty("form");
    expect(await s.turmas(true)).toHaveLength(2);
    expect(await s.atividades()).toHaveLength(2);
  });

  it("notas, frequência, tarefas e avisos de uma turma", async () => {
    const fake = fakeSigaa();
    const s = make(fake);
    expect((await s.notasTurma("COMP001")).situacao).toBe("APROVADO");
    expect((await s.frequencia("algoritmos")).totalFaltas).toBe(2);
    expect(await s.tarefas("111")).toHaveLength(3);
    expect(await s.avisos("COMP001")).toEqual([
      { titulo: "Aula remota na sexta", data: "2026-11-10T14:30:00-03:00" },
      { titulo: "Gabarito publicado", data: "2026-11-01" },
    ]);
    const comConteudo = await s.avisos("COMP001", true, 2);
    expect(comConteudo[0]!.conteudo).toContain("remota");
    expect(comConteudo[1]!.conteudo).toContain("remota");
    expect(fake.logins()).toBe(1);
  });

  it("boletim e documentos salvos com permissão restrita", async () => {
    const s = make(fakeSigaa());
    const b = await s.boletim();
    expect(b[0]!.disciplinas).toHaveLength(2);
    const h = await s.historico();
    expect(h).toMatchObject({ tipo: "application/pdf", bytes: 14 });
    expect(h.arquivo).toMatch(/historico-2026-12-09\.pdf$/);
    expect((await stat(h.arquivo)).mode & 0o777).toBe(0o600);
    const c = await s.comprovanteMatricula();
    expect(c.tipo).toBe("text/html");
  });

  it("nenhuma requisição envia ações de escrita", async () => {
    const fake = fakeSigaa();
    const s = make(fake);
    await s.notasTurma("COMP001");
    await s.tarefas("COMP001");
    const bodies = JSON.stringify(fake.log.map((l) => l.body));
    expect(bodies).not.toMatch(/enviar|submeter|trancar|matricular|salvar|excluir/i);
  });
});

describe("resolveTurma", () => {
  const turmas = parseTurmasPortal(fixture("portal.html"), `${BASE}/sigaa/portais/discente/discente.jsf`);
  it("acha por código, idTurma ou trecho do nome", () => {
    expect(resolveTurma(turmas, "comp001").idTurma).toBe("111");
    expect(resolveTurma(turmas, "222").codigo).toBe("MATE002");
    expect(resolveTurma(turmas, "calculo").codigo).toBe("MATE002");
  });
  it("explica quando não acha ou há ambiguidade", () => {
    expect(() => resolveTurma(turmas, "química")).toThrow(/não encontrada.*COMP001/);
    expect(() => resolveTurma(turmas, "e")).toThrow(/Mais de uma/);
    expect(() => resolveTurma([], "x")).toThrow(/nenhuma/);
  });
});
