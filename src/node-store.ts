/**
 * Estado da sessão em arquivo (Node): permissão 600 numa pasta 700, gravação atômica e
 * impressão digital da credencial com scrypt e sal aleatório.
 */
import { scryptSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writePrivateAtomic } from "./fsutil.js";
import type { Credentials, SessionStore } from "./session.js";

/**
 * Impressão digital da credencial, guardada no estado para saber se a senha mudou.
 * scrypt (lento de propósito) para que o arquivo não sirva para adivinhar a senha offline.
 */
export function fingerprint(creds: Credentials, baseUrl: string, salt: string): string {
  return scryptSync(`${baseUrl}\n${creds.username}\n${creds.password}`, salt, 16, {
    N: 32768,
    maxmem: 64 * 1024 * 1024,
  }).toString("hex");
}

export function fileStore(stateFile: string, creds: Credentials, baseUrl: string): SessionStore {
  return {
    async read() {
      try {
        return await readFile(stateFile, "utf8");
      } catch {
        return null;
      }
    },
    write: (data) => writePrivateAtomic(stateFile, data, true),
    fingerprint: (salt) => fingerprint(creds, baseUrl, salt),
  };
}
