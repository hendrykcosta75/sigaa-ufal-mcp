/**
 * Sessão no SIGAA com proteção contra bloqueio de conta.
 *
 * Regras:
 * - Reaproveita o cookie salvo em disco (permissão 600) antes de pensar em login.
 * - No máximo um login por chamada de ferramenta, e no máximo N por hora (padrão 3).
 * - Senha recusada ou conta bloqueada travam novos logins até a pessoa agir
 *   (corrigir a senha muda a impressão digital da credencial e destrava).
 * - Outras falhas de login esperam um intervalo crescente (1, 2, 4… até 60 minutos).
 * - Nada de credencial em log, erro ou estado: o estado guarda só uma derivação da credencial
 *   (no Node, scrypt com sal; veja node-store.ts).
 * - Onde o estado fica é decidido por quem usa (arquivo no Node, cache no Executor): SessionStore.
 */
import {
  classifyPage,
  chooseBond,
  parseAvisoContinuar,
  parseBondChoices,
  parseLoginForm,
  type PageKind,
} from "./parsers/login.js";
import { LoginBlockedError, SigaaError } from "./errors.js";
import type { HttpResponse, SigaaHttp } from "./http.js";

export const PORTAL_PATH = "/sigaa/portais/discente/discente.jsf";
export const LOGIN_PAGE_PATH = "/sigaa/verTelaLogin.do";
/** Máximo de telas intermediárias (vínculo, avisos) seguidas depois do POST de login. */
const MAX_POST_LOGIN_STEPS = 4;

export interface Credentials {
  username: string;
  password: string;
  matricula?: string;
}

export interface SessionState {
  /** Sal aleatório da impressão digital (hex). */
  salt: string;
  /** Matrícula pedida em SIGAA_MATRICULA quando os cookies foram salvos ("" = nenhuma). */
  matricula: string;
  /** Derivação scrypt curta de usuário+senha+endereço: muda quando a credencial muda. */
  fingerprint: string;
  cookies: Record<string, string>;
  loginAttempts: number[];
  consecutiveFailures: number;
  retryAfter: number | null;
  /** `vinculo`: trava por matrícula/vínculo, que some quando a matrícula pedida muda. */
  locked: { reason: string; at: number; kind?: "vinculo" } | null;
}

/** Onde o estado da sessão é guardado. Nunca recebe a senha em texto. */
export interface SessionStore {
  /** Estado salvo (JSON) ou null quando não há. */
  read(): Promise<string | null>;
  write(data: string): Promise<void>;
  /** Derivação da credencial: muda quando usuário ou senha mudam. */
  fingerprint(salt: string): string | Promise<string>;
}

export interface SessionOptions {
  store: SessionStore;
  maxLoginsPerHour?: number;
  now?: () => number;
}

const HOUR = 60 * 60 * 1000;
const MAX_BACKOFF = HOUR;
const BASE_BACKOFF = 60 * 1000;

/** Sal aleatório (16 bytes em hex) com a API Web Crypto, presente no Node e no Executor. */
export function newSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function emptyState(fp: string, salt: string): SessionState {
  return {
    salt,
    matricula: "",
    fingerprint: fp,
    cookies: {},
    loginAttempts: [],
    consecutiveFailures: 0,
    retryAfter: null,
    locked: null,
  };
}

export class SigaaSession {
  private state: SessionState;
  private loading: Promise<void> | null = null;
  private verified = false;
  private readonly maxLoginsPerHour: number;
  private readonly now: () => number;
  /** Logins feitos por este processo. */
  loginCount = 0;

  constructor(
    private readonly http: SigaaHttp,
    private readonly creds: Credentials,
    private readonly opts: SessionOptions,
  ) {
    this.maxLoginsPerHour = opts.maxLoginsPerHour ?? 3;
    this.now = opts.now ?? Date.now;
    this.state = emptyState("", "");
  }

  /** Estado atual, sem cookies (para a ferramenta de status). */
  async status() {
    await this.load();
    const now = this.now();
    return {
      sessaoSalva: Object.keys(this.state.cookies).length > 0,
      sessaoConferida: this.verified,
      loginsNaUltimaHora: this.state.loginAttempts.filter((t) => now - t < HOUR).length,
      limiteDeLoginsPorHora: this.maxLoginsPerHour,
      falhasSeguidas: this.state.consecutiveFailures,
      proximaTentativaPermitida:
        this.state.retryAfter && this.state.retryAfter > now
          ? new Date(this.state.retryAfter).toISOString()
          : null,
      travado: this.state.locked ? this.state.locked.reason : null,
    };
  }

