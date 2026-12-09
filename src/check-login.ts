/** Testa a credencial com um único login (ou reaproveitando a sessão salva). */
import { Sigaa, configFromEnv } from "./sigaa.js";

const sigaa = new Sigaa(configFromEnv());
try {
  const perfil = await sigaa.perfil();
  const turmas = await sigaa.turmas();
  console.warn(
    `OK: portal aberto. Período atual: ${perfil.periodoAtual ?? "?"}; turmas no portal: ${turmas.length}; ` +
      `requisições: ${sigaa.http.requestCount}; logins neste teste: ${sigaa.session.loginCount}.`,
  );
} catch (e) {
  console.error(`Falhou: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
