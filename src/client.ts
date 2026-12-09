/**
 * Operações de leitura do SIGAA (camada que junta HTTP, sessão e parsers).
 * Nenhuma operação aqui altera dados no SIGAA: só abrimos páginas de consulta.
 * Sem APIs do Node: o mesmo código roda no conector local e no app do Executor.
 */
import { SigaaHttp, decodeLatin1, type HttpResponse } from "./http.js";
import { PORTAL_PATH, SigaaSession, type Credentials, type SessionStore } from "./session.js";
import { classifyPage } from "./parsers/login.js";
import { parseAtividadesPortal, parsePerfil, parseTurmasPortal, type TurmaResumo } from "./parsers/portal.js";
import { parseTurmasListagem } from "./parsers/turmas.js";
import {
  findTurmaMenuForm,
  isTurmaVirtual,
  parseFrequencia,
  parseNoticiaConteudo,
  parseNoticias,
  parseNotasTurma,
  parseTarefas,
} from "./parsers/turma-virtual.js";
import { menuActionForm } from "./parsers/menu.js";
import { parseBoletim } from "./parsers/boletim.js";
import { normalize } from "./parsers/text.js";
import { ParseError, SessionExpiredError, SigaaError } from "./errors.js";
import { loadHtml, type JsfForm } from "./parsers/jsf.js";

export type TurmaPublica = Omit<TurmaResumo, "form">;

const strip = <T extends { form: unknown }>({ form: _form, ...rest }: T): Omit<T, "form"> => rest;

/** Documento emitido, como devolvido por quem guarda o arquivo (`saveDocument`). */
export interface Documento {
  arquivo: string;
  tipo: string;
  bytes: number;
  /** Conteúdo em base64, quando quem guarda prefere devolver o arquivo em vez de salvar. */
  base64?: string;
}

export interface DocumentoBruto {
  /** Nome sugerido, sem extensão (ex.: historico-2026-12-09). */
  nome: string;
  ext: "pdf" | "html";
  tipo: string;
  body: Uint8Array;
}

export interface SigaaClientConfig {
  baseUrl: string;
  credentials: Credentials;
  store: SessionStore;
  saveDocument: (doc: DocumentoBruto) => Promise<Documento>;
  maxLoginsPerHour: number;
  minIntervalMs: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Cliente de leitura do SIGAA, sem nada específico do Node (roda também no Executor). */
export class SigaaClient {
  readonly http: SigaaHttp;
  readonly session: SigaaSession;

  constructor(private readonly config: SigaaClientConfig) {
    this.http = new SigaaHttp({
      baseUrl: config.baseUrl,
      userAgent: config.userAgent,
      minIntervalMs: config.minIntervalMs,
      fetchImpl: config.fetchImpl,
      sleep: config.sleep,
      now: config.now,
    });
    this.session = new SigaaSession(this.http, config.credentials, {
      store: config.store,
      maxLoginsPerHour: config.maxLoginsPerHour,
      now: config.now,
    });
  }

  /**
   * Roda uma navegação com exclusividade. Se a sessão expirar no meio, refaz o login uma vez
   * (sujeito aos limites da sessão) e repete.
   */
  private run<T>(fn: (portal: HttpResponse) => Promise<T>): Promise<T> {
    return this.http.exclusive(async () => {
      const loginsBefore = this.session.loginCount;
      const portal = await this.session.ensure();
      try {
        return await fn(portal);
      } catch (e) {
        if (!(e instanceof SessionExpiredError)) throw e;
        // Já houve login nesta chamada: não faz outro (evita bloqueio por tentativas).
        if (this.session.loginCount !== loginsBefore) throw e;
        await this.session.invalidate();
        return fn(await this.session.ensure());
      }
    });
  }

  private check(page: HttpResponse): HttpResponse {
    const kind = classifyPage(page.text || "<html></html>", page.url);
    if (kind === "sessao-expirada" || kind === "tela-login") throw new SessionExpiredError();
    if (normalize(page.text).includes("comportamento inesperado")) {
      throw new SigaaError("O SIGAA respondeu 'Comportamento Inesperado'. Tente de novo em instantes.");
    }
    return page;
  }

  private async submit(form: JsfForm, referer: string): Promise<HttpResponse> {
    return this.check(await this.http.post(form.action, form.fields, referer));
  }

  status() {
    return this.session.status();
  }

  perfil() {
    return this.run(async (portal) => parsePerfil(portal.text));
  }

  turmas(todosPeriodos = false): Promise<TurmaPublica[]> {
    return this.run(async (portal) => {
      if (!todosPeriodos) return parseTurmasPortal(portal.text, portal.url).map(strip);
      const page = this.check(await this.http.get("/sigaa/portais/discente/turmas.jsf", portal.url));
      return parseTurmasListagem(page.text, page.url).map(strip);
    });
  }

  atividades() {
    return this.run(async (portal) => parseAtividadesPortal(portal.text));
  }

