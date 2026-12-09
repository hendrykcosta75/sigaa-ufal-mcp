# AGENTS.md

Guia para agentes de IA (e pessoas) que mexem neste repositório.

## O que é

Servidor MCP em TypeScript (ESM, Node ≥ 22) que lê o SIGAA da UFAL por scraping. **Somente leitura.**

## Mapa

- `src/http.ts`: cliente HTTP com cookies, redirecionamento manual, Latin-1 e ritmo entre requisições.
- `src/session.ts`: login, sessão salva em disco, teto de logins, espera crescente e trava.
- `src/sigaa.ts`: navegação entre páginas (portal, turma virtual, menus JSF) usando os parsers.
- `src/server.ts`: registro das ferramentas MCP.
- `src/parsers/*`: funções puras HTML → dados. Toda mudança de layout do SIGAA se resolve aqui.
- `test/fixtures/*`: HTML **sintético**. `test/helpers.ts` simula o SIGAA inteiro com `fetch` falso.

## Regras

- Nunca adicione ferramenta que envie formulário de escrita (matrícula, envio de tarefa, trancamento, alteração de cadastro).
- Credenciais só por `SIGAA_USERNAME`/`SIGAA_PASSWORD`. Nunca em código, teste, fixture, log ou mensagem de erro.
- Nenhum dado pessoal real no repositório. Fixtures usam “ALUNO DE TESTE”, matrícula `20990000` e disciplinas `COMP00x`.
- Não faça login real no CI nem em laço. O teste real é `npm run smoke`, manual, com `.env` local.
- Não afrouxe as proteções de login (`SIGAA_MAX_LOGINS_PER_HOUR`, backoff, trava) sem motivo forte no PR.
- Antes de abrir PR: `npm run lint && npm run format:check && npm run typecheck && npm run test:coverage && npm run build`.

## Skills

- `.agents/skills/atualizar-parsers/SKILL.md`: como corrigir seletores e parsers quando o SIGAA muda.
