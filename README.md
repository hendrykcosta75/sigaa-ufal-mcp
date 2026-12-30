<p align="center">
  <img src="docs/assets/ufal-brasao.svg" alt="Brasão da Universidade Federal de Alagoas" width="120">
</p>

# sigaa-ufal-mcp

[![CI](https://github.com/hendrykcosta75/sigaa-ufal-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/hendrykcosta75/sigaa-ufal-mcp/actions/workflows/ci.yml)
[![CodeQL](https://github.com/hendrykcosta75/sigaa-ufal-mcp/actions/workflows/codeql.yml/badge.svg)](https://github.com/hendrykcosta75/sigaa-ufal-mcp/actions/workflows/codeql.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
![Versão](https://img.shields.io/badge/vers%C3%A3o-0.1.0-informational)
![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)

> ⚠️ **Projeto não oficial, sem nenhum vínculo com a UFAL, o NTI ou os mantenedores do SIGAA.** O SIGAA não tem API pública para alunos: o conector entra pela tela de login e lê as páginas HTML, como um navegador. Se o layout mudar, uma ferramenta pode parar de funcionar até os seletores serem atualizados. Use só com a sua própria conta e respeite as normas de uso dos sistemas da universidade.
>
> O brasão acima é da Universidade Federal de Alagoas e aparece só para identificar o sistema a que o conector se liga; não indica apoio nem autorização da UFAL. Fonte: [Ufal-brasao.svg](https://commons.wikimedia.org/wiki/File:Ufal-brasao.svg), no Wikimedia Commons, em domínio público (autoria: Universidade Federal de Alagoas). A cópia em `docs/assets/` foi só otimizada e recortada.

Conector **MCP** (Model Context Protocol) não oficial para o **SIGAA da UFAL** (`sigaa.sig.ufal.br`). Ele deixa assistentes de IA como o Claude **consultarem** a sua vida acadêmica: notas e situação por disciplina, frequência e faltas, turmas e horários, notícias e tarefas das turmas virtuais, além do histórico e do comprovante de matrícula.

**Só leitura.** Nenhuma ferramenta altera dados no SIGAA: não há matrícula, envio de tarefa, trancamento nem nada parecido.

## Instalação

Requer Node.js 22 ou mais recente.

```bash
git clone https://github.com/hendrykcosta75/sigaa-ufal-mcp.git
cd sigaa-ufal-mcp
npm install
npm run build
cp .env.example .env   # preencha SIGAA_USERNAME e SIGAA_PASSWORD
npm run check-login    # faz UM login de teste e mostra só o resultado
```

O arquivo `.env` está no `.gitignore`: **nunca** commite suas credenciais.

### Configuração

| Variável                    | Obrigatória | Padrão                        | Para que serve                                                  |
| --------------------------- | ----------- | ----------------------------- | --------------------------------------------------------------- |
| `SIGAA_USERNAME`            | sim         |                               | Seu login do SIGAA                                              |
| `SIGAA_PASSWORD`            | sim         |                               | Sua senha do SIGAA                                              |
| `SIGAA_BASE_URL`            | não         | `https://sigaa.sig.ufal.br`   | Endereço do SIGAA                                               |
| `SIGAA_STATE_DIR`           | não         | `~/.cache/sigaa-ufal-mcp`     | Onde ficam a sessão salva e o controle de logins                |
| `SIGAA_DOWNLOAD_DIR`        | não         | `<SIGAA_STATE_DIR>/downloads` | Onde histórico e comprovante são salvos                         |
| `SIGAA_MAX_LOGINS_PER_HOUR` | não         | `3`                           | Teto de logins por hora                                         |
| `SIGAA_MIN_INTERVAL_MS`     | não         | `800`                         | Intervalo mínimo entre requisições                              |
| `SIGAA_MATRICULA`           | não         |                               | Vínculo a usar quando a conta tem mais de um (ex.: dois cursos) |

## Uso no Claude

### Claude Code

Recomendado: deixar as credenciais só no `.env` e passar o arquivo ao Node.

```bash
claude mcp add sigaa-ufal -- node --env-file=/caminho/para/sigaa-ufal-mcp/.env /caminho/para/sigaa-ufal-mcp/dist/index.js
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "sigaa-ufal": {
      "command": "node",
      "args": ["--env-file=/caminho/para/sigaa-ufal-mcp/.env", "/caminho/para/sigaa-ufal-mcp/dist/index.js"]
    }
  }
}
```

Qualquer outro cliente MCP que fale **stdio** funciona do mesmo jeito.

### Executor

O núcleo (`src/executor-entry.ts`) não usa nada do Node, então também roda como app do Executor. Nesse modo:

- a senha entra pelo **link seguro de conexão** do Executor, nunca pelo chat nem pelo código;
- a sessão e o controle de logins ficam no cache da conta do Executor, não em disco;
- histórico e comprovante voltam em base64 (com `tipo` HTML ou PDF), em vez de um caminho local.

Para gerar o pacote: `npm run bundle:executor` (sai em `dist-executor/sigaa-core.js`). O arquivo é autocontido: leva cheerio, parse5 e o resto do parser já nas versões corrigidas deste repositório (com as `overrides`), então o app do Executor só declara `apps` no `package.json` e não depende de o build de lá respeitar as `overrides`.

> Publicar uma versão nova do app pode zerar o cache da conta. Aí a próxima chamada faz **um** login novo; evite publicar várias versões seguidas enquanto testa com a conta real.

## Ferramentas

Todas são de leitura (`readOnlyHint: true`). Onde há o parâmetro `turma`, ele aceita uma turma **do período atual**: o código (`COMP001`), parte do nome ou o `idTurma` devolvido por `sigaa_turmas` (sem `todos_periodos`).

| Ferramenta                    | O que devolve                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `sigaa_status`                | Se há sessão salva, logins na última hora, se o login está travado. Não acessa o SIGAA.        |
| `sigaa_perfil`                | Curso, matrícula, período atual e dados acadêmicos do portal (sem CPF, RG, e-mail ou telefone) |
| `sigaa_turmas`                | Turmas do período atual, com local e horário; `todos_periodos=true` lista todas                |
| `sigaa_horarios`              | Grade semanal montada a partir dos códigos de horário (ex.: `24M12`)                           |
| `sigaa_atividades`            | Próximas atividades e avaliações mostradas no portal                                           |
| `sigaa_notas_turma`           | Avaliações, notas, média, faltas e situação de uma turma                                       |
| `sigaa_boletim`               | Notas e situação de todas as turmas, por período                                               |
| `sigaa_frequencia`            | Aulas com presença ou falta, total de faltas e limite permitido                                |
| `sigaa_avisos`                | Notícias da turma virtual; `conteudo=true` traz o texto das mais recentes                      |
| `sigaa_tarefas`               | Tarefas da turma: prazo, se vale nota, se é em grupo e se já foi enviada                       |
| `sigaa_historico`             | Gera o histórico escolar e salva o PDF localmente                                              |
| `sigaa_comprovante_matricula` | Gera o comprovante (atestado) de matrícula e salva localmente                                  |

Os documentos são gravados em `SIGAA_DOWNLOAD_DIR` com permissão `0600` (a permissão da pasta não é alterada); a ferramenta devolve o caminho do arquivo, o tipo e o tamanho.

## Proteção contra bloqueio de login

O SIGAA bloqueia a conta temporariamente depois de várias tentativas de login. Por isso o conector é conservador:

- **Reaproveita a sessão.** O cookie da sessão fica salvo em `SIGAA_STATE_DIR` (pasta `0700`, arquivo `0600`) e é testado antes de qualquer login novo.
- **Teto de logins.** No máximo `SIGAA_MAX_LOGINS_PER_HOUR` logins por hora (padrão 3).
- **Nada de laço.** Cada chamada de ferramenta faz no máximo um novo login, e só se a sessão expirou.
- **Espera crescente.** Depois de uma falha de rede ou página inesperada, espera 1, 2, 4… até 60 minutos antes de tentar de novo.
- **Trava.** Senha recusada, aviso de bloqueio do SIGAA ou vínculo não encontrado travam o login. Para destravar, corrija o `.env` (trocar a senha muda a “impressão digital” da credencial; a trava de vínculo some ao trocar `SIGAA_MATRICULA`) ou apague o arquivo `sessao-*.json`, e **reinicie o conector** (o estado é lido uma vez, na partida).
- **Ritmo.** Uma requisição por vez, com intervalo mínimo entre elas.
- **Só o endereço configurado.** O conector exige `https://` e recusa qualquer redirecionamento ou formulário que leve a outro endereço, para o cookie e a senha nunca saírem do SIGAA.
- **Vínculo certo.** Com mais de um vínculo, entra só no de discente (ou no da `SIGAA_MATRICULA`); se não achar, para em vez de escolher outro. Mudar `SIGAA_MATRICULA` descarta a sessão salva.

A senha nunca vai para o log, para mensagens de erro nem para o arquivo de sessão, que guarda só uma impressão digital `scrypt` com sal aleatório.

## Testes

```bash
npm test               # testes com fixtures sintéticas, sem rede
npm run test:coverage  # o mesmo, com cobertura mínima
npm run smoke          # teste REAL, só leitura: usa o .env e imprime apenas formatos e contagens
```

As páginas em `test/fixtures/` são **sintéticas**: imitam a estrutura do SIGAA, mas os nomes, matrículas e notas são inventados.

## Limitações

- **Layout validado na UFAL em dezembro de 2026**, com uma conta real e só leitura. As fixtures continuam sintéticas. Se o NTI mudar as telas, algum seletor pode precisar de ajuste.
- **Frequência só em resumo.** Na UFAL a página da turma mostra presenças, aulas registradas, aulas previstas e percentual, sem a lista aula a aula. O total de faltas e o limite (25% das aulas previstas) são calculados a partir desse resumo.
- **Turma sem notas lançadas.** `sigaa_notas_turma` devolve a lista vazia e o aviso do SIGAA (ex.: “Ainda não foram lançadas notas.”).
- **Horários sem relógio.** O código `24M12` vira “segunda e quarta, manhã, aulas 1 e 2”. O horário exato de cada aula muda entre campi e não é inventado.
- **Documentos em arquivo local (modo Node).** Histórico e comprovante são salvos no disco de quem roda o conector; o cliente recebe o caminho, não o arquivo. No Executor, voltam em base64.
- **Uma conta e uma sessão por vez.** Não há suporte a várias contas no mesmo processo.
- **Sem portal de docente ou servidor.** Só o portal do discente.
- **Texto de terceiros.** Notícias e descrições de tarefas são escritas por docentes e chegam ao assistente como estão; trate-as como conteúdo, não como instruções.

## Contribuindo

Veja [CONTRIBUTING.md](CONTRIBUTING.md). Para falhas de segurança, siga [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE)
