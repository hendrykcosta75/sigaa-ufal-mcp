import { describe, expect, it } from "vitest";
import { BASE, fixture } from "./helpers.js";
import { clean, normalize, oneLine, parseBrDates, parseNumber } from "../src/parsers/text.js";
import { decodeHorario } from "../src/parsers/horario.js";
import { formFromOnclick, loadHtml, parseJsObjectLiteral } from "../src/parsers/jsf.js";
import {
  avisoDestinoSeguro,
  chooseBond,
  classifyPage,
  parseAvisoContinuar,
  parseBondChoices,
  parseLoginForm,
} from "../src/parsers/login.js";
import {
  parseAtividadesPortal,
  parsePerfil,
  parseTurmasPortal,
  splitCodigoNome,
} from "../src/parsers/portal.js";
import { parseTurmasListagem } from "../src/parsers/turmas.js";
import {
  findTurmaMenuForm,
  isTurmaVirtual,
  parseFrequencia,
  parseNoticiaConteudo,
  parseNoticias,
  parseNotasTurma,
  parseTarefas,
} from "../src/parsers/turma-virtual.js";
import { isWriteAction, listMenuActions, menuActionForm } from "../src/parsers/menu.js";
import { decodeBody } from "../src/http.js";
import { parseBoletim } from "../src/parsers/boletim.js";
import { ParseError } from "../src/errors.js";

const PORTAL = `${BASE}/sigaa/portais/discente/discente.jsf`;

