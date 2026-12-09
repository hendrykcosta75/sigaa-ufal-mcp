# Como contribuir

1. Abra uma issue descrevendo o problema ou a ideia. **Não cole HTML, prints ou dados reais do seu SIGAA** (nome, matrícula, notas, CPF).
2. Crie um branch a partir de `main` e faça a mudança.
3. Rode os mesmos checks do CI antes de abrir o PR:

   ```bash
   npm ci
   npm run lint
   npm run format:check
   npm run typecheck
   npm run test:coverage
   npm run build
   ```

4. Abra o PR. Ele só entra em `main` com todos os checks verdes.

## Regras do projeto

- **Só leitura.** Nenhuma ferramenta pode enviar formulário que altere dados no SIGAA.
- **Credenciais só por variável de ambiente.** Nunca em código, teste, fixture ou log.
- **Fixtures sintéticas.** Se uma página real ajudou a corrigir um parser, anonimize antes de virar fixture (veja `.agents/skills/atualizar-parsers/SKILL.md`).
- **Parsers isolados.** Funções puras em `src/parsers/`, que recebem HTML e devolvem dados, com teste próprio.
- **Cuidado com o login.** Não crie laços de login nem testes que façam login real no CI.
