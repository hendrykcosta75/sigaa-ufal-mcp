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

  it("passa pelo aviso depois do login (telaAvisoLogon) com Continuar, sem gravar 'não visualizar'", async () => {
    const fake = fakeSigaa({ afterLogin: "aviso" });
    await expect(make(fake).perfil()).resolves.toMatchObject({ nome: "ALUNO DE TESTE" });
    const post = fake.log.find((l) => l.method === "POST" && l.path === "/sigaa/telaAvisoLogon.jsf");
    expect(post?.body).toMatchObject({
      formAviso: "formAviso",
      "formAviso:btnContinuar": "Continuar >>",
      "javax.faces.ViewState": "j_id9",
    });
    expect(post?.body).not.toHaveProperty("formAviso:btnNaoVisualizar");
    expect(fake.logins()).toBe(1);
  });

  it("aviso sem Continuar (outro botão) cai no GET direto do portal, sem POST no aviso", async () => {
    const fake = fakeSigaa({ afterLogin: "aviso-ciente" });
    await expect(make(fake).perfil()).resolves.toMatchObject({ nome: "ALUNO DE TESTE" });
    expect(fake.log.some((l) => l.method === "POST" && l.path === "/sigaa/telaAvisoLogon.jsf")).toBe(false);
    expect(fake.logins()).toBe(1);
  });

  it.each(["/sigaa/..;/outro/acao.do", "/sigaa/x%3b/acao.do", "/outro/acao.do", "/sigaa/..;jsessionid=abc"])(
    "aviso com destino fora de um caminho comum em /sigaa/ (%s) não é enviado: cai no GET do portal",
    async (avisoAction) => {
      const fake = fakeSigaa({ afterLogin: "aviso-desvio", avisoAction });
      await expect(make(fake).perfil()).resolves.toMatchObject({ nome: "ALUNO DE TESTE" });
      expect(fake.log.some((l) => l.method === "POST" && !l.path.startsWith("/sigaa/logar.do"))).toBe(false);
      expect(fake.logins()).toBe(1);
    },
  );

  it("aviso que volta sempre não vira laço: para no limite e falha com espera", async () => {
    const fake = fakeSigaa({ afterLogin: "aviso-sempre" });
    await expect(make(fake).perfil()).rejects.toThrow(/página inesperada/);
    const posts = fake.log.filter((l) => l.method === "POST" && l.path === "/sigaa/telaAvisoLogon.jsf");
    expect(posts.length).toBe(4);
    expect(fake.logins()).toBe(1);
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

  it("abre a turma pelo link da UFAL (frontEndIdTurma, sem idTurma no formulário)", async () => {
    const fake = fakeSigaa({ portal: fixture("portal-ufal.html") });
    const s = make(fake);
    expect((await s.notasTurma("222")).situacao).toBe("APROVADO");
    const abriu = fake.log.find((r) => r.method === "POST" && r.body.frontEndIdTurma);
    expect(abriu?.body).toMatchObject({ frontEndIdTurma: "DEF456" });
    expect(abriu?.body.idTurma).toBeUndefined();
  });

  it("recusa abrir turma cujo link não é de turma virtual", async () => {
    const portal = fixture("portal-ufal.html").replaceAll("form_acessarTurmaVirtual", "formOutraCoisa");
    const fake = fakeSigaa({ portal });
    const s = make(fake);
    await expect(s.notasTurma("111")).rejects.toThrow(/não tem link de turma virtual/);
    expect(fake.log.some((r) => r.method === "POST" && r.path.endsWith("discente.jsf"))).toBe(false);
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

describe("achados da revisão (sessão e navegação)", () => {
  it("chamadas simultâneas na partida respeitam a trava salva (sem login)", async () => {
    const fake = fakeSigaa();
    await expect(make(fake, "errada").perfil()).rejects.toThrow(LoginBlockedError);
    expect(fake.logins()).toBe(1);
    const s = make(fake, "errada");
    const [st, perfil] = await Promise.allSettled([s.status(), s.perfil()]);
    expect(st.status === "fulfilled" && st.value.travado).toBeTruthy();
    expect(perfil.status).toBe("rejected");
    expect(fake.logins()).toBe(1);
  });

  it("sessão reaproveitada que expira no meio da navegação faz um único relogin", async () => {
    const fake = fakeSigaa();
    await make(fake).perfil();
    let once = true;
    const fake2 = fakeSigaa({
      expireOn: (r) => (r.method === "POST" && !!r.body.idTurma && once ? !(once = false) : false),
    });
    // Mesmo SIGAA falso precisa conhecer a sessão: usa o próprio fake2 do começo.
    await make(fake2).perfil();
    const s = make(fake2);
    expect((await s.notasTurma("COMP001")).situacao).toBe("APROVADO");
    expect(fake2.logins()).toBe(2);
    expect(fake.logins()).toBe(1);
  });

  it("se a chamada já logou, expirar de novo não gera segundo login", async () => {
    const fake = fakeSigaa({ expireOn: (r) => r.method === "POST" && !!r.body.idTurma });
    await expect(make(fake).notasTurma("COMP001")).rejects.toThrow(/expirou/);
    expect(fake.logins()).toBe(1);
  });

  it("avisos com conteúdo abrem a notícia certa e detectam expiração entre notícias", async () => {
    const fake = fakeSigaa();
    const r = await make(fake).avisos("COMP001", true, 2);
    expect(r[0]!.conteudo).toContain("Notícia 501");
    expect(r[1]!.conteudo).toContain("Notícia 502");
    let gets = 0;
    const fake2 = fakeSigaa({
      expireOn: (q) => q.method === "GET" && q.path.endsWith("discente.jsf") && ++gets === 2,
    });
    await make(fake2).perfil();
    gets = 0;
    const r2 = await make(fake2).avisos("COMP001", true, 2);
    expect(r2[1]!.conteudo).toContain("Notícia 502");
    expect(fake2.logins()).toBe(2);
  });

  it("vínculo: matrícula inexistente trava; trocar SIGAA_MATRICULA descarta a sessão", async () => {
    const fake = fakeSigaa({ afterLogin: "vinculos" });
    await expect(make(fake, "senha-certa", { SIGAA_MATRICULA: "naoexiste" }).perfil()).rejects.toThrow(
      /não corresponde a nenhum vínculo/,
    );
    const fake2 = fakeSigaa({ afterLogin: "vinculos" });
    dir = await mkdtemp(join(tmpdir(), "sigaa-test-"));
    await make(fake2).perfil();
    await make(fake2).perfil();
    expect(fake2.logins()).toBe(1);
    await make(fake2, "senha-certa", { SIGAA_MATRICULA: "20980000" }).perfil();
    expect(fake2.logins()).toBe(2);
  });

  it("trava de vínculo some ao corrigir SIGAA_MATRICULA; trava de senha fica", async () => {
    const fake = fakeSigaa({ afterLogin: "vinculos" });
    await expect(make(fake, "senha-certa", { SIGAA_MATRICULA: "20980001" }).perfil()).rejects.toThrow(
      /não corresponde a nenhum vínculo/,
    );
    await expect(make(fake, "senha-certa", { SIGAA_MATRICULA: "20980001" }).perfil()).rejects.toThrow(
      /Login travado/,
    );
    await expect(make(fake, "senha-certa", { SIGAA_MATRICULA: "20980000" }).perfil()).resolves.toMatchObject({
      nome: "ALUNO DE TESTE",
    });
    expect(fake.logins()).toBe(2);

    dir = await mkdtemp(join(tmpdir(), "sigaa-test-"));
    const fake2 = fakeSigaa();
    await expect(make(fake2, "senha-errada").perfil()).rejects.toThrow(/inválidos/);
    await expect(make(fake2, "senha-errada", { SIGAA_MATRICULA: "20980000" }).perfil()).rejects.toThrow(
      /Login travado/,
    );
    expect(fake2.logins()).toBe(1);
  });

  it("SIGAA fora do ar não gasta login nem descarta a sessão salva", async () => {
    const fake = fakeSigaa();
    await make(fake).perfil();
    let down = true;
    const failing = (async (input: string | URL | Request, init?: RequestInit) =>
      down ? new Response("fora", { status: 503 }) : fake.fetchImpl(input, init)) as typeof fetch;
    const config = configFromEnv({
      SIGAA_USERNAME: "aluno",
      SIGAA_PASSWORD: "senha-certa",
      SIGAA_BASE_URL: BASE,
      SIGAA_STATE_DIR: dir,
    });
    const s = new Sigaa({ ...config, fetchImpl: failing, minIntervalMs: 0, now: () => clock });
    await expect(s.perfil()).rejects.toThrow(/HTTP 503/);
    down = false;
    await expect(s.perfil()).resolves.toMatchObject({ nome: "ALUNO DE TESTE" });
    expect(fake.logins()).toBe(1);
  });

  it("erro de rede depois do POST de login (no vínculo) também espera", async () => {
    const fake = fakeSigaa({ afterLogin: "vinculos" });
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("escolhaVinculo")) throw new TypeError("fetch failed");
      return fake.fetchImpl(input, init);
    }) as typeof fetch;
    const config = configFromEnv({
      SIGAA_USERNAME: "aluno",
      SIGAA_PASSWORD: "senha-certa",
      SIGAA_BASE_URL: BASE,
      SIGAA_STATE_DIR: dir,
    });
    const s = new Sigaa({ ...config, fetchImpl: flaky, minIntervalMs: 0, now: () => clock });
    await expect(s.perfil()).rejects.toThrow(/erro de rede/);
    expect((await s.status()).proximaTentativaPermitida).not.toBeNull();
  });

  it("arquivo de estado guarda sal aleatório e não a senha", async () => {
    await make(fakeSigaa()).perfil();
    const raw = await readFile(await stateFile(), "utf8");
    expect(raw).not.toContain("senha-certa");
    expect(JSON.parse(raw).salt).toMatch(/^[0-9a-f]{32}$/);
    expect((await stat(await stateFile())).mode & 0o777).toBe(0o600);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });

  it("sem pasta pessoal nem SIGAA_STATE_DIR, usa homedir do sistema", () => {
    const c = configFromEnv({ SIGAA_USERNAME: "a", SIGAA_PASSWORD: "b" });
    expect(c.stateDir).toMatch(/\.cache[/\\]sigaa-ufal-mcp$/);
    expect(c.stateDir.startsWith(".")).toBe(false);
  });
});
