import test from "node:test";
import assert from "node:assert/strict";
import {
  editMarkdownTable,
  insertMarkdown,
  moveMarkdownTableLine,
  isolateMarkdownFrontmatter,
  stitchMarkdownFrontmatter,
  stripMarkdown,
  toggleMarkdownPrefix,
  wrapMarkdownSelection,
} from "../src/components/editors/markdownFormatting.ts";
import {
  COMMANDS_BY_ID,
  DEFAULT_TOOLBAR,
  TOOLBAR_COMMANDS,
} from "../src/components/editors/toolbar.ts";

test("toolbar formatting wraps at the current selection and leaves an empty cursor inside markers", () => {
  for (const [name, marker] of [
    ["bold", "**"],
    ["italic", "*"],
    ["strike", "~~"],
    ["highlight", "=="],
    ["code", "`"],
  ]) {
    const empty = wrapMarkdownSelection("before after", 7, 7, marker);
    assert.equal(empty.doc, `before ${marker}${marker}after`, name);
    assert.equal(empty.anchor, 7 + marker.length, name);
    const selected = wrapMarkdownSelection("before text after", 7, 11, marker);
    assert.equal(selected.doc, `before ${marker}text${marker} after`, name);
  }
});

test("internal link and embed insert both delimiters with cursor at +2 and +3", () => {
  const link = insertMarkdown("abc", 1, 1, "[[]]", 2);
  assert.deepEqual(link, { doc: "a[[]]bc", anchor: 3, head: 3 });
  const embed = insertMarkdown("abc", 1, 1, "![[]]", 3);
  assert.deepEqual(embed, { doc: "a![[]]bc", anchor: 4, head: 4 });
});

test("tag, heading, quote, external link, and attachment insertion remain at the cursor", () => {
  assert.equal(insertMarkdown("xy", 1, 1, "#", 1).doc, "x#y");
  assert.equal(toggleMarkdownPrefix("first\nsecond", 8, 8, "# ").doc, "first\n# second");
  assert.equal(toggleMarkdownPrefix("quote", 2, 2, "> ").doc, "> quote");
  assert.equal(insertMarkdown("xy", 1, 1, "[texto](https://)", 1).doc, "x[texto](https://)y");
  assert.equal(
    insertMarkdown("xy", 1, 1, "![[attachments/a.png]]", 22).doc,
    "x![[attachments/a.png]]y",
  );
});

test("bullet, numbered, and task prefixes toggle on the selected line", () => {
  for (const prefix of ["- ", "1. ", "- [ ] "]) {
    const added = toggleMarkdownPrefix("top\ntarget", 6, 6, prefix);
    assert.equal(added.doc, `top\n${prefix}target`);
    const removed = toggleMarkdownPrefix(added.doc, added.anchor, added.head, prefix);
    assert.equal(removed.doc, "top\ntarget");
  }
});

test("indent and outdent operate on leading spaces rather than byte zero", () => {
  const indented = toggleMarkdownPrefix("one\ntwo", 5, 5, "  ");
  assert.equal(indented.doc, "one\n  two");
  const outdented = toggleMarkdownPrefix(indented.doc, indented.anchor, indented.head, "  ");
  assert.equal(outdented.doc, "one\ntwo");
});

test("Markdown table row/column tools add and remove cells around the cursor", () => {
  const table = "| A | B |\n| --- | --- |\n| x | y |";
  const position = table.lastIndexOf("x") + 1;
  assert.equal(editMarkdownTable(table, position, "add-row")?.doc.split("\n").length, 4);
  assert.equal(
    editMarkdownTable(table, position, "add-column")?.doc,
    "| A |  | B |\n| --- | --- | --- |\n| x |  | y |",
  );
  assert.equal(editMarkdownTable(table, position, "delete-row")?.doc, "| A | B |\n| --- | --- |");
  assert.equal(editMarkdownTable(table, position, "delete-column")?.doc, "| B |\n| --- |\n| y |");
  assert.equal(editMarkdownTable(table, position, "delete-table")?.doc, "");
});

// The table the toolbar inserts, inside a note.
const NOTE =
  "Intro\n\n| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n\nFin";
