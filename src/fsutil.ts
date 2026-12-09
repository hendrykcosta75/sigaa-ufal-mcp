import { randomBytes } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Grava um arquivo privado (0600) de forma atômica: escreve num temporário de nome aleatório,
 * criado com `wx` (falha se já existir, então não segue symlink plantado), e renomeia por cima.
 * A pasta, se não existir, é criada com 0700. Só com `restrictDir` (pasta de estado do conector) uma
 * pasta já existente tem a permissão fechada para 0700; pastas do usuário (downloads) ficam como estão.
 */
export async function writePrivateAtomic(
  dest: string,
  data: string | Uint8Array,
  restrictDir = false,
): Promise<void> {
  const dir = dirname(dest);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (restrictDir) await chmod(dir, 0o700);
  const tmp = `${dest}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await chmod(tmp, 0o600);
    await rename(tmp, dest);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
