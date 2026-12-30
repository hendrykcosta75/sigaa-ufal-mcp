// domutils 4 parou de reexportar os helpers de tipo do domhandler. cheerio-select@2.1.0 e
// css-select@6 passam o módulo domutils inteiro como adaptador e chamam adapter.isTag.
export * from "domutils-real";
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from "domhandler";
