/**
 * HTTP para o SIGAA: cookies, redirecionamentos manuais, ISO-8859-1, ritmo mínimo entre
 * requisições e uma requisição por vez (o SIGAA guarda o estado da navegação JSF na sessão).
 */
import { HttpStatusError, SigaaError } from "./errors.js";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class CookieJar {
  private cookies = new Map<string, string>();

  /** Guarda os cookies de uma resposta (apaga os que vierem expirados). */
  store(setCookieHeaders: string[]): void {
    for (const header of setCookieHeaders) {
      const [pair = "", ...attrs] = header.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => {
        const [k = "", v = ""] = a.split("=");
        const key = k.trim().toLowerCase();
        if (key === "max-age") return Number(v) <= 0;
        if (key === "expires") return Date.parse(v) < Date.now();
        return false;
      });
      if (expired || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  get size(): number {
    return this.cookies.size;
  }

  clear(): void {
    this.cookies.clear();
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries(this.cookies);
  }

  load(data: Record<string, string> | undefined): void {
    this.cookies = new Map(Object.entries(data ?? {}));
  }
}

/** Codifica um formulário em ISO-8859-1 (a codificação das páginas do SIGAA). */
export function encodeFormLatin1(fields: Record<string, string>): string {
  const enc = (s: string) => {
    let out = "";
    for (const ch of s) {
      const code = ch.codePointAt(0)!;
      if (/[A-Za-z0-9*\-._]/.test(ch)) out += ch;
      else if (ch === " ") out += "+";
      else if (code < 256) out += "%" + code.toString(16).toUpperCase().padStart(2, "0");
      else out += encodeURIComponent(`&#${code};`);
    }
    return out;
  };
  return Object.entries(fields)
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .join("&");
}

export interface HttpResponse {
  status: number;
  /** URL final, depois dos redirecionamentos. */
  url: string;
  contentType: string;
  body: Uint8Array;
  /** Corpo decodificado como texto (vazio para binários). */
  text: string;
  /** Cada URL visitada (o SIGAA indica sessão expirada com redirect para /expirada.jsp). */
  redirects: string[];
}

export interface HttpOptions {
  baseUrl: string;
  userAgent?: string;
  minIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** ISO-8859-1 byte a byte (sem depender do TextDecoder do ambiente aceitar "latin1"). */
export function decodeLatin1(body: Uint8Array): string {
  let out = "";
  for (let i = 0; i < body.length; i += 8192) {
    out += String.fromCharCode(...body.subarray(i, i + 8192));
  }
  return out;
}

// Bytes 0x80–0x9F do windows-1252 (o resto coincide com ISO-8859-1). 0 = sem caractere definido.
const CP1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0,
  0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0, 0x017e, 0x0178,
];

/** windows-1252 sem depender do TextDecoder (o do Node 22 lê esse rótulo como ISO-8859-1 puro). */
export function decodeWindows1252(body: Uint8Array): string {
  return decodeLatin1(body).replace(/[\u0080-\u009f]/g, (c) => {
    const cp = CP1252[c.charCodeAt(0) - 0x80];
    return cp ? String.fromCharCode(cp) : c;
  });
}

export function decodeBody(body: Uint8Array, contentType: string): string {
  if (!/text|html|xml|json|javascript/i.test(contentType) && contentType !== "") return "";
  const charset = contentType
    .match(/charset=([^;]+)/i)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
  // Como os navegadores, ISO-8859-1 (e a falta de charset) é lido como windows-1252.
  if (!charset || /^(iso-8859-1|latin-?1|l1|windows-1252|cp1252)$/.test(charset))
    return decodeWindows1252(body);
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return decodeWindows1252(body);
  }
}

/** Tamanho máximo de uma resposta do SIGAA (protege contra resposta gigante). */
export const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

export class SigaaHttp {
  readonly jar = new CookieJar();
  readonly baseUrl: string;
  /** Origem (esquema + host + porta) do SIGAA. Nenhuma requisição sai dela. */
  readonly origin: string;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private queue: Promise<unknown> = Promise.resolve();
  /** Número de requisições feitas (útil para testes e diagnóstico). */
  requestCount = 0;

  constructor(opts: HttpOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    let parsed: URL;
    try {
      parsed = new URL(this.baseUrl);
    } catch {
      throw new SigaaError("SIGAA_BASE_URL inválida.");
    }
    if (parsed.protocol !== "https:") throw new SigaaError("SIGAA_BASE_URL precisa usar https://.");
    this.origin = parsed.origin;
    this.userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.minIntervalMs = opts.minIntervalMs ?? 800;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? Date.now;
  }

  /** Resolve `path` contra o SIGAA e recusa qualquer endereço fora da origem configurada. */
  url(path: string, base: string = this.baseUrl + "/"): string {
    const target = new URL(path, base);
    if (target.origin !== this.origin) {
      throw new SigaaError(
        `Recusado: o SIGAA tentou levar a outro endereço (${target.protocol}//${target.host}). ` +
          "Cookies e senha só vão para o endereço configurado.",
      );
    }
    return target.href;
  }

  /** Executa `fn` com exclusividade: uma navegação por vez. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  get(path: string, referer?: string): Promise<HttpResponse> {
    return this.send("GET", path, undefined, referer);
  }

  post(path: string, fields: Record<string, string>, referer?: string): Promise<HttpResponse> {
    return this.send("POST", path, fields, referer);
  }

  private async pace(): Promise<void> {
    const wait = this.lastRequestAt + this.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.now();
  }

  private async send(
    method: "GET" | "POST",
    path: string,
    fields: Record<string, string> | undefined,
    referer: string | undefined,
  ): Promise<HttpResponse> {
    let url = this.url(path);
    let currentMethod = method;
    let body: string | undefined = fields ? encodeFormLatin1(fields) : undefined;
    const redirects: string[] = [];
    for (let hop = 0; hop < 10; hop++) {
      await this.pace();
      this.requestCount++;
      const headers: Record<string, string> = {
        "User-Agent": this.userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9",
      };
      const cookie = this.jar.header();
      if (cookie) headers.Cookie = cookie;
      if (referer) headers.Referer = referer;
      if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded";
      const res = await this.fetchImpl(url, {
        method: currentMethod,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      this.jar.store(res.headers.getSetCookie?.() ?? []);
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        referer = url;
        url = this.url(location, url);
        redirects.push(url);
        if ((res.status === 307 || res.status === 308) && body !== undefined) {
          // 307/308 reenviaria o formulário (no login, a senha). O SIGAA não usa isso: recusamos.
          throw new SigaaError("Recusado: redirecionamento que reenviaria o formulário.");
        }
        if (res.status !== 307 && res.status !== 308) {
          currentMethod = "GET";
          body = undefined;
        }
        continue;
      }
      if (res.status >= 400) {
        await res.body?.cancel().catch(() => undefined);
        throw new HttpStatusError(res.status);
      }
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > MAX_RESPONSE_BYTES) throw new SigaaError("Resposta do SIGAA grande demais.");
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > MAX_RESPONSE_BYTES) throw new SigaaError("Resposta do SIGAA grande demais.");
      const contentType = res.headers.get("content-type") ?? "";
      return {
        status: res.status,
        url,
        contentType,
        body: buf,
        text: decodeBody(buf, contentType),
        redirects,
      };
    }
    throw new SigaaError("Redirecionamentos demais no SIGAA.");
  }
}