const at = (doc, text) => doc.indexOf(text) + 1;
const tableOf = (doc) => doc.split("\n").filter((l) => l.startsWith("|"));
/** The cell text under the returned caret. */
const cellAtCaret = (edit) => {
  const line = edit.doc.slice(0, edit.anchor).split("\n").length - 1;
  const text = edit.doc.split("\n")[line];
  const start = edit.doc.lastIndexOf("\n", edit.anchor - 1) + 1;
  const local = edit.anchor - start;
  const cut = text.slice(0, local).split("|").length - 2;
  return text.split("|")[cut + 1].trim();
};

test("table tools: add row goes below the current row, or below the header", () => {
  let e = editMarkdownTable(NOTE, at(NOTE, "4"), "add-row");
  assert.deepEqual(tableOf(e.doc).slice(3, 6), ["| 4 | 5 | 6 |", "|  |  |  |", "| 7 | 8 | 9 |"]);
  assert.equal(e.doc.slice(0, e.anchor).split("\n").length - 1, 6); // caret on the new row
  e = editMarkdownTable(NOTE, at(NOTE, "A"), "add-row");
  assert.equal(tableOf(e.doc)[2], "|  |  |  |");
  e = editMarkdownTable(NOTE, at(NOTE, "---"), "add-row");
  assert.equal(tableOf(e.doc)[2], "|  |  |  |");
  assert.ok(e.doc.endsWith("\n\nFin"));
});

test("table tools: add column goes right of the current one", () => {
  const e = editMarkdownTable(NOTE, at(NOTE, "5"), "add-column");
  assert.deepEqual(tableOf(e.doc).slice(0, 3), [
    "| A | B |  | C |",
    "| --- | --- | --- | --- |",
    "| 1 | 2 |  | 3 |",
  ]);
});

test("table tools: rows can be deleted from anywhere, header included", () => {
  let doc = NOTE;
  // Delete rows repeatedly from the caret each operation leaves: must never get stuck.
  let e = editMarkdownTable(doc, at(doc, "4"), "delete-row");
  assert.deepEqual(tableOf(e.doc).slice(2), ["| 1 | 2 | 3 |", "| 7 | 8 | 9 |"]);
  assert.equal(cellAtCaret(e), "7");
  e = editMarkdownTable(e.doc, e.anchor, "delete-row");
  assert.deepEqual(tableOf(e.doc).slice(2), ["| 1 | 2 | 3 |"]);
  assert.equal(cellAtCaret(e), "1");
  // On the header, the first body row takes its place.
  doc = e.doc;
  e = editMarkdownTable(doc, at(doc, "B"), "delete-row");
  assert.deepEqual(tableOf(e.doc), ["| 1 | 2 | 3 |", "| --- | --- | --- |"]);
  assert.equal(editMarkdownTable(e.doc, e.anchor, "delete-row"), null);
});

test("table tools: columns can be deleted until one is left; caret stays in the table", () => {
  let e = editMarkdownTable(NOTE, at(NOTE, "C"), "delete-column");
  assert.equal(tableOf(e.doc)[2], "| 1 | 2 |");
  assert.equal(cellAtCaret(e), "B");
  e = editMarkdownTable(e.doc, e.anchor, "delete-column");
  assert.deepEqual(tableOf(e.doc), ["| A |", "| --- |", "| 1 |", "| 4 |", "| 7 |"]);
  assert.equal(editMarkdownTable(e.doc, e.anchor, "delete-column"), null);
});

test("table tools: chains of operations keep working from the caret they leave", () => {
  let doc = "|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n|  |  |  |\n";
  let pos = doc.indexOf("\n| ", 30) + 2; // first body cell, where the toolbar leaves it
  for (const op of [
    "add-row",
    "add-column",
    "delete-row",
    "delete-column",
    "delete-row",
    "delete-row",
    "add-column",
    "delete-column",
    "delete-row",
  ]) {
    const e = editMarkdownTable(doc, pos, op);
    assert.ok(e, `${op} should apply`);
    doc = e.doc;
    pos = e.anchor;
  }
  assert.equal(tableOf(doc).length, 2); // header + delimiter left
});

