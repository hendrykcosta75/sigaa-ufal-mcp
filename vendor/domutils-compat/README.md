# domutils-compat

Ponte temporária para tirar o cheerio da cadeia vulnerável (parse5 < 8.1.1, domutils ≤ 4.0.2, css-what < 8.1.0).

O `cheerio@1.2.0` (última versão publicada) ainda pede `domutils@^3` e `cheerio-select@2.1.0`, que pede `css-select@^5`. Os alertas só têm correção nas versões novas, então o `package.json` força a pilha nova por `overrides`. O único ponto que quebra é que `domutils@4` deixou de reexportar `isTag`, `hasChildren`, `isText`, `isCDATA`, `isComment` e `isDocument` do `domhandler`, e o `cheerio-select`/`css-select` usam o módulo `domutils` inteiro como adaptador.

Este pacote é o `domutils@^4` real mais esses seis helpers do `domhandler@^6`, sem nenhum código próprio. Ele só entra no lugar do `domutils` dentro do `cheerio-select` e do `css-select`.

Remover quando o cheerio publicar uma versão que dependa de `domutils@^4`/`css-select@^7`: apague esta pasta e as entradas de `overrides` no `package.json`, rode `npm install` e os testes.
