import { chmod, mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writePrivateAtomic } from "../src/fsutil.js";

const mode = async (p: string) => (await stat(p)).mode & 0o777;

describe.skipIf(process.platform === "win32")("writePrivateAtomic", () => {
  it("não muda a permissão de uma pasta do usuário que já existe", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sigaa-fs-"));
    await chmod(dir, 0o755);
    await writePrivateAtomic(join(dir, "doc.pdf"), "x");
    expect(await mode(dir)).toBe(0o755);
    expect(await mode(join(dir, "doc.pdf"))).toBe(0o600);
    expect(await readFile(join(dir, "doc.pdf"), "utf8")).toBe("x");
  });

  it("fecha a pasta de estado (restrictDir) e cria pastas novas com 0700", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sigaa-fs-"));
    await chmod(dir, 0o755);
    await writePrivateAtomic(join(dir, "sessao.json"), "{}", true);
    expect(await mode(dir)).toBe(0o700);
    await writePrivateAtomic(join(dir, "nova", "a.txt"), "y");
    expect(await mode(join(dir, "nova"))).toBe(0o700);
  });
});
