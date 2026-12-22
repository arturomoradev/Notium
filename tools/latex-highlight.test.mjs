import test from "node:test";
import assert from "node:assert/strict";
import { findFormulas, latexTokens } from "../src/components/editors/widgets/latexHighlight.ts";

const kinds = (src) => latexTokens(src).map((t) => `${t.kind}:${src.slice(t.from, t.to)}`);
const formulas = (...lines) => findFormulas(lines).map((s) => lines[s.row].slice(s.from, s.to));

test("each piece of a formula gets its kind", () => {
  assert.deepEqual(kinds(String.raw`$$I = \left(\text{años} + \frac{x}{12}\right)$$`), [
    "delim:$$",
    "variable:I",
    "operator:=",
    String.raw`command:\left`,
    "bracket:(",
    String.raw`command:\text`,
    "bracket:{",
    "variable:años",
    "bracket:}",
    "operator:+",
    String.raw`command:\frac`,
    "bracket:{",
    "variable:x",
    "bracket:}{",
    "number:12",
    "bracket:}",
    String.raw`command:\right`,
    "bracket:)",
    "delim:$$",
  ]);
});

test("decimals, escapes and comments", () => {
  assert.deepEqual(kinds("1.234,5+1{,}5"), ["number:1.234,5", "operator:+", "number:1{,}5"]);
  assert.deepEqual(kinds(String.raw`5\%\,\\ % nota $x$`), [
    "number:5",
    String.raw`command:\%`,
    String.raw`command:\,`,
    "command:\\\\",
    "comment:% nota $x$",
  ]);
  assert.deepEqual(kinds("x_1^{2}\\"), [
    "variable:x",
    "operator:_",
    "number:1",
    "operator:^",
    "bracket:{",
    "number:2",
    "bracket:}",
    "command:\\",
  ]);
});

test("a comment ends with its line", () => {
  assert.deepEqual(kinds("% a\nb"), ["comment:% a", "variable:b"]);
});

test("finds inline, one-line and block formulas", () => {
  assert.deepEqual(formulas("Área $x^2$ y $y$", "$$a$$", "$$", "b", "$$", "```math", "c", "```"), [
    "$x^2$",
    "$y$",
    "$$a$$",
    "$$",
    "b",
    "$$",
    "c",
  ]);
});

test("code and unclosed blocks are not formulas", () => {
  assert.deepEqual(formulas("`$x$` y $z$", "```js", "$a$", "```", "$b$"), ["$z$", "$b$"]);
  assert.deepEqual(formulas("```", "$a$"), []);
  assert.deepEqual(formulas("$$", "$a$"), ["$a$"]);
});
