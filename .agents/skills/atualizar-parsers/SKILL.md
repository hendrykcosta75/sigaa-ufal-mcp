---
name: atualizar-parsers
description: Corrige seletores e parsers quando uma ferramenta do sigaa-ufal-mcp quebra por mudança de layout do SIGAA (ParseError "o layout pode ter mudado"). Use para capturar a página real, anonimizar em fixture sintética, ajustar o parser e cobrir com teste.
---

# Atualizar parsers do SIGAA

## Quando usar

Uma ferramenta devolve `ParseError` (“o layout do SIGAA pode ter mudado”) ou dados vazios/errados para quem tem acesso ao SIGAA.

## Passos

1. **Descubra a página.** Veja em `src/sigaa.ts` qual método a ferramenta chama e qual parser de `src/parsers/` lê a página.
2. **Capture com cuidado.** Com um `.env` local, gere a página real e salve em `captures/` (pasta no `.gitignore`). Faça **um** login só e reaproveite a sessão; nunca rode em laço. Não cole a captura em issue, PR ou chat.
3. **Anonimize antes de versionar.** Copie para `test/fixtures/` só o trecho necessário e troque **todo** dado pessoal:
   - nome → `ALUNO DE TESTE`; matrícula → `20990000`; docentes → `DOCENTE A`, `DOCENTE B`;
   - CPF, RG, e-mail, telefone, endereço → remova;
   - notas, faltas, datas → valores inventados;
   - `jsessionid`, `javax.faces.ViewState` e ids numéricos longos → valores fictícios curtos.
     Confira com `grep -niE "cpf|@|[0-9]{11}" test/fixtures/*.html` antes de commitar.
4. **Ajuste o parser.** Prefira achar tabelas e colunas pelo **texto do cabeçalho** (com `normalize()`), não por posição ou id gerado pelo JSF. Aceite rótulos alternativos. Se algo essencial faltar, lance `ParseError` com o nome da página.
5. **Teste.** Adicione ou atualize o caso em `test/parsers.test.ts` com a fixture nova e, se a navegação mudou, a rota em `test/helpers.ts`.
6. **Valide.** `npm run lint && npm run format:check && npm run typecheck && npm run test:coverage && npm run build`, depois um `npm run smoke` real (imprime só formatos).
7. **PR.** Descreva o que mudou no layout, sem colar HTML real.

## Armadilhas

- Páginas do SIGAA são ISO-8859-1: use `SigaaHttp`, que já decodifica.
- Links de turma e menus são formulários JSF disparados por `onclick` (`jsfcljs`) ou pelo menu JSCookMenu (`jscook_action`); use `formFromOnclick` e `menuActionForm`.
- Sessão expirada redireciona para `/sigaa/expirada.jsp`; `classifyPage` precisa continuar reconhecendo isso.
