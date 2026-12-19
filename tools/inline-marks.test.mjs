import test from "node:test";
import assert from "node:assert/strict";
import { findInlineMarks } from "../src/components/editors/widgets/inlineMarks.ts";
import { wrapMarkdownSelection } from "../src/components/editors/markdownFormatting.ts";

/** Marks of `text` as "cls:inner text", with `occupied` the elements drawn before them. */
function marks(text, occupied = []) {
  return findInlineMarks(
    text,
    occupied.map(([a, b]) => [a, b]),
  )
    .map((m) => `${m.cls.slice(3)}:${text.slice(m.from + m.markerLen, m.to - m.markerLen)}`)
    .sort();
}

/** Line-relative range of each inline formula `$…$`, as the live editor occupies them. */
function formulas(text) {
  return [...text.matchAll(/(?<!\$)\$([^$\n]+?)\$(?!\$)/g)].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);
}

test("bold wraps an inline formula chip and the € sign after it", () => {
  const text = "el ajuste es **negativo por $18.000$ €** en los años 1 a 3.";
  assert.deepEqual(marks(text, formulas(text)), ["bold:negativo por $18.000$ €"]);
});

test("italic and other marks wrap formulas too", () => {
  for (const [text, want] of [
    ["*negativo por $18.000$ €*", "italic:negativo por $18.000$ €"],
    ["_negativo por $18.000$ €_", "italic:negativo por $18.000$ €"],
    ["__negativo por $18.000$ €__", "bold:negativo por $18.000$ €"],
    ["~~antes $15\\%$~~", "strike:antes $15\\%$"],
    ["==total $a*b$==", "highlight:total $a*b$"],
    ["**$x$**", "bold:$x$"],
  ]) {
    assert.deepEqual(marks(text, formulas(text)), [want], text);
  }
});

test("a formula containing * or _ does not break the mark around it", () => {
  const text = "**doble $2*3$ y $a_1$**";
  assert.deepEqual(marks(text, formulas(text)), ["bold:doble $2*3$ y $a_1$"]);
});

test("markers inside an element do not count, and a mark never cuts an element in half", () => {
  const inside = "precio $a**b**c$ fin";
  assert.deepEqual(marks(inside, formulas(inside)), []);
  const half = "**abre $x** cierra$";
  assert.deepEqual(marks(half, formulas(half)), []);
});

test("marks nest in either order", () => {
  assert.deepEqual(marks("*a **b** c*"), ["bold:b", "italic:a **b** c"]);
  assert.deepEqual(marks("**a *b* c**"), ["bold:a *b* c", "italic:b"]);
  assert.deepEqual(marks("***ambos***"), ["bold:ambos", "italic:**ambos**"]);
});

test("plain cases still work", () => {
  assert.deepEqual(marks("**negrita** y *cursiva* y _cursiva_"), [
    "bold:negrita",
    "italic:cursiva",
    "italic:cursiva",
  ]);
  assert.deepEqual(marks("€**negrita**€"), ["bold:negrita"]);
  assert.deepEqual(marks("**18.000 €**"), ["bold:18.000 €"]);
});

test("CommonMark edges: no spaces just inside the markers, `_` only at word edges", () => {
  assert.deepEqual(marks("2 * 3 * 4"), []);
  assert.deepEqual(marks("** no **"), []);
  assert.deepEqual(marks("snake_case_name"), []);
  assert.deepEqual(marks("mi_var y _sí_"), ["italic:sí"]);
});

test("toolbar keeps the selection's edge spaces outside the markers", () => {
  const r = wrapMarkdownSelection("es negativo por fin", 2, 16, "**");
  assert.equal(r.doc, "es **negativo por** fin");
  assert.equal(r.anchor, 2);
  assert.equal(r.head, 20);
  const plain = wrapMarkdownSelection("a b c", 2, 3, "*");
  assert.equal(plain.doc, "a *b* c");
});
