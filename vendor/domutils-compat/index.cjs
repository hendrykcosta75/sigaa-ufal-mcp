"use strict";
// Versão CommonJS de index.js (mesmo conteúdo).
const domutils = require("domutils-real");
const domhandler = require("domhandler");

module.exports = {
  ...domutils,
  hasChildren: domhandler.hasChildren,
  isCDATA: domhandler.isCDATA,
  isComment: domhandler.isComment,
  isDocument: domhandler.isDocument,
  isTag: domhandler.isTag,
  isText: domhandler.isText,
};
