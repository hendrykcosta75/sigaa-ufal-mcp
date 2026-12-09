import { describe, expect, it } from "vitest";
import { CookieJar, SigaaHttp, decodeBody, decodeLatin1, encodeFormLatin1 } from "../src/http.js";

describe("CookieJar", () => {
  it("guarda, substitui e apaga cookies", () => {
    const jar = new CookieJar();
    jar.store(["JSESSIONID=a; Path=/; Secure", "x=1", "semvalor", "=vazio"]);
    expect(jar.header()).toBe("JSESSIONID=a; x=1");
    jar.store(["JSESSIONID=b", "x=; Max-Age=0"]);
    expect(jar.toJSON()).toEqual({ JSESSIONID: "b" });
    jar.store(["JSESSIONID=c; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]);
    expect(jar.size).toBe(0);
    jar.load({ a: "1" });
    expect(jar.header()).toBe("a=1");
    jar.load(undefined);
    expect(jar.size).toBe(0);
  });
});

describe("codificação", () => {
  it("codifica formulário em ISO-8859-1", () => {
    expect(encodeFormLatin1({ "user.login": "joão silva", s: "a&b=ç", e: "€" })).toBe(
      "user.login=jo%E3o+silva&s=a%26b%3D%E7&e=%26%238364%3B",
    );
  });
  it("decodifica latin1, utf-8 e ignora binários", () => {
    expect(decodeBody(Buffer.from("ação", "latin1"), "text/html;charset=ISO-8859-1")).toBe("ação");
    expect(decodeBody(Buffer.from("ação", "utf8"), "text/html; charset=UTF-8")).toBe("ação");
    expect(decodeBody(Buffer.from("x"), "application/pdf")).toBe("");
    expect(decodeBody(Buffer.from("ok"), "text/html; charset=nao-existe")).toBe("ok");
  });
});

describe("SigaaHttp", () => {
  it("segue redirects, troca POST por GET, guarda cookies e respeita o intervalo", async () => {
    const calls: { url: string; method: string; cookie?: string; body?: unknown }[] = [];
    const fetchImpl = (async (input: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      calls.push({ url: String(input), method: init.method!, cookie: headers.Cookie, body: init.body });
      if (String(input).endsWith("/a")) {
        return new Response(null, { status: 302, headers: { location: "/b", "set-cookie": "S=1" } });
      }
      return new Response("<p>fim</p>", { headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    let clock = 0;
    const sleeps: number[] = [];
    const http = new SigaaHttp({
      baseUrl: "https://x.invalid/",
      fetchImpl,
      minIntervalMs: 500,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    const res = await http.post("/a", { k: "v" });
    expect(res.text).toBe("<p>fim</p>");
    expect(res.url).toBe("https://x.invalid/b");
    expect(res.redirects).toEqual(["https://x.invalid/b"]);
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
    expect(calls[1]!.cookie).toBe("S=1");
    expect(calls[1]!.body).toBeUndefined();
    expect(sleeps).toEqual([500]);
    expect(http.requestCount).toBe(2);
  });
  it("desiste após redirects demais", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: "/loop" } });
    }) as unknown as typeof fetch;
    const http = new SigaaHttp({ baseUrl: "https://x.invalid", fetchImpl, minIntervalMs: 0 });
    await expect(http.get("/loop")).rejects.toThrow(/Redirecionamentos demais/);
    expect(calls).toBe(10);
  });
  it("não reenvia formulário (senha) em 307/308; GET em 307 segue", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push(`${init.method} ${new URL(url).pathname}`);
      if (url.endsWith("/a")) return new Response(null, { status: 307, headers: { location: "/b" } });
      return new Response("ok", { headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const http = new SigaaHttp({ baseUrl: "https://x.invalid", fetchImpl, minIntervalMs: 0 });
    await expect(http.post("/a", { "user.senha": "x" })).rejects.toThrow(/reenviaria o formulário/);
    expect(seen).toEqual(["POST /a"]);
    await expect(http.get("/a")).resolves.toMatchObject({ text: "ok" });
  });
  it("só aceita https e nunca sai da origem configurada", async () => {
    expect(() => new SigaaHttp({ baseUrl: "http://x.invalid" })).toThrow(/https/);
    expect(() => new SigaaHttp({ baseUrl: "não é url" })).toThrow(/inválida/);
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).Cookie ?? ""}`);
      return new Response(null, {
        status: 302,
        headers: { location: url.includes("down") ? "http://x.invalid/b" : "https://evil.invalid/b" },
      });
    }) as unknown as typeof fetch;
    const http = new SigaaHttp({ baseUrl: "https://x.invalid", fetchImpl, minIntervalMs: 0 });
    http.jar.load({ JSESSIONID: "abc" });
    await expect(http.get("/a")).rejects.toThrow(/outro endereço \(https:\/\/evil.invalid\)/);
    await expect(http.get("/down")).rejects.toThrow(/outro endereço \(http:\/\/x.invalid\)/);
    await expect(http.post("https://evil.invalid/logar.do", { a: "b" })).rejects.toThrow(/outro endereço/);
    expect(seen.every((s) => s.startsWith("https://x.invalid/"))).toBe(true);
  });
  it("rejeita erro HTTP e resposta gigante", async () => {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith("/500")) return new Response("erro", { status: 500 });
      return new Response("x", { headers: { "content-length": String(50 * 1024 * 1024) } });
    }) as unknown as typeof fetch;
    const http = new SigaaHttp({ baseUrl: "https://x.invalid", fetchImpl, minIntervalMs: 0 });
    await expect(http.get("/500")).rejects.toThrow(/erro HTTP 500/);
    await expect(http.get("/grande")).rejects.toThrow(/grande demais/);
  });
  it("executa navegações uma por vez, mesmo quando uma falha", async () => {
    const http = new SigaaHttp({ baseUrl: "https://x.invalid", minIntervalMs: 0 });
    const order: string[] = [];
    const slow = http.exclusive(async () => {
      await new Promise((r) => setTimeout(r, 20));
      order.push("a");
      throw new Error("falhou");
    });
    const fast = http.exclusive(async () => {
      order.push("b");
      return 1;
    });
    await expect(slow).rejects.toThrow("falhou");
    await expect(fast).resolves.toBe(1);
    expect(order).toEqual(["a", "b"]);
  });
});

describe("decodificação de texto", () => {
  it("lê ISO-8859-1 como windows-1252, como o navegador", () => {
    const bytes = Uint8Array.from([0x93, 0x6e, 0xe3, 0x6f, 0x94]);
    expect(decodeBody(bytes, "text/html; charset=ISO-8859-1")).toBe("\u201cnão\u201d");
    expect(decodeBody(bytes, "text/html")).toBe("\u201cnão\u201d");
    expect(decodeBody(Uint8Array.from([0xc3, 0xa3]), 'text/html; charset="UTF-8"')).toBe("ã");
    expect(decodeBody(bytes, "application/pdf")).toBe("");
  });
  it("cai para ISO-8859-1 puro com charset desconhecido", () => {
    expect(decodeBody(Uint8Array.from([0x6e, 0xe3, 0x6f]), "text/html; charset=x-inexistente")).toBe("não");
    expect(decodeLatin1(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe("%PDF-");
  });
});
