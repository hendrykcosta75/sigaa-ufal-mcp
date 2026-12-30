# domutils-compat

Ponte temporária para tirar o cheerio da cadeia vulnerável (parse5 < 8.1.1, domutils ≤ 4.0.2, css-what < 8.1.0).

O `cheerio@1.2.0` (última versão publicada) ainda pede `domutils@^3` e `cheerio-select@2.1.0`, que pede `css-select@^5`. Os alertas só têm correção nas versões novas, então o `package.json` força a pilha nova por `overrides`. O único ponto que quebra é que `domutils@4` deixou de reexportar `isTag`, `hasChildren`, `isText`, `isCDATA`, `isComment` e `isDocument` do `domhandler`, e o `cheerio-select`/`css-select` usam o módulo `domutils` inteiro como adaptador.

Este pacote é o `domutils@^4` real (alias `domutils-real`) mais esses seis helpers do `domhandler@^6`, sem nenhum código próprio. Ele é instalado como o `domutils` do projeto e, pelas `overrides`, vale para a árvore toda (cheerio, cheerio-select, css-select, htmlparser2), não só para quem precisa dos helpers.

Cuidados:

- `"css-select": "^6.0.0"` nas `overrides` prende o css-select na 6 mesmo quando um cheerio futuro pedir `^7` (a 7.0.0 já existe). Ao atualizar o cheerio, revise todas as `overrides` juntas; o `test/deps.test.ts` não pega esse rebaixamento.
- `file:vendor/...` e as `overrides` só valem com este repositório como raiz. Se o pacote for publicado no npm, a pasta `vendor` fica fora do tarball e o consumidor ignora as `overrides`: antes de publicar, resolva isso (por exemplo, empacotando com esbuild).

Remover quando o cheerio publicar uma versão que dependa de `domutils@^4`/`css-select@^7`: apague esta pasta, a dependência `domutils` e as entradas de `overrides` no `package.json`, rode `npm install` e os testes.
