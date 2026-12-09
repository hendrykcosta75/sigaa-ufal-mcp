/**
 * Conector local (Node): configuração por variáveis de ambiente, sessão em arquivo e
 * documentos salvos em disco.
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { writePrivateAtomic } from "./fsutil.js";
import { fileStore } from "./node-store.js";
import type { Credentials } from "./session.js";
import { SigaaClient } from "./client.js";
import { SigaaError } from "./errors.js";

export { resolveTurma, type Documento, type TurmaPublica } from "./client.js";

export interface SigaaConfig {
  baseUrl: string;
  credentials: Credentials;
  stateDir: string;
  downloadDir: string;
  maxLoginsPerHour: number;
  minIntervalMs: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): SigaaConfig {
  const username = env.SIGAA_USERNAME;
  const password = env.SIGAA_PASSWORD;
  if (!username || !password) {
    throw new SigaaError("Defina SIGAA_USERNAME e SIGAA_PASSWORD (veja .env.example).");
  }
  let stateDir = env.SIGAA_STATE_DIR;
  if (!stateDir) {
    const home = env.HOME || env.USERPROFILE || homedir();
    if (!home) throw new SigaaError("Sem pasta pessoal: defina SIGAA_STATE_DIR.");
    stateDir = join(home, ".cache", "sigaa-ufal-mcp");
  }
  const positive = (v: string | undefined, d: number) => (v && Number(v) > 0 ? Number(v) : d);
  return {
    baseUrl: (env.SIGAA_BASE_URL || "https://sigaa.sig.ufal.br").replace(/\/+$/, ""),
    credentials: { username, password, matricula: env.SIGAA_MATRICULA || undefined },
    stateDir,
    downloadDir: env.SIGAA_DOWNLOAD_DIR || join(stateDir, "downloads"),
    maxLoginsPerHour: positive(env.SIGAA_MAX_LOGINS_PER_HOUR, 3),
    minIntervalMs: positive(env.SIGAA_MIN_INTERVAL_MS, 800),
    userAgent: env.SIGAA_USER_AGENT || undefined,
  };
}

export class Sigaa extends SigaaClient {
  constructor(config: SigaaConfig) {
    // O arquivo de estado é por credencial, para duas contas não dividirem cookies.
    const id = createHash("sha256").update(`${config.baseUrl}\n${config.credentials.username}`).digest("hex");
    super({
      ...config,
      store: fileStore(
        join(config.stateDir, `sessao-${id.slice(0, 12)}.json`),
        config.credentials,
        config.baseUrl,
      ),
      saveDocument: async ({ nome, ext, tipo, body }) => {
        const arquivo = join(config.downloadDir, `${nome}.${ext}`);
        await writePrivateAtomic(arquivo, body);
        return { arquivo, tipo, bytes: body.length };
      },
    });
  }
}
