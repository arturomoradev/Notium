import test from "node:test";
import assert from "node:assert/strict";
import { MASK, maskInline, proseLines } from "../src/lib/proofread/prose.ts";
import { expansionOf } from "../src/lib/proofread/shortcuts.ts";

const visible = (s) => s.replaceAll(MASK, " ").replace(/ +/g, " ").trim();

test("keeps prose and blanks code, math, links, tags and URLs at the same length", () => {
  const line =
    "Mira `cdigo` y $x^2$ en [[Notta]] con [enlace](https://ejemplo.com/pagg) #etiketa https://x.com/aa y src/lib/prose.ts";
  const masked = maskInline(line);
  assert.equal(masked.length, line.length);
  assert.equal(visible(masked), "Mira y en con [enlace y");
});

test("skips frontmatter, fenced code, display math and tables", () => {
  const doc = [
    "---",
    "notium_id: abc",
    "tags: [uno]",
    "---",
    "# Títullo",
    "```js",
    "const fallo = 1;",
    "```",
    "$$",
    "\\frac{a}{b}",
    "$$",
    "| Celda | =SUMA(A1:A2) |",
    "Texto normal.",
    "",
  ].join("\n");
  const lines = proseLines(doc);
  assert.deepEqual(
    lines.map((l) => visible(l.text)),
    ["# Títullo", "Texto normal."],
  );
  // Offsets point at the line in the document.
  for (const l of lines)
    assert.equal(doc.slice(l.from, l.from + l.text.length).length, l.text.length);
  assert.equal(doc.slice(lines[0].from, lines[0].from + 9), "# Títullo");
});

test("blanks emphasis markers but keeps list bullets", () => {
  assert.equal(visible(maskInline("**Hola**, _mundo_ y ~~no~~")), "Hola , mundo y no");
  assert.equal(maskInline("* item con *cursiva*").slice(0, 2), "* ");
});

test("offsets survive emoji and accents (UTF-16)", () => {
  const doc = "🌳 árbol\n\nsegunda línea";
  const lines = proseLines(doc);
  assert.equal(lines[1].from, doc.indexOf("segunda"));
});

test("joins soft-wrapped lines into one paragraph, not headings or list items", () => {
  const doc = "# Título\nPrimera línea (que\nsigue aquí).\n- uno\n- dos\n\nOtro";
  assert.deepEqual(
    proseLines(doc).map((l) => l.text),
    ["# Título", "Primera línea (que\nsigue aquí).", "- uno", "- dos", "Otro"],
  );
});

test("joins the lines of a blockquote paragraph", () => {
  const doc = "> Texto (que\n> sigue) aquí\n> - lista\n\nFin";
  assert.deepEqual(
    proseLines(doc).map((l) => l.text),
    ["> Texto (que\n> sigue) aquí", "> - lista", "Fin"],
  );
});

test("masks multi-backtick code and lone extensions", () => {
  assert.equal(
    visible(maskInline("Usa ```` ```math ```` y un .json o .css aquí")),
    "Usa y un o aquí",
  );
});

test("an unclosed fence hides the rest of the note", () => {
  const lines = proseLines("Antes\n```\nfallo\nfallo");
  assert.deepEqual(
    lines.map((l) => l.text),
    ["Antes"],
  );
});

test("text shortcuts keep the case typed", () => {
  const map = new Map([
    ["q", "que"],
    ["tqm", "te quiero mucho"],
    ["Ntm", "Notium"],
  ]);
  assert.equal(expansionOf("q", map), "que");
  assert.equal(expansionOf("Q", map), "Que");
  assert.equal(expansionOf("TQM", map), "TE QUIERO MUCHO");
  assert.equal(expansionOf("Ntm", map), "Notium");
  assert.equal(expansionOf("ntm", map), null, "keys with capitals match exactly");
  assert.equal(expansionOf("qq", map), null);
});

test("learning: thresholds, shortcuts and suggestion ranking", async () => {
  const learn = await import("../src/lib/proofread/learn.ts");
  const data = new Map();
  learn.useStore({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  });
  assert.equal(learn.wordIgnored("Tauri"), false);
  assert.equal(learn.wordIgnored("tauri"), false);
  assert.equal(learn.wordIgnored("TAURI"), true, "third time, any case");
  assert.equal(learn.wordIgnored("tauri"), false, "the counter starts again");
  for (let i = 1; i < learn.RULE_THRESHOLD; i++)
    assert.equal(learn.ruleDismissed("es.punct.comma_before_pero"), false);
  assert.equal(learn.ruleDismissed("es.punct.comma_before_pero"), true);
  assert.equal(learn.fixChosen("xq", "porque"), false);
  assert.equal(learn.fixChosen("Xq", "Porque"), false);
  assert.equal(learn.fixChosen("xq", "porque"), true);
  assert.equal(learn.fixChosen("que", "que"), false);

  learn.learnVocabulary(["Cansino y cansino", "otra cosa"]);
  assert.deepEqual(learn.rankSuggestions("cancion", ["canción", "cansino", "canon"]), [
    "canción",
    "cansino",
    "canon",
  ]);
  assert.deepEqual(learn.rankSuggestions("cansno", ["canon", "cansino"]), ["cansino", "canon"]);
  assert.ok(learn.vocabularySize() >= 3);
  learn.forgetLearning();
  assert.equal(learn.vocabularySize(), 0);
  learn.setLearnWordsAutomatically(false);
  assert.equal(learn.learnWordsAutomatically(), false);
});

test("language marks set the language of the note and of paragraphs", () => {
  const doc = [
    "<!-- lang: en -->",
    "First paragraph in English",
    "",
    "<!-- lang: es --> Este párrafo va en español",
    "y sigue aquí.",
    "",
    "- <!-- lang: auto --> Lista automática",
    "",
    "Otro en inglés por la nota",
  ].join("\n");
  const lines = proseLines(doc);
  assert.deepEqual(
    lines.map((l) => [l.lang, l.text.trim().split(/\s+/)[0]]),
    [
      ["en", "First"],
      ["es", "Este"],
      ["", "-"],
      ["en", "Otro"],
    ],
  );
  // The mark is blanked with spaces (not MASK) at the same length.
  const p = lines[1];
  assert.equal(p.text.length, doc.slice(p.from).indexOf("aquí.") + "aquí.".length);
  assert.ok(!p.text.includes(MASK));
});