  /** Lê o estado salvo uma vez por processo. Chamadas simultâneas esperam a mesma leitura. */
  private load(): Promise<void> {
    this.loading ??= this.readState();
    return this.loading;
  }

  private async readState(): Promise<void> {
    try {
      const raw = await this.opts.store.read();
      if (raw === null) throw new Error("sem estado");
      const saved = JSON.parse(raw) as Partial<SessionState>;
      const salt = typeof saved.salt === "string" && /^[0-9a-f]{32}$/.test(saved.salt) ? saved.salt : null;
      if (salt && saved.fingerprint === (await this.opts.store.fingerprint(salt))) {
        this.state = { ...this.state, ...saved };
        // Vínculo pedido mudou: a sessão salva pode ser de outro curso. Descarta os cookies. Só a trava
        // de vínculo é liberada; senha inválida e bloqueio do SIGAA continuam travados.
        if ((saved.matricula ?? "") !== (this.creds.matricula ?? "")) {
          this.state.cookies = {};
          if (this.state.locked?.kind === "vinculo") this.state.locked = null;
        }
      } else if (Array.isArray(saved.loginAttempts)) {
        // Credencial nova: libera a trava, mas mantém a contagem de logins da última hora.
        this.state.loginAttempts = saved.loginAttempts;
      }
    } catch {
      // Sem estado salvo: começa do zero.
    }
    if (!this.state.salt) {
      const salt = newSalt();
      this.state.salt = salt;
      this.state.fingerprint = await this.opts.store.fingerprint(salt);
    }
    this.http.jar.load(this.state.cookies);
  }

  private async save(): Promise<void> {
    this.state.cookies = this.http.jar.toJSON();
    this.state.matricula = this.creds.matricula ?? "";
    const now = this.now();
    this.state.loginAttempts = this.state.loginAttempts.filter((t) => now - t < HOUR);
    await this.opts.store.write(JSON.stringify(this.state));
  }

  /** Garante sessão válida e devolve a página do portal. Faz no máximo um login. */
  async ensure(): Promise<HttpResponse> {
    await this.load();
    if (this.http.jar.size > 0) {
      // Erro de rede ou HTTP (ex.: SIGAA fora do ar) sobe sem gastar login nem descartar a sessão.
      const portal = await this.http.get(PORTAL_PATH);
      if (classifyPage(portal.text, portal.url) === "portal-discente") {
        this.verified = true;
        await this.save();
        return portal;
      }
      this.http.jar.clear();
    }
    this.verified = false;
    return this.login();
  }

  /** Marca a sessão como perdida (ex.: expirou no meio da navegação). */
  async invalidate(): Promise<void> {
    this.verified = false;
    this.http.jar.clear();
    await this.save();
  }

  private guard(): void {
    const now = this.now();
    if (this.state.locked) {
      throw new LoginBlockedError(
        `Login travado pelo conector: ${this.state.locked.reason}. Confira usuário e senha (ou entre no SIGAA ` +
          `pelo navegador para resolver o bloqueio) e reinicie o conector com a credencial correta (no Executor: conecte a conta de novo).`,
      );
    }
    if (this.state.retryAfter && this.state.retryAfter > now) {
      const min = Math.ceil((this.state.retryAfter - now) / 60000);
      throw new LoginBlockedError(
        `Última tentativa de login falhou. Para não bloquear a conta, nova tentativa só em ${min} min.`,
      );
    }
    const recent = this.state.loginAttempts.filter((t) => now - t < HOUR);
    if (recent.length >= this.maxLoginsPerHour) {
      const oldest = Math.min(...recent);
      const min = Math.ceil((oldest + HOUR - now) / 60000);
      throw new LoginBlockedError(
        `Limite de ${this.maxLoginsPerHour} logins por hora atingido. Tente de novo em ${min} min.`,
      );
    }
  }