test("table tools: formulas follow the rows and columns they point at", () => {
  const doc =
    "| Mes | Importe |\n| --- | --- |\n| Ene | 10 |\n| Feb | 20 |\n| Total | =SUM(B2:B3) |";
  // Add a row below Feb: the Total grows into it.
  let e = editMarkdownTable(doc, doc.indexOf("Feb") + 1, "add-row");
  assert.ok(e.doc.endsWith("| Total | =SUM(B2:B4) |"), e.doc);
  // Delete Ene: the range shrinks.
  e = editMarkdownTable(doc, doc.indexOf("Ene") + 1, "delete-row");
  assert.ok(e.doc.endsWith("| Total | =SUM(B2:B2) |"), e.doc);
  // Insert a column after A: B moves to C.
  e = editMarkdownTable(doc, doc.indexOf("Ene") + 1, "add-column");
  assert.ok(e.doc.endsWith("| Total |  | =SUM(C2:C3) |"), e.doc);
});

test("table tools: escaped pipes stay inside their cell", () => {
  const doc = "| a \\| b | c |\n| --- | --- |\n| x | y |";
  const e = editMarkdownTable(doc, at(doc, "c"), "delete-column");
  assert.equal(tableOf(e.doc)[0], "| a \\| b |");
});

test("frontmatter envelope is isolated from byte zero and exactly re-stitched", () => {
  const original = "---\r\ntitle: Keep\r\nnotium_id: id-1\r\nunknown: preserve\r\n---\r\n# body";
  const { envelope, body } = isolateMarkdownFrontmatter(original);
  assert.equal(body, "# body");
  assert.ok(envelope.startsWith("---\r\ntitle: Keep\r\n"));
  assert.equal(stitchMarkdownFrontmatter(original, "# changed", "id-1"), envelope + "# changed");
});

test("default toolbar keeps its order and every command has a unique id and an action", () => {
  assert.deepEqual(DEFAULT_TOOLBAR, [
    "undo",
    "redo",
    "note-link",
    "embed",
    "tag",
    "attachment",
    "heading",
    "bold",
    "italic",
    "strike",
    "highlight",
    "code",
    "quote",
    "comment",
    "link",
    "bullet-list",
    "ordered-list",
    "checklist",
    "indent",
    "outdent",
    "math-pad",
    "configure",
  ]);
  assert.equal(COMMANDS_BY_ID.size, TOOLBAR_COMMANDS.length, "command ids are unique");
  // Only "configure" has no engine action: the store opens the config panel for it.
  assert.deepEqual(
    TOOLBAR_COMMANDS.filter((c) => !c.run).map((c) => c.id),
    ["configure"],
  );
  for (const id of ["table", "codeblock", "hr", "math-block", "recalc", "footnote"])
    assert.ok(COMMANDS_BY_ID.has(id), id);
});

test("table menu: add above / left, move, duplicate", () => {
  let e = editMarkdownTable(NOTE, at(NOTE, "4"), "add-row-above");
  assert.deepEqual(tableOf(e.doc).slice(2, 5), ["| 1 | 2 | 3 |", "|  |  |  |", "| 4 | 5 | 6 |"]);
  assert.equal(editMarkdownTable(NOTE, at(NOTE, "A"), "add-row-above"), null);
  e = editMarkdownTable(NOTE, at(NOTE, "5"), "add-column-left");
  assert.equal(tableOf(e.doc)[0], "| A |  | B | C |");
  e = editMarkdownTable(NOTE, at(NOTE, "4"), "move-row-up");
  assert.deepEqual(tableOf(e.doc).slice(2), ["| 4 | 5 | 6 |", "| 1 | 2 | 3 |", "| 7 | 8 | 9 |"]);
  assert.equal(cellAtCaret(e), "4");
  e = editMarkdownTable(NOTE, at(NOTE, "7"), "move-row-down");
  assert.equal(e, null);
  e = editMarkdownTable(NOTE, at(NOTE, "B"), "move-column-right");
  assert.deepEqual(tableOf(e.doc).slice(0, 3), [
    "| A | C | B |",
    "| --- | --- | --- |",
    "| 1 | 3 | 2 |",
  ]);
  assert.equal(cellAtCaret(e), "B");
  assert.equal(editMarkdownTable(NOTE, at(NOTE, "A"), "move-column-left"), null);
  e = editMarkdownTable(NOTE, at(NOTE, "4"), "duplicate-row");
  assert.deepEqual(tableOf(e.doc).slice(3, 5), ["| 4 | 5 | 6 |", "| 4 | 5 | 6 |"]);
  e = editMarkdownTable(NOTE, at(NOTE, "B"), "duplicate-column");
  assert.equal(tableOf(e.doc)[0], "| A | B | B | C |");
});