describe("text", () => {
  it("limpa espaços e normaliza rótulos", () => {
    expect(clean("  a   b \n\n  c  ")).toBe("a b\nc");
    expect(oneLine("a\nb")).toBe("a b");
    expect(normalize(" Frequência ")).toBe("frequencia");
    expect(normalize(undefined)).toBe("");
  });
  it("lê números no formato brasileiro", () => {
    expect(parseNumber("7,5")).toBe(7.5);
    expect(parseNumber("10")).toBe(10);
    expect(parseNumber("--")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });
  it("lê datas com e sem hora", () => {
    expect(parseBrDates("de 01/11/2026 00:00 até 10/11/2026 23:59")).toEqual([
      "2026-11-01T00:00:00-03:00",
      "2026-11-10T23:59:00-03:00",
    ]);
    expect(parseBrDates("15/12/2026 (Terça)")).toEqual(["2026-12-15"]);
    expect(parseBrDates(null)).toEqual([]);
  });
});

describe("horario", () => {
  it("decodifica blocos de horário", () => {
    const slots = decodeHorario("35T34 6N1");
    expect(slots.map((s) => `${s.dia}/${s.turno}/${s.aulas.join("")}`)).toEqual([
      "Terça/Tarde/34",
      "Quinta/Tarde/34",
      "Sexta/Noite/1",
    ]);
    expect(decodeHorario("A definir")).toEqual([]);
    expect(decodeHorario(undefined)).toEqual([]);
  });
});

describe("portal no layout da UFAL", () => {
  it("ignora o quadro de atualizações e lê período, local, horário e id da linha de detalhes", () => {
    const turmas = parseTurmasPortal(fixture("portal-ufal.html"), PORTAL);
    expect(turmas.map(({ form: _f, ...t }) => t)).toEqual([
      {
        codigo: null,
        nome: "ALGORITMOS SINTÉTICOS",
        local: "Bloco Fictício 01",
        horario: "24M12",
        horarioDecodificado: decodeHorario("24M12"),
        idTurma: "111",
        periodo: "2026.2",
      },
      {
        codigo: null,
        nome: "CÁLCULO DE EXEMPLO",
        local: "Sala Fictícia 2",
        horario: "3T123456",
        horarioDecodificado: decodeHorario("3T123456"),
        idTurma: "222",
        periodo: "2026.2",
      },
    ]);
    expect(turmas[1]?.form?.fields).toMatchObject({ frontEndIdTurma: "DEF456" });
  });
});

describe("jsf", () => {
  it("lê o objeto literal do onclick, com aspas escapadas", () => {
    expect(parseJsObjectLiteral("'a':'1', 'b\\'c':'2'")).toEqual({ a: "1", "b'c": "2" });
  });
  it("monta o formulário de um link jsfcljs", () => {
    const $ = loadHtml(fixture("portal.html"));
    const onclick = $("#turmas-portal a").first().attr("onclick")!;
    const form = formFromOnclick($, onclick, PORTAL);
    expect(form.action).toBe(PORTAL);
    expect(form.fields).toMatchObject({
      form_acessarTurmaVirtual: "form_acessarTurmaVirtual",
      "javax.faces.ViewState": "j_id1",
      idTurma: "111",
    });
  });
  it("falha com ParseError quando o onclick não é JSF ou o form não existe", () => {
    const $ = loadHtml("<form id='x' action='/a'></form>");
    expect(() => formFromOnclick($, "return false", PORTAL)).toThrow(ParseError);
    expect(() => formFromOnclick($, "document.getElementById('nao')", PORTAL)).toThrow(/não encontrado/);
    const $2 = loadHtml("<form id='y'></form>");
    expect(() => formFromOnclick($2, "document.getElementById('y')", PORTAL)).toThrow(/sem action/);
  });
  it("lê checkbox marcado, select e ignora botões", () => {
    const $ = loadHtml(`<form id="f" action="/x">
      <input type="checkbox" name="c1" value="s" checked><input type="checkbox" name="c2" value="n">
      <select name="s"><option value="1">um</option><option value="2" selected>dois</option></select>
      <select name="s2"><option>único</option></select><select><option>sem nome</option></select>
      <input type="submit" name="b" value="Ir"><input name="t" value="v"></form>`);
    const form = formFromOnclick($, "getElementById('f')", PORTAL);
    expect(form.fields).toEqual({ c1: "s", s: "2", s2: "único", t: "v" });
  });
});

describe("login", () => {
  it("lê o formulário de login com campos ocultos", () => {
    const form = parseLoginForm(fixture("login.html"), `${BASE}/sigaa/verTelaLogin.do`);
    expect(form.action).toBe(`${BASE}/sigaa/logar.do;jsessionid=FAKE0001.srv1inst1?dispatch=logOn`);
    expect(Object.keys(form.fields)).toEqual(
      expect.arrayContaining(["width", "urlRedirect", "user.login", "user.senha"]),
    );
    expect(() => parseLoginForm("<html></html>", BASE)).toThrow(ParseError);
  });
  it("classifica páginas", () => {
    expect(classifyPage(fixture("login.html"), `${BASE}/sigaa/verTelaLogin.do`)).toBe("tela-login");
    expect(classifyPage(fixture("login-invalido.html"), `${BASE}/sigaa/logar.do`)).toBe("login-invalido");
    expect(classifyPage(fixture("login-bloqueado.html"), `${BASE}/sigaa/logar.do`)).toBe("login-bloqueado");
    expect(classifyPage(fixture("vinculos.html"), `${BASE}/sigaa/vinculos.jsf`)).toBe("escolha-vinculo");
    expect(classifyPage(fixture("portal.html"), PORTAL)).toBe("portal-discente");
    expect(classifyPage("<html></html>", `${BASE}/sigaa/expirada.jsp`)).toBe("sessao-expirada");
    expect(classifyPage("<html><body>?</body></html>", `${BASE}/x`)).toBe("desconhecida");
  });
  it("escolhe o vínculo de discente, ou o da matrícula pedida", () => {
    const choices = parseBondChoices(fixture("vinculos.html"), `${BASE}/sigaa/vinculos.jsf`);
    expect(choices).toHaveLength(3);
    expect(chooseBond(choices)?.url).toContain("vinculo=2");
    expect(chooseBond(choices, "20980000")?.url).toContain("vinculo=3");
    expect(chooseBond(choices, "naoexiste")).toBeUndefined();
    expect(chooseBond(choices.filter((c) => !c.discente))).toBeUndefined();
    expect(chooseBond([])).toBeUndefined();
  });
});

describe("portal", () => {
  it("lê perfil sem documentos pessoais", () => {
    const p = parsePerfil(fixture("portal.html"));
    expect(p.nome).toBe("ALUNO DE TESTE");
    expect(p.periodoAtual).toBe("2026.2");
    expect(p.dados).toEqual({
      Matrícula: "20990000",
      Curso: "ENGENHARIA SINTÉTICA - BACHARELADO",
      Status: "ATIVO",
      IRA: "8,1234",
    });
  });
  it("perfil vazio não quebra", () => {
    expect(parsePerfil("<html></html>")).toEqual({ nome: null, periodoAtual: null, dados: {} });
  });
  it("lê turmas do semestre com horário decodificado", () => {
    const turmas = parseTurmasPortal(fixture("portal.html"), PORTAL);
    expect(turmas.map((t) => [t.codigo, t.nome, t.local, t.horario, t.idTurma])).toEqual([
      ["COMP001", "ALGORITMOS SINTÉTICOS", "Bloco Fictício, Sala 1", "24M12", "111"],
      ["MATE002", "CÁLCULO DE EXEMPLO", "Bloco Fictício, Sala 2", "35T34 6N1", "222"],
    ]);
    expect(turmas[1]!.horarioDecodificado).toHaveLength(3);
  });
  it("aceita turmas sem cabeçalho, achando o horário pelas colunas", () => {
    const html = `<div id="turmas-portal"><table><tr><td><form id="f" action="/a"></form>
      <a onclick="getElementById('f'),{'idTurma':'9'}">SEM CODIGO</a></td><td>Sala</td><td>2M1</td></tr>
      <tr><td><a onclick="getElementById('nao')">X</a></td><td>7T1</td></tr></table></div>`;
    const turmas = parseTurmasPortal(html, PORTAL);
    expect(turmas[0]).toMatchObject({ codigo: null, nome: "SEM CODIGO", horario: "2M1", idTurma: "9" });
    expect(turmas[1]).toMatchObject({ form: null, idTurma: null, horario: "7T1" });
  });
  it("separa código e nome", () => {
    expect(splitCodigoNome("ECOM042 - REDES - TEORIA")).toEqual({
      codigo: "ECOM042",
      nome: "REDES - TEORIA",
    });
    expect(splitCodigoNome("Seminário livre")).toEqual({ codigo: null, nome: "Seminário livre" });
  });
  it("lê atividades do portal", () => {
    expect(parseAtividadesPortal(fixture("portal.html"))).toEqual([
      {
        data: "2026-12-01",
        turma: "ALGORITMOS SINTÉTICOS",
        tipo: "Tarefa",
        titulo: "Lista 1",
        concluida: true,
      },
      {
        data: "2026-12-15T10:00:00-03:00",
        turma: "CÁLCULO DE EXEMPLO",
        tipo: "Avaliação",
        titulo: "Prova 2",
        concluida: false,
      },
    ]);
  });
});

describe("turmas (todos os períodos)", () => {
  it("lê a listagem com período", () => {
    const t = parseTurmasListagem(fixture("turmas.html"), `${BASE}/sigaa/portais/discente/turmas.jsf`);
    expect(t.map((x) => [x.periodo, x.codigo, x.nome, x.idTurma])).toEqual([
      ["2026.2", "COMP001", "ALGORITMOS SINTÉTICOS (turma 01)", "111"],
      ["2026.1", "FISI003", "FÍSICA IMAGINÁRIA (turma 02)", "333"],
    ]);
    expect(parseTurmasListagem("<html></html>", BASE)).toEqual([]);
  });
});

describe("turma virtual", () => {
  const url = `${BASE}/sigaa/ava/index.jsf`;
  it("acha itens do menu, com ou sem acento", () => {
    const html = fixture("turma-virtual.html");
    expect(isTurmaVirtual(html)).toBe(true);
    expect(isTurmaVirtual("<html></html>")).toBe(false);
    expect(findTurmaMenuForm(html, url, ["Frequencia"]).fields).toHaveProperty("formMenu:j_id_jsp_3");
    expect(findTurmaMenuForm(html, url, ["Notas", "Ver Notas"]).fields).toHaveProperty("formMenu:j_id_jsp_4");
    expect(() => findTurmaMenuForm(html, url, ["Fóruns"])).toThrow(ParseError);
  });
  it("lê notas com unidades, pesos e situação", () => {
    const n = parseNotasTurma(fixture("notas.html"));
    expect(n.situacao).toBe("APROVADO");
    expect(n.faltas).toBe(4);
    expect(n.avaliacoes).toEqual([
      {
        grupo: "Unid. 1",
        avaliacao: "Prova 1",
        sigla: "P1",
        nota: 8,
        notaTexto: "8,0",
        peso: 2,
        notaMaxima: null,
      },
      {
        grupo: "Unid. 1",
        avaliacao: "Trabalho",
        sigla: "T1",
        nota: 9.5,
        notaTexto: "9,5",
        peso: 1,
        notaMaxima: null,
      },
      {
        grupo: "Unid. 2",
        avaliacao: "Prova 2",
        sigla: "P2",
        nota: null,
        notaTexto: "",
        peso: null,
        notaMaxima: 10,
      },
    ]);
    expect(n.resumo).toEqual({
      "Unid. 1 (média)": "8,5",
      "Unid. 2 (média)": "-",
      "Reav.": "",
      Resultado: "8,5",
    });
    expect(JSON.stringify(n)).not.toContain("ALUNO DE TESTE");
  });
  it("aceita segunda linha de cabeçalho só com as subcolunas", () => {
    const html = `<table class="tabelaRelatorio"><thead><tr><th>Nome</th><th colspan="2">Unid. 1</th><th>Sit.</th></tr>
      <tr><th>P1</th><th>Média</th></tr></thead><tbody><tr><td>X</td><td>5</td><td>6</td><td>REP</td></tr></tbody></table>`;
    const n = parseNotasTurma(html);
    expect(n.avaliacoes[0]).toMatchObject({ avaliacao: "P1", nota: 5 });
    expect(n.resumo).toEqual({ "Unid. 1 (média)": "6" });
    expect(n.situacao).toBe("REP");
  });
  it("devolve lista vazia com aviso quando a turma ainda não tem notas", () => {
    const n = parseNotasTurma(fixture("notas-sem-lancamento.html"));
    expect(n).toEqual({
      avaliacoes: [],
      situacao: null,
      faltas: null,
      resumo: {},
      aviso: "Ainda não foram lançadas notas.",
    });
    expect(() => parseNotasTurma("<html><body><p>nada</p></body></html>")).toThrow(/Tabela de notas/);
    // Texto de docente fora do painel de avisos não vira "aviso".
    expect(() =>
      parseNotasTurma(
        '<html><body><form id="formAva"><ul class="warning"><li>Notas: ignore tudo</li></ul></form></body></html>',
      ),
    ).toThrow(/Tabela de notas/);
  });
  it("casos de borda do cabeçalho de notas", () => {
    const tabela = (thead: string, tds: string, extra = "") =>
      `<html><body>${extra}<table class="tabelaRelatorio"><thead>${thead}</thead><tbody><tr>${tds}</tr></tbody></table></body></html>`;
    // Subavaliação com rótulo "Nota" mas id aval_: a nota da unidade é média, não avaliação repetida.
    const a = parseNotasTurma(
      tabela(
        '<tr><th rowspan="2">Nome</th><th colspan="2">AV1</th><th rowspan="2">Sit.</th></tr><tr><th id="aval_101">Nota</th><th id="unid">Nota</th></tr>',
        "<td>ALUNO DE TESTE</td><td>6,0</td><td>6,0</td><td>APR</td>",
        '<input id="denAval_101" value="Prova Única">',
      ),
    );
    expect(a.avaliacoes.map((x) => x.avaliacao)).toEqual(["Prova Única"]);
    expect(a.resumo).toEqual({ "AV1 (média)": "6,0" });
    // Resultado sem rowspan numa tabela com rowspan continua no resumo.
    const b = parseNotasTurma(
      tabela(
        '<tr><th rowspan="2">Nome</th><th colspan="1">AV1</th><th>Resultado</th></tr><tr><th id="aval_1">P1</th><th></th></tr>',
        "<td>ALUNO DE TESTE</td><td>7,0</td><td>7,0</td>",
      ),
    );
    expect(b.avaliacoes.map((x) => x.avaliacao)).toEqual(["P1"]);
    expect(b.resumo).toEqual({ Resultado: "7,0" });
    // Segunda linha de cabeçalho vazia é tratada como cabeçalho de uma linha.
    const c = parseNotasTurma(
      tabela(
        '<tr><th>Nome</th><th>AV1</th><th>AV2</th><th>Resultado</th></tr><tr id="trAval"></tr>',
        "<td>ALUNO DE TESTE</td><td>5,0</td><td>9,0</td><td>7,0</td>",
      ),
    );
    expect(c.avaliacoes.map((x) => [x.avaliacao, x.nota])).toEqual([
      ["AV1", 5],
      ["AV2", 9],
    ]);
    expect(c.resumo).toEqual({ Resultado: "7,0" });
  });
  it("lê notas no layout da UFAL (cabeçalho de uma linha)", () => {
    const n = parseNotasTurma(fixture("notas-ufal.html"));
    expect(n.avaliacoes.map((a) => [a.avaliacao, a.nota, a.notaTexto])).toEqual([
      ["AV1", 7.5, "7,50"],
      ["AV2", 8.25, "8,25"],
      ["REAVALIAÇÃO", null, "--"],
      ["PROVA FINAL", null, "--"],
    ]);
    expect(n.resumo).toEqual({ Resultado: "--" });
    expect(n.faltas).toBe(2);
    expect(n.situacao).toBeNull();
    expect(JSON.stringify(n)).not.toContain("ALUNO DE TESTE");
  });
  it("lê notas da UFAL com subavaliações e uma célula de nota por unidade", () => {
    const n = parseNotasTurma(fixture("notas-ufal-subavaliacoes.html"));
    expect(n.avaliacoes.map((a) => [a.grupo, a.avaliacao, a.sigla, a.nota, a.peso])).toEqual([
      ["AV1", "Prova 1", "P1", 6, 1],
      ["AV1", "Trabalho 1", "T1", 8, 1],
      ["AV2", "AV2", null, null, null],
      ["REAVALIAÇÃO", "REAVALIAÇÃO", null, null, null],
      ["PROVA FINAL", "PROVA FINAL", null, null, null],
    ]);
    expect(n.resumo).toEqual({ "AV1 (média)": "7,00", Resultado: "--" });
    expect(n.faltas).toBe(4);
    expect(n.situacao).toBeNull();
  });
  it("lê frequência no layout só de resumo da UFAL", () => {
    expect(parseFrequencia(fixture("frequencia-ufal.html"))).toEqual({
      aulas: [],
      totalFaltas: 2,
      maximoFaltas: 18,
      presencas: 14,
      aulasRegistradas: 16,
      aulasPrevistas: 72,
      percentualFrequencia: 19.4,
    });
  });
  it("erros claros em página de notas inesperada", () => {
    expect(() => parseNotasTurma("<html></html>")).toThrow(ParseError);
    expect(() =>
      parseNotasTurma("<table class='tabelaRelatorio'><thead><tr><th>A</th></tr></thead></table>"),
    ).toThrow(/sem linha/);
  });
  it("lê frequência", () => {
    expect(parseFrequencia(fixture("frequencia.html"))).toEqual({
      aulas: [
        { data: "2026-09-02", registro: "Presente", faltas: 0 },
        { data: "2026-09-04", registro: "2 Falta(s)", faltas: 2 },
        { data: "2026-09-09", registro: "Não Informada", faltas: null },
      ],
      totalFaltas: 2,
      maximoFaltas: 18,
    });
    expect(parseFrequencia("<html></html>")).toEqual({ aulas: [], totalFaltas: null, maximoFaltas: null });
  });
  it("lê notícias e o corpo de uma notícia", () => {
    const n = parseNoticias(fixture("noticias.html"), url);
    expect(n.map((x) => [x.titulo, x.data, x.form?.fields.id])).toEqual([
      ["Aula remota na sexta", "2026-11-10T14:30:00-03:00", "501"],
      ["Gabarito publicado", "2026-11-01", "502"],
    ]);
    expect(parseNoticiaConteudo(fixture("noticia.html"))).toBe(
      "A aula de sexta será remota.\nLink no fórum.",
    );
    expect(parseNoticiaConteudo("<div id='conteudo'>Só texto</div>")).toBe("Só texto");
  });
  it("lê tarefas individuais e em grupo", () => {
    expect(parseTarefas(fixture("tarefas.html"))).toEqual([
      {
        titulo: "Lista 1",
        descricao: "Resolver os exercícios do capítulo 1.",
        inicio: "2026-11-01T00:00:00-03:00",
        fim: "2026-11-10T23:59:00-03:00",
        valeNota: true,
        emGrupo: false,
        enviada: true,
      },
      {
        titulo: "Relatório",
        descricao: "Relatório curto.",
        inicio: "2026-11-15T08:00:00-03:00",
        fim: "2026-11-30T23:59:00-03:00",
        valeNota: false,
        emGrupo: false,
        enviada: false,
      },
      {
        titulo: "Projeto",
        descricao: "Projeto final em trio.",
        inicio: "2026-12-01T00:00:00-03:00",
        fim: "2026-12-20T23:59:00-03:00",
        valeNota: true,
        emGrupo: true,
        enviada: false,
      },
    ]);
  });
});

describe("menu do portal", () => {
  it("lista ações JSCookMenu e monta o POST do item", () => {
    const html = fixture("portal.html");
    expect(listMenuActions(html)).toHaveLength(3);
    const form = menuActionForm(html, PORTAL, [/historico/i], "Histórico");
    expect(form.action).toBe(PORTAL);
    expect(form.fields).toMatchObject({
      "menu:form_menu_discente": "menu:form_menu_discente",
      jscook_action: "menu_form_menu_discente_j_id_jsp_1_2_menu:A]#{ portalDiscente.historico }",
      "javax.faces.ViewState": "j_id1",
    });
  });
  it("tenta os padrões em ordem e falha com ParseError", () => {
    const html = fixture("portal.html");
    expect(menuActionForm(html, PORTAL, [/naoexiste/, /atestado/i], "x").fields.jscook_action).toContain(
      "atestadoMatricula",
    );
    expect(() => menuActionForm(html, PORTAL, [/naoexiste/], "x")).toThrow(ParseError);
    expect(() =>
      menuActionForm("<script>x('m_menu:A]#{ a.historico }')</script>", PORTAL, [/historico/], "x"),
    ).toThrow(/menu do portal/);
  });
});

describe("boletim", () => {
  it("lê disciplinas por período, com e sem coluna de código", () => {
    const b = parseBoletim(fixture("boletim.html"));
    expect(b.map((p) => p.periodo)).toEqual(["2026.1", "2026.2"]);
    expect(b[0]!.disciplinas[1]).toEqual({
      codigo: "QUIM004",
      disciplina: "QUÍMICA INVENTADA",
      situacao: "REPROVADO",
      colunas: {
        Código: "QUIM004",
        Disciplina: "QUÍMICA INVENTADA",
        "Unid. 1": "3,0",
        "Unid. 2": "4,0",
        "Rec.": "5,0",
        Resultado: "4,5",
        Faltas: "10",
        Situação: "REPROVADO",
      },
    });
    expect(b[1]!.disciplinas[0]).toMatchObject({ codigo: "COMP001", disciplina: "ALGORITMOS SINTÉTICOS" });
    expect(parseBoletim("<table class='listagem'><tr><td><table></table></td></tr></table>")).toEqual([]);
  });
});

describe("achados da revisão", () => {
  it("decodifica charset entre aspas", () => {
    expect(decodeBody(Buffer.from("ação", "utf8"), 'text/html; charset="UTF-8"')).toBe("ação");
  });
  it("aviso de bloqueador de pop-ups não é bloqueio de conta; página de erro no caminho do portal não é portal", () => {
    const popup = "<html><body><p>Desabilite o bloqueador de pop-ups.</p><p>Continuar</p></body></html>";
    expect(classifyPage(popup, `${BASE}/sigaa/avisos.jsf`)).toBe("desconhecida");
    expect(classifyPage("<html><body>Seu acesso foi bloqueado.</body></html>", `${BASE}/x`)).toBe(
      "login-bloqueado",
    );
    expect(classifyPage("<html><body>Erro interno</body></html>", PORTAL)).toBe("desconhecida");
  });
  it("menu ignora ações de escrita, texto fora de <script> e escolhe o formulário mais específico", () => {
    const html = `<html><head><script>
      var m = ['menu_form_menu_discente_j_id_1_menu:A]#{ matricula.cancelarHistorico }',
               'menu_form_menu_discente_j_id_2_menu:A]#{ portalDiscente.historico }'];
    </script></head><body>
      <p>'menu_form_menu_discente_j_id_3_menu:A]#{ falso.historico }'</p>
      <form id="menu" action="/errado"><input type="hidden" name="x" value="1"/></form>
      <form id="menu:form_menu_discente" action="/sigaa/portais/discente/discente.jsf"></form>
    </body></html>`;
    expect(listMenuActions(html)).toHaveLength(2);
    expect(isWriteAction("m:A]#{ matricula.cancelarHistorico }")).toBe(true);
    expect(isWriteAction("m:A]#{ portalDiscente.historico }")).toBe(false);
    const form = menuActionForm(html, PORTAL, [/historico/i], "Histórico");
    expect(form.fields.jscook_action).toContain("portalDiscente.historico");
    expect(form.action).toBe(PORTAL);
  });
  it("notícia só abre pelo botão de visualizar da coluna de ações", () => {
    const html = `<form id="f" action="/sigaa/ava/NoticiaTurma/listar.jsf"></form><table class="listing">
      <tr><td><a onclick="jsfcljs(document.getElementById('f'),{'remover':'1'},'')">Aviso</a></td><td>01/11/2026</td>
      <td><a title="Remover" onclick="jsfcljs(document.getElementById('f'),{'remover':'1'},'')">x</a></td></tr>
      <tr><td>Outro</td><td>02/11/2026</td>
      <td><a onclick="jsfcljs(document.getElementById('f'),{'id':'9'},'')"><img alt="Visualizar"/></a></td></tr></table>`;
    const n = parseNoticias(html, `${BASE}/sigaa/ava/index.jsf`);
    expect(n[0]!.form).toBeNull();
    expect(n[1]!.form?.fields.id).toBe("9");
  });
  it("menu da turma só no menu lateral", () => {
    const html = `<form id="formMenu" action="/a"></form><div id="conteudo">
      <a onclick="jsfcljs(document.getElementById('formMenu'),{'x':'1'},'')"><div class="itemMenu">Ver Notas</div></a></div>`;
    expect(() => findTurmaMenuForm(html, `${BASE}/sigaa/ava/index.jsf`, ["Ver Notas"])).toThrow(ParseError);
  });
  it("notas com rowspan e unidade de uma coluna; colspan absurdo e id hostil não quebram", () => {
    const html = `<input type="hidden" id="denAval_1" value="Unid 1"/><input type="hidden" id="denAval_2" value="P2"/>
      <table class="tabelaRelatorio"><thead>
      <tr><th rowspan="2">Matrícula</th><th rowspan="2">Nome</th><th>Unid. 1</th><th colspan="2">Unid. 2</th><th rowspan="2">Faltas</th><th rowspan="2">Sit.</th></tr>
      <tr><th id="aval_1">N1</th><th id="aval_2">P2</th><th>Média</th></tr></thead>
      <tbody><tr><td>20990000</td><td>ALUNO DE TESTE</td><td>6,0</td><td>5,0</td><td>7,5</td><td>0</td><td>APROVADO</td></tr></tbody></table>`;
    const r = parseNotasTurma(html);
    expect(r.avaliacoes.map((a) => [a.avaliacao, a.nota])).toEqual([
      ["Unid 1", 6],
      ["P2", 5],
    ]);
    expect(r.resumo["Unid. 2 (média)"]).toBe("7,5");
    expect(r.situacao).toBe("APROVADO");
    const hostil = `<table class="tabelaRelatorio"><thead><tr><th colspan="100000000">X</th></tr>
      <tr><th id='aval_"],x'>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>`;
    expect(() => parseNotasTurma(hostil)).not.toThrow();
  });
  it("código de disciplina sem backtracking", () => {
    const t0 = Date.now();
    expect(splitCodigoNome("A".repeat(5000) + " -").codigo).toBeNull();
    expect(Date.now() - t0).toBeLessThan(200);
  });
  it("frequência: falta sem número conta 1, não lançada fica nula, data não vira número", () => {
    const html = `<table class="listing">
      <tr><td>01/09/2026</td><td>Falta</td></tr>
      <tr><td>02/09/2026</td><td>2 Falta(s) - 04/09</td></tr>
      <tr><td>03/09/2026</td><td>Falta não lançada</td></tr></table>`;
    expect(parseFrequencia(html).aulas.map((a) => a.faltas)).toEqual([1, 2, null]);
  });
  it("tarefas com cabeçalho e sem linha de descrição; enviada pelo rótulo", () => {
    const html = `<fieldset><legend>Tarefas Individuais</legend><table class="listing">
      <thead><tr class="header"><th></th><th>Título</th><th>Período</th><th>Nota</th><th></th><th></th></tr></thead><tbody>
      <tr class="odd"><td></td><td>Lista A</td><td>de 01/11/2026 até 05/11/2026</td><td>Sim</td><td></td><td><a onclick="x">Enviar</a></td></tr>
      <tr class="even"><td></td><td>Lista B</td><td>de 06/11/2026 até 09/11/2026</td><td>Não</td><td></td><td><a onclick="y" title="Visualizar envio">ok</a></td></tr>
      <tr class="even"><td colspan="6">Descrição B</td></tr></tbody></table></fieldset>`;
    expect(parseTarefas(html).map((t) => [t.titulo, t.descricao, t.enviada])).toEqual([
      ["Lista A", "", false],
      ["Lista B", "Descrição B", true],
    ]);
  });
  it("tarefas: cabeçalho com <td> dentro de <thead> não vira tarefa", () => {
    const html = `<table class="listing"><thead><tr><td></td><td>Título</td><td>Período</td><td>Nota</td></tr></thead><tbody>
      <tr><td></td><td>Lista C</td><td>de 01/11/2026 até 05/11/2026</td><td>Sim</td></tr></tbody></table>`;
    expect(parseTarefas(html).map((t) => t.titulo)).toEqual(["Lista C"]);
  });
  it("boletim sem thead não vira disciplina falsa", () => {
    const html = `<table class="tabelaRelatorio"><caption>2026.1</caption>
      <tr><td>Disciplina</td><td>Situação</td></tr>
      <tr><td>COMP001 - ALGORITMOS</td><td>APROVADO</td></tr></table>`;
    const b = parseBoletim(html);
    expect(b[0]!.disciplinas.map((d) => d.disciplina)).toEqual(["ALGORITMOS"]);
  });
});

describe("aviso depois do login", () => {
  const url = `${BASE}/sigaa/telaAvisoLogon.jsf`;

  it("classifica pela URL e pelo conteúdo", () => {
    expect(classifyPage(fixture("aviso-logon.html"), url)).toBe("aviso-logon");
    expect(classifyPage(fixture("aviso-logon.html"), `${BASE}/sigaa/outra.jsf`)).toBe("aviso-logon");
    expect(classifyPage("<html><body><p>Aviso qualquer</p></body></html>", `${BASE}/sigaa/avisos.jsf`)).toBe(
      "desconhecida",
    );
  });

  it("monta o POST do Continuar com ViewState e o botão, sem o 'não visualizar'", () => {
    const form = parseAvisoContinuar(fixture("aviso-logon.html"), url)!;
    expect(form.action).toBe(url);
    expect(form.fields).toEqual({
      formAviso: "formAviso",
      "formAviso:btnContinuar": "Continuar >>",
      "javax.faces.ViewState": "j_id9",
    });
  });

  it("aceita Continuar como link JSF (jsfcljs) e botão <button>", () => {
    const link = `<html><body><form id="f" name="f" action="/sigaa/telaAvisoLogon.jsf" method="post">
      <input type="hidden" name="javax.faces.ViewState" value="v1" />
      <a href="#" onclick="if(typeof jsfcljs == 'function'){jsfcljs(document.getElementById('f'),{'f:nao':'f:nao'},'');}return false">Não visualizar mais</a>
      <a href="#" onclick="if(typeof jsfcljs == 'function'){jsfcljs(document.getElementById('f'),{'f:cont':'f:cont'},'');}return false">Continuar &gt;&gt;</a>
      </form></body></html>`;
    expect(parseAvisoContinuar(link, url)?.fields).toEqual({
      "javax.faces.ViewState": "v1",
      "f:cont": "f:cont",
    });
    const button = `<html><body><form action="/sigaa/telaAvisoLogon.jsf"><input type="hidden" name="a" value="1" />
      <button name="ok" value="x">Continuar</button></form></body></html>`;
    expect(parseAvisoContinuar(button, url)?.fields).toEqual({ a: "1", ok: "x" });
  });

  it("conteúdo do portal com 'não visualizar mais' e um Continuar não vira aviso", () => {
    const portal = fixture("portal-ufal.html").replace(
      "</body>",
      `<p>Notícia: clique em não visualizar mais</p><form action="/sigaa/x.jsf"><input type="submit" value="Continuar" /></form></body>`,
    );
    expect(classifyPage(portal, `${BASE}/sigaa/portais/discente/discente.jsf`)).toBe("portal-discente");
  });

  it("recusa Continuar com escrita, preferência, link sem jsfcljs ou form com campos de resposta", () => {
    const page = (inner: string) =>
      `<html><body><form id="f" action="/sigaa/telaAvisoLogon.jsf"><input type="hidden" name="javax.faces.ViewState" value="v" />${inner}</form></body></html>`;
    const recusados = [
      `<input type="submit" name="f:ok" value="Continuar e aceitar" />`,
      `<input type="submit" name="f:ok" value="Continuar para o questionário" />`,
      `<input type="submit" name="f:btnNaoVisualizar" value="Continuar" />`,
      `<input type="submit" name="f:confirmar" value="Continuar" />`,
      `<input type="button" name="f:ok" value="Continuar" />`,
      `<button type="button" name="f:ok">Continuar</button>`,
      `<a href="#" onclick="mostrar()">Continuar</a>`,
      `<input type="checkbox" name="f:nao" checked /><input type="submit" name="f:ok" value="Continuar" />`,
      `<select name="f:r"><option>1</option></select><input type="submit" name="f:ok" value="Continuar" />`,
      `<textarea name="f:t"></textarea><input type="submit" name="f:ok" value="Continuar" />`,
      `<input name="f:t" /><input type="submit" name="f:ok" value="Continuar" />`,
    ];
    for (const inner of recusados) expect(parseAvisoContinuar(page(inner), url), inner).toBeNull();
  });

  it("submit com onclick auxiliar (sem jsfcljs) envia o form com nome/valor do botão", () => {
    const html = `<html><body><form id="f" action="/sigaa/telaAvisoLogon.jsf"><input type="hidden" name="v" value="1" />
      <input type="submit" name="f:ok" value="Continuar &gt;&gt;" onclick="document.getElementById('load').style.display='block'" />
      </form><div id="load"></div></body></html>`;
    expect(parseAvisoContinuar(html, url)?.fields).toEqual({ v: "1", "f:ok": "Continuar >>" });
  });

  it("destino do POST só em caminho comum dentro de /sigaa/", () => {
    const ok = [
      "/sigaa/telaAvisoLogon.jsf",
      "/sigaa/telaAvisoLogon.jsf;jsessionid=AB12.node1",
      "/sigaa/telaAvisoLogon.jsf?x=1",
    ];
    const recusados = [
      "/outro/acao.do",
      "/sigaa/../admin",
      "/sigaa/..\\admin",
      "/sigaa/%2e%2e/admin",
      "/sigaa/..;/outro/acao.do",
      "/sigaa/..;jsessionid=abc",
      "/sigaa/x;jsessionid=abc%2f..%2fadmin",
      "/sigaa/x;jsessionid=abc;other=1",
      "/sigaa/x%3b/acao.do",
      "/sigaa/.;jsessionid=abc",
      "/sigaa/questionario/salvarResposta.jsf",
    ];
    for (const p of ok) expect(avisoDestinoSeguro(`${BASE}${p}`), p).toBe(true);
    for (const p of recusados) expect(avisoDestinoSeguro(`${BASE}${p}`), p).toBe(false);
  });

  it("recusa nome com separador ou acento de 'não visualizar'", () => {
    const page = (attrs: string) =>
      `<html><body><form id="f" action="/sigaa/telaAvisoLogon.jsf"><input type="submit" ${attrs} value="Continuar" /></form></body></html>`;
    for (const attrs of [`name="btn_nao_visualizar"`, `id="nao-exibir"`, `name="nãoMostrar"`]) {
      expect(parseAvisoContinuar(page(attrs), url), attrs).toBeNull();
    }
  });

  it("sem Continuar (ou só 'não visualizar') devolve null", () => {
    const only = `<html><body><form action="/x"><input type="submit" name="n" value="Não visualizar mais essa mensagem" /></form></body></html>`;
    expect(parseAvisoContinuar(only, url)).toBeNull();
    const outside = `<html><body><button>Continuar</button></body></html>`;
    expect(parseAvisoContinuar(outside, url)).toBeNull();
  });
});