  /** Abre a turma virtual e, se pedido, um item do menu lateral. */
  private async abrirTurma(portal: HttpResponse, turma: string, menu?: string[]): Promise<HttpResponse> {
    const turmas = parseTurmasPortal(portal.text, portal.url);
    const alvo = resolveTurma(turmas, turma);
    // Só abre o link se ele for mesmo de turma virtual: nunca outro botão da linha.
    const ehTurma =
      !!alvo.form &&
      (!!alvo.form.fields["idTurma"] ||
        Object.keys(alvo.form.fields).some((k) => /^form_acessarTurmaVirtual/.test(k)));
    if (!alvo.form || !ehTurma) {
      throw new SigaaError(`A turma "${alvo.nome}" não tem link de turma virtual no portal.`);
    }
    let page = await this.submit(alvo.form, portal.url);
    if (!isTurmaVirtual(page.text)) throw new SigaaError("O SIGAA não abriu a turma virtual.");
    if (menu) page = await this.submit(findTurmaMenuForm(page.text, page.url, menu), page.url);
    return page;
  }

  notasTurma(turma: string) {
    return this.run(async (portal) =>
      parseNotasTurma((await this.abrirTurma(portal, turma, ["Ver Notas", "Notas"])).text),
    );
  }

  frequencia(turma: string) {
    return this.run(async (portal) =>
      parseFrequencia((await this.abrirTurma(portal, turma, ["Frequência", "Frequencia"])).text),
    );
  }

  avisos(turma: string, conteudo = false, limite = 5) {
    return this.run(async (portal) => {
      const page = await this.abrirTurma(portal, turma, ["Notícias", "Noticias"]);
      const noticias = parseNoticias(page.text, page.url);
      const out: { titulo: string; data: string | null; conteudo?: string }[] = noticias.map(strip);
      if (!conteudo) return out;
      for (let i = 0; i < Math.min(limite, noticias.length); i++) {
        const form = noticias[i]?.form;
        if (!form) continue;
        // Cada notícia aberta muda o estado JSF: reabrimos a lista antes da próxima.
        const lista =
          i === 0
            ? page
            : await this.abrirTurma(this.check(await this.http.get(PORTAL_PATH)), turma, [
                "Notícias",
                "Noticias",
              ]);
        const atual = parseNoticias(lista.text, lista.url)[i]?.form ?? form;
        const detalhe = await this.submit(atual, lista.url);
        out[i]!.conteudo = parseNoticiaConteudo(detalhe.text);
      }
      return out;
    });
  }

  tarefas(turma: string) {
    return this.run(async (portal) => parseTarefas((await this.abrirTurma(portal, turma, ["Tarefas"])).text));
  }

  boletim() {
    return this.run(async (portal) => {
      const form = menuActionForm(
        portal.text,
        portal.url,
        [/relatorioNotasAluno/i],
        "Consultar Minhas Notas",
      );
      const page = await this.submit(form, portal.url);
      return parseBoletim(page.text);
    });
  }

  historico(): Promise<Documento> {
    return this.documento(
      [/portalDiscente\.historico\b/i, /\.emitirHistorico\b/i],
      "Emitir Histórico",
      "historico",
      /historico escolar/,
    );
  }

  comprovanteMatricula(): Promise<Documento> {
    return this.documento(
      [/atestadoMatricula/i],
      "Atestado de Matrícula",
      "comprovante-matricula",
      /atestado de matricula|comprovante de matricula|declaracao de matricula/,
    );
  }

  /**
   * Emite um documento pelo menu do portal e entrega a `saveDocument`. Um HTML só é aceito se tiver a
   * `marca` do documento: página de erro nunca vira arquivo "válido".
   */
  private documento(patterns: RegExp[], what: string, nome: string, marca: RegExp): Promise<Documento> {
    return this.run(async (portal) => {
      const form = menuActionForm(portal.text, portal.url, patterns, what);
      const page = await this.submit(form, portal.url);
      const pdf = /pdf/i.test(page.contentType) || decodeLatin1(page.body.subarray(0, 5)) === "%PDF-";
      if (!pdf && !marca.test(normalize(loadHtml(page.text)("body").text()))) {
        throw new ParseError(`O SIGAA não devolveu o documento "${what}".`);
      }
      const stamp = new Date((this.config.now ?? Date.now)()).toISOString().slice(0, 10);
      return this.config.saveDocument({
        nome: `${nome}-${stamp}`,
        ext: pdf ? "pdf" : "html",
        tipo: pdf ? "application/pdf" : "text/html",
        body: page.body,
      });
    });
  }
}

/** Acha a turma por idTurma, código ou trecho do nome (sem acento, sem caixa). */
export function resolveTurma(turmas: TurmaResumo[], busca: string): TurmaResumo {
  const q = normalize(busca);
  const exact = turmas.filter(
    (t) => t.idTurma === busca || normalize(t.codigo) === q || normalize(t.nome) === q,
  );
  const matches = exact.length
    ? exact
    : turmas.filter((t) => normalize(`${t.codigo ?? ""} ${t.nome}`).includes(q));
  if (matches.length === 1) return matches[0]!;
  const nomes = turmas.map((t) => (t.codigo ? `${t.codigo} - ${t.nome}` : t.nome)).join("; ");
  if (!matches.length)
    throw new SigaaError(`Turma "${busca}" não encontrada. Turmas do período: ${nomes || "nenhuma"}.`);
  throw new SigaaError(`Mais de uma turma combina com "${busca}". Seja mais específico. Opções: ${nomes}.`);
}
