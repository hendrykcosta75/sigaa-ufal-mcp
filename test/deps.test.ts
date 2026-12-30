import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as domutils from "domutils";
import { loadHtml } from "../src/parsers/jsf.js";

const require = createRequire(import.meta.url);

function installed(pkg: string): number[] {
  const { version } = JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, "utf8")) as {
    version: string;
  };
  return version.split(/[.-]/).slice(0, 3).map(Number);
}

function atLeast(actual: number[], min: number[]): boolean {
  for (let i = 0; i < min.length; i++) {
    if ((actual[i] ?? 0) !== min[i]) return (actual[i] ?? 0) > min[i]!;
  }
  return true;
}

describe("dependências HTML corrigidas (alertas do Dependabot)", () => {
  it.each([
    ["parse5", [8, 1, 1]],
    ["parse5-htmlparser2-tree-adapter", [8, 0, 2]],
    ["parse5-parser-stream", [8, 1, 1]],
    ["domutils-real", [4, 1, 2]],
    ["css-what", [8, 1, 0]],
    ["domhandler", [6, 0, 1]],
  ])("%s instalado na versão com correção", (pkg, min) => {
    expect(atLeast(installed(pkg), min)).toBe(true);
  });

  it("domutils-compat expõe os helpers de tipo no ESM e no CommonJS", () => {
    const cjs = require("domutils") as typeof domutils;
    for (const mod of [domutils, cjs]) {
      expect(typeof mod.isTag).toBe("function");
      expect(typeof mod.hasChildren).toBe("function");
      expect(typeof mod.isText).toBe("function");
      expect(typeof mod.findAll).toBe("function");
    }
  });

  it("seletores do cheerio funcionam sobre a pilha nova", () => {
    const $ = loadHtml(
      '<table><tr><td class="a">1</td><td>2</td></tr></table><p>x<br>y</p><a href="/b">b</a>',
    );
    expect($("td.a").text()).toBe("1");
    expect($("td:nth-child(2)").text()).toBe("2");
    expect($("tr > td").length).toBe(2);
    expect($("a[href^='/']").attr("href")).toBe("/b");
    expect($("p").text()).toBe("xy");
  });
});
