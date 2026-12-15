import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {
  EMPTY_LINE,
  backspace,
  closeBrackets,
  evaluateLine,
  insert,
  moveLeft,
  moveRight,
  moveVertical,
  keypad,
  noteFormula,
  noteResultOnly,
  showResult,
} from "../src/components/editors/calc/sciCalc.ts";

const S = { angle: "deg", fractions: "auto", fix: null };
const type = (...pieces) => pieces.reduce((l, p) => insert(l, p), EMPTY_LINE);
const run = (text, settings = S, memory = {}, ans = new Decimal(0)) => {
  const r = evaluateLine(text, "es", settings, memory, ans, { random: () => 0.5 });
  assert.ok(r.ok, `${text}: ${JSON.stringify(r)}`);
  return showResult(r.value, r.inexact, "auto", "es", settings);
};

test("keys build LaTeX with the caret in the right slot", () => {
  let l = type("3", "\\frac{#}{@}", "4");
  assert.equal(l.text, "\\frac{3}{4}");
  l = type("\\sqrt{@}", "2");
  assert.deepEqual(l, { text: "\\sqrt{2}", caret: 7 });
  assert.equal(moveRight(l).caret, 8);
  l = type("5", "\\binom{#}{@}", "2");
  assert.equal(l.text, "\\binom{5}{2}");
  l = type("\\frac{#}{@}");
  assert.deepEqual(l, { text: "\\frac{}{}", caret: 6 });
  assert.equal(moveRight(l).caret, 8);
});

test("arrows skip whole commands and DEL removes them", () => {
  const l = type("2", "\\times ", "\\pi ");
  assert.equal(moveLeft(l).caret, 8);
  assert.equal(moveLeft(moveLeft(l)).caret, 1);
  assert.equal(backspace(l).text, "2\\times ");
  assert.equal(backspace(backspace(l)).text, "2");
  assert.equal(backspace(type("\\sin(@)")).text, "");
  assert.equal(backspace(type("\\frac{#}{@}")).text, "");
});

test("the calculator computes like a scientific one", () => {
  assert.equal(run("2+3\\times 4"), "14");
  assert.equal(run("1\\div 3"), "\\frac{1}{3}");
  assert.equal(run("\\sin(30"), "0{,}5");
  assert.equal(run("\\sin(30)", { ...S, angle: "rad" }), "-0{,}9880316241");
  assert.equal(run("5\\binom{5}{2}"), "50");
  assert.equal(run("\\mathrm{Ans}+1", S, {}, new Decimal(41)), "42");
  assert.equal(run("2A", S, { A: new Decimal(6) }), "12");
  assert.equal(run("\\operatorname{RanInt}(1,\\,10)"), "6");
  const pol = evaluateLine("\\operatorname{Pol}(1,\\,1)", "es", S, {}, new Decimal(0));
  assert.ok(pol.ok && pol.pair);
  assert.equal(pol.pair[1].toFixed(6), "45.000000");
  assert.equal(closeBrackets("\\sin(\\cos(0"), "\\sin(\\cos(0))");
});

test("result forms: decimal, fraction, mixed, ENG, FACT, °′″", () => {
  const v = new (Decimal.clone({ precision: 40 }))(7).div(3);
  assert.equal(showResult(v, false, "decimal", "es", S), "2{,}333333333");
  assert.equal(showResult(v, false, "mixed", "es", S), "2\\tfrac{1}{3}");
  assert.equal(showResult(new Decimal(12345), false, { eng: 0 }, "es", S), "12{,}345\\times10^{3}");
  assert.equal(showResult(new Decimal(360), false, "fact", "es", S), "2^{3}\\times 3^{2}\\times 5");
  assert.equal(showResult(new Decimal(2.5), false, "dms", "es", S), "2^\\circ 30'\\,0''");
  assert.equal(showResult(v, false, "auto", "es", { ...S, fix: 2 }), "\\frac{7}{3}");
  assert.equal(showResult(v, true, "auto", "es", { ...S, fix: 2 }), "2{,}33");
});

test("note formulas compute the same in the note (radians, no calculator memory)", () => {
  const ans = new Decimal(5);
  assert.equal(
    noteFormula("\\sin(30)", "\\frac{1}{2}", "es", S, {}, ans),
    "\\sin(30^\\circ)=\\frac{1}{2}",
  );
  assert.equal(
    noteFormula("\\sin(2A)", "0{,}5", "es", S, { A: new Decimal(15) }, ans),
    "\\sin(\\left(2\\cdot 15\\right)^\\circ)=0{,}5",
  );
  assert.equal(noteFormula("\\mathrm{Ans}\\times 2", "10", "es", S, {}, ans), "5\\times 2=10");
  assert.equal(noteFormula("\\arcsin(0{,}5)", "30", "es", S, {}, ans), "\\arcsin(0{,}5)=30^\\circ");
  assert.equal(noteFormula("\\sum_{x=1}^{3}x", "6", "es", S, {}, ans), "\\sum_{x=1}^{3}x=6");
});

test("SHIFT+INSERT writes only the result", () => {
  const insertKey = keypad("es").top.find((k) => k.id === "insert");
  assert.deepEqual(insertKey.base, { label: "INSERT", command: "insertNote" });
  assert.deepEqual(insertKey.shift, { label: "RESULT", command: "insertResult" });
  assert.equal(noteResultOnly("3\\times 4", "12", S), "12");
  assert.equal(noteResultOnly("\\frac{1}{3}", "\\frac{1}{3}", S), "\\frac{1}{3}");
  // An angle keeps its degree sign, as it does in the full formula.
  assert.equal(noteResultOnly("\\arcsin(0{,}5)", "30", S), "30^\\circ");
  assert.equal(noteResultOnly("\\arcsin(0{,}5)", "0{,}52", { ...S, angle: "rad" }), "0{,}52");
  assert.equal(noteResultOnly("\\sin(\\arcsin(1))", "1", S), "1");
});

test("up/down move between numerator and denominator", () => {
  const l = type("1+", "\\frac{#}{@}", "5"); // 1+\frac{5|}{}
  assert.equal(l.text, "1+\\frac{5}{}");
  assert.equal(moveVertical(l, true), l);
  const down = moveVertical(l, false);
  assert.equal(down.caret, l.text.length - 1);
  assert.equal(moveVertical(down, true).caret, l.caret);
  assert.equal(moveVertical({ text: "1+2", caret: 3 }, true), null);
});