  private async fail(kind: "lock" | "vinculo" | "backoff", reason: string): Promise<never> {
    if (kind === "lock" || kind === "vinculo") {
      this.state.locked = { reason, at: this.now(), ...(kind === "vinculo" ? { kind } : {}) };
    } else {
      this.state.consecutiveFailures++;
      const wait = Math.min(BASE_BACKOFF * 2 ** (this.state.consecutiveFailures - 1), MAX_BACKOFF);
      this.state.retryAfter = this.now() + wait;
    }
    this.http.jar.clear();
    await this.save();
    throw new LoginBlockedError(`Falha no login do SIGAA: ${reason}.`);
  }

  private async login(): Promise<HttpResponse> {
    this.guard();
    this.loginCount++;
    this.state.loginAttempts.push(this.now());
    await this.save();

    let page: HttpResponse;
    let kind: PageKind;
    // Motivo de trava decidido dentro do try, aplicado fora dele: assim nenhuma trava vira backoff
    // por engano se alguém acrescentar um await no caminho.
    let lockReason: string | null = null;
    let lockKind: "lock" | "vinculo" = "lock";
    try {
      const loginPage = await this.http.get(LOGIN_PAGE_PATH);
      const form = parseLoginForm(loginPage.text, loginPage.url);
      if (!new URL(form.action).pathname.startsWith("/sigaa/logar.do")) {
        throw new SigaaError("formulário de login com destino inesperado");
      }
      form.fields["user.login"] = this.creds.username;
      form.fields["user.senha"] = this.creds.password;
      page = await this.http.post(form.action, form.fields, loginPage.url);

      kind = classifyPage(page.text, page.url);
      // Telas entre o login e o portal: escolha de vínculo e avisos (questionários). Limite de
      // etapas para um aviso que volte sempre não virar laço.
      for (let step = 0; step < MAX_POST_LOGIN_STEPS && lockReason === null; step++) {
        if (kind === "escolha-vinculo") {
          const bond = chooseBond(parseBondChoices(page.text, page.url), this.creds.matricula);
          if (bond) {
            page = await this.http.get(bond.url, page.url);
            kind = classifyPage(page.text, page.url);
          } else {
            lockKind = "vinculo";
            lockReason = this.creds.matricula
              ? "a matrícula configurada não corresponde a nenhum vínculo de discente da conta"
              : "nenhum vínculo de discente encontrado";
          }
        } else if (kind === "aviso-logon") {
          const aviso = parseAvisoContinuar(page.text, page.url);
          // Aviso com outro botão (Ciente, OK...): segue para o GET direto do portal abaixo.
          if (!aviso) break;
          // Destino só dentro de /sigaa/, sem ";" (fora o jsessionid), "%" nem barra invertida, que desviem a rota
          // no container. Senão nada é enviado e segue o GET direto do portal.
          const destino = new URL(aviso.action).pathname.replace(/;jsessionid=[^/]*$/i, "");
          if (!destino.startsWith("/sigaa/") || /[;%\\]/.test(destino)) break;
          page = await this.http.post(aviso.action, aviso.fields, page.url);
          kind = classifyPage(page.text, page.url);
        } else {
          break;
        }
      }
      if (lockReason === null) {
        if (kind === "login-invalido") lockReason = "usuário ou senha inválidos";
        else if (kind === "login-bloqueado") lockReason = "o SIGAA informou bloqueio por tentativas";
        else if (kind !== "portal-discente") {
          // Telas intermediárias (avisos, questionários) costumam liberar o portal com um GET direto.
          page = await this.http.get(PORTAL_PATH, page.url);
          kind = classifyPage(page.text, page.url);
        }
      }
    } catch (e) {
      return this.fail("backoff", e instanceof SigaaError ? e.message : "erro de rede");
    }
    if (lockReason !== null) return this.fail(lockKind, lockReason);
    if (kind !== "portal-discente") {
      return this.fail(
        "backoff",
        kind === "tela-login" || kind === "sessao-expirada"
          ? "o SIGAA voltou para a tela de login"
          : "página inesperada depois do login (entre pelo navegador e resolva avisos pendentes)",
      );
    }
    this.state.consecutiveFailures = 0;
    this.state.retryAfter = null;
    this.verified = true;
    await this.save();
    return page;
  }
}