test("table menu: dragging a row or column anywhere", () => {
  let e = moveMarkdownTableLine(NOTE, at(NOTE, "7"), "row", 1);
  assert.deepEqual(tableOf(e.doc).slice(2), ["| 7 | 8 | 9 |", "| 1 | 2 | 3 |", "| 4 | 5 | 6 |"]);
  e = moveMarkdownTableLine(NOTE, at(NOTE, "A"), "col", 2);
  assert.deepEqual(tableOf(e.doc).slice(0, 3), [
    "| B | C | A |",
    "| --- | --- | --- |",
    "| 2 | 3 | 1 |",
  ]);
  assert.equal(moveMarkdownTableLine(NOTE, at(NOTE, "A"), "col", 0), null);
});

test("table menu: formulas follow the cells when rows and columns move", () => {
  const doc =
    "| Item | Precio | Uds | Total |\n| --- | --- | --- | --- |\n| a | 2 | 3 | =B2*C2 |\n| b | 5 | 1 | =B3*C3 |\n| Suma |  |  | =SUM(D2:D3) |";
  let e = editMarkdownTable(doc, at(doc, "b |"), "move-row-up");
  assert.deepEqual(tableOf(e.doc).slice(2), [
    "| b | 5 | 1 | =B2*C2 |",
    "| a | 2 | 3 | =B3*C3 |",
    "| Suma |  |  | =SUM(D2:D3) |",
  ]);
  e = editMarkdownTable(doc, at(doc, "Precio"), "move-column-right");
  assert.equal(tableOf(e.doc)[2], "| a | 3 | 2 | =C2*B2 |");
  // A duplicated row points at its own cells; the total grows to take it in.
  e = editMarkdownTable(doc, at(doc, "b |"), "duplicate-row");
  assert.deepEqual(tableOf(e.doc).slice(3), [
    "| b | 5 | 1 | =B3*C3 |",
    "| b | 5 | 1 | =B4*C4 |",
    "| Suma |  |  | =SUM(D2:D4) |",
  ]);
});

test("table menu: sort orders body rows by the column, formula results included", () => {
  const doc = "| N | V |\n| --- | --- |\n| pera | 10 |\n| Ábaco | 2 |\n|  | 7 |\n| zeta | =B3*2 |";
  let e = editMarkdownTable(doc, at(doc, "N"), "sort-asc");
  assert.deepEqual(
    tableOf(e.doc)
      .slice(2)
      .map((l) => l.split("|")[1].trim()),
    ["Ábaco", "pera", "zeta", ""],
  );
  e = editMarkdownTable(doc, at(doc, "V"), "sort-desc");
  // zeta = 2*2 = 4; its reference follows Ábaco to row 5.
  assert.deepEqual(tableOf(e.doc).slice(2), [
    "| pera | 10 |",
    "|  | 7 |",
    "| zeta | =B5*2 |",
    "| Ábaco | 2 |",
  ]);
  assert.equal(tableOf(e.doc)[0], "| N | V |");
});

test("table menu: alignment toggles on the delimiter row", () => {
  let e = editMarkdownTable(NOTE, at(NOTE, "5"), "align-center");
  assert.equal(tableOf(e.doc)[1], "| --- | :---: | --- |");
  e = editMarkdownTable(e.doc, e.anchor, "align-right");
  assert.equal(tableOf(e.doc)[1], "| --- | ---: | --- |");
  e = editMarkdownTable(e.doc, e.anchor, "align-right");
  assert.equal(tableOf(e.doc)[1], "| --- | --- | --- |");
});

test("stripMarkdown leaves plain text line by line", () => {
  assert.equal(
    stripMarkdown("# Título\n- [ ] **a** y *b*\n> [!note] cita\n\n1. ==uno== ~~dos~~ `x`"),
    "Título\na y b\ncita\n\n1. uno dos x",
  );
  assert.equal(stripMarkdown("[[Nota|alias]] [[Ideas]] [web](https://e.com)"), "alias Ideas web");
  assert.equal(stripMarkdown("```js\nconst a = b * c * d;\n```"), "const a = b * c * d;");
  assert.equal(stripMarkdown("snake_case 2 * 3 * 4 a-b"), "snake_case 2 * 3 * 4 a-b");
});
