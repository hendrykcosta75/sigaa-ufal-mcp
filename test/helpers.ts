import { readFileSync } from "node:fs";
import { join } from "node:path";

export const BASE = "https://sigaa.exemplo.invalid";

export function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
}

export interface FakeOptions {
  username?: string;
  password?: string;
  /** Resposta do POST de login quando a senha confere (padrão: portal). */
  afterLogin?:
    | "portal"
    | "vinculos"
    | "bloqueado"
    | "estranha"
    | "aviso"
    | "aviso-sempre"
    | "aviso-ciente"
    | "aviso-desvio";
  /** Action do form no fake "aviso-desvio" (padrão: /sigaa/..;/outro/acao.do). */
  avisoAction?: string;
  /** Faz o portal responder como sessão expirada na próxima chamada autenticada. */
  expireNext?: () => boolean;
  /** Expira a sessão numa requisição específica (ex.: no POST que abre a turma). */
  expireOn?: (req: { method: string; path: string; body: Record<string, string> }) => boolean;
  /** HTML do portal do discente (padrão: fixture portal.html). */
  portal?: string;
}

/** SIGAA falso: responde às rotas usadas pelo conector com as fixtures, em ISO-8859-1. */
export function fakeSigaa(opts: FakeOptions = {}) {
  const user = opts.username ?? "aluno";
  const pass = opts.password ?? "senha-certa";
  const log: { method: string; path: string; body: Record<string, string> }[] = [];
  let sessions = 0;
  const live = new Set<string>();

  const html = (body: string, status = 200, extra: Record<string, string> = {}) => {
    const headers = new Headers({ "content-type": "text/html;charset=ISO-8859-1", ...extra });
    return new Response(Buffer.from(body, "latin1"), { status, headers });
  };
  const redirect = (to: string, cookie?: string) => {
    const headers = new Headers({ location: to });
    if (cookie) headers.append("set-cookie", cookie);
    return new Response(null, { status: 302, headers });
  };

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    const cookie = String((init?.headers as Record<string, string> | undefined)?.Cookie ?? "");
    const sid = cookie.match(/JSESSIONID=([^;]+)/)?.[1] ?? "";
    log.push({ method, path: url.pathname, body });
    const authed = live.has(sid);

    if (url.pathname === "/sigaa/verTelaLogin.do") {
      return html(fixture("login.html"), 200, { "set-cookie": "JSESSIONID=anon; Path=/; Secure" });
    }
    if (url.pathname.startsWith("/sigaa/logar.do")) {
      if (body["user.login"] !== user || body["user.senha"] !== pass)
        return html(fixture("login-invalido.html"));
      const id = `s${++sessions}`;
      live.add(id);
      const after = opts.afterLogin ?? "portal";
      if (after === "vinculos") return redirect("/sigaa/vinculos.jsf", `JSESSIONID=${id}; Path=/`);
      if (after === "bloqueado") return html(fixture("login-bloqueado.html"));
      if (after.startsWith("aviso")) {
        return redirect("/sigaa/telaAvisoLogon.jsf", `JSESSIONID=${id}; Path=/`);
      }
      if (after === "estranha") {
        live.delete(id);
        return redirect("/sigaa/avisos.jsf", `JSESSIONID=${id}; Path=/`);
      }
      return redirect("/sigaa/portais/discente/discente.jsf", `JSESSIONID=${id}; Path=/`);
    }
    if (url.pathname === "/sigaa/vinculos.jsf") return html(fixture("vinculos.html"));
    if (url.pathname === "/sigaa/escolhaVinculo.do") return redirect("/sigaa/portais/discente/discente.jsf");
    if (url.pathname === "/sigaa/telaAvisoLogon.jsf") {
      // Continuar com o ViewState libera o portal; "aviso-sempre" devolve o aviso de novo.
      const continuar = method === "POST" && body["formAviso:btnContinuar"] && body["javax.faces.ViewState"];
      if (continuar && opts.afterLogin !== "aviso-sempre")
        return redirect("/sigaa/portais/discente/discente.jsf");
      if (opts.afterLogin === "aviso-desvio") {
        return html(`<html><body><form action="${opts.avisoAction ?? "/sigaa/..;/outro/acao.do"}" method="post">
          <input type="submit" name="f:ok" value="Continuar" /></form></body></html>`);
      }
      if (opts.afterLogin === "aviso-ciente") {
        return html(`<html><body><form action="/sigaa/telaAvisoLogon.jsf" method="post">
          <p>Comunicado</p><input type="submit" name="f:ciente" value="Ciente" /></form></body></html>`);
      }
      return html(fixture("aviso-logon.html"));
    }
    if (url.pathname === "/sigaa/avisos.jsf") return html("<html><body><p>Aviso qualquer</p></body></html>");
    if (url.pathname === "/sigaa/expirada.jsp") return html("<html><body>Sua sessão expirou</body></html>");

    if (!authed || opts.expireNext?.() || opts.expireOn?.({ method, path: url.pathname, body })) {
      live.delete(sid);
      return redirect("/sigaa/expirada.jsp");
    }

    if (url.pathname === "/sigaa/portais/discente/discente.jsf" && opts.afterLogin === "aviso-sempre") {
      return redirect("/sigaa/telaAvisoLogon.jsf");
    }
    if (url.pathname === "/sigaa/portais/discente/discente.jsf") {
      if (method === "GET") return html(opts.portal ?? fixture("portal.html"));
      if (body.idTurma || body.frontEndIdTurma) return html(fixture("turma-virtual.html"));
      const action = body.jscook_action ?? "";
      if (action.includes("relatorioNotasAluno")) return html(fixture("boletim.html"));
      if (action.includes("historico")) {
        return new Response(Buffer.from("%PDF-1.4 falso"), {
          headers: { "content-type": "application/pdf" },
        });
      }
      if (action.includes("atestadoMatricula"))
        return html(
          '<html><head><link href="/sigaa/css/atestado_matricula.css"></head><body><div id="relatorio"><h3>Atestado de Matr&iacute;cula</h3></div></body></html>',
        );
      return html("<html><body>Comportamento Inesperado!</body></html>");
    }
    if (url.pathname === "/sigaa/portais/discente/turmas.jsf") return html(fixture("turmas.html"));
    if (url.pathname === "/sigaa/ava/index.jsf") {
      if (body["formMenu:j_id_jsp_4"]) return html(fixture("notas.html"));
      if (body["formMenu:j_id_jsp_3"]) return html(fixture("frequencia.html"));
      if (body["formMenu:j_id_jsp_2"]) return html(fixture("noticias.html"));
      if (body["formMenu:j_id_jsp_5"]) return html(fixture("tarefas.html"));
    }
    if (url.pathname === "/sigaa/ava/NoticiaTurma/listar.jsf") {
      return html(
        fixture("noticia.html").replace("Link no fórum.", `Link no fórum. Notícia ${body.id ?? "?"}.`),
      );
    }
    return html("<html><body>404</body></html>", 404);
  }) as typeof fetch;

  return { fetchImpl, log, logins: () => log.filter((l) => l.path.startsWith("/sigaa/logar.do")).length };
}
