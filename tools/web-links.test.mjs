import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initCore } from "../src/web/core.ts";
import {
  backlinks,
  graph,
  linkReferences,
  outlinks,
  repairLinks,
  snippetAround,
  unlinkedMentions,
} from "../src/web/backend/links.ts";
import { newDoc, stitchDoc, titleOf } from "../src/web/backend/state.ts";
import { attachmentPath } from "../src/web/backend/attachments.ts";

await initCore(readFileSync(new URL("../src/web/wasm/pkg/notium_wasm_bg.wasm", import.meta.url)));

const note = (id, title, body) => ({
  id,
  doc: newDoc(id, 1) + body,
  path: `notes/markdown/${title}.md`,
  rev: 0,
  updated: 0,
  deleted: false,
});
const pathOf = (n) => `notes/markdown/${titleOf(n)}.md`;
const a = note("a", "Proyecto Alfa", "Plan general.\n");
const b = note("b", "Ideas", "Ver [[proyecto alfa#Plan]] y ![[foto.webp]]\n");
const c = note("c", "Diario", "Hoy avancé en Proyecto Alfa sin enlazarlo.\n");
const notes = [a, b, c];

test("backlinks resolve case/diacritic-insensitively and ignore anchors", () => {
  const bl = backlinks(notes, pathOf, "a");
  assert.deepEqual(
    bl.map((x) => [x.source_id, x.kind]),
    [["b", "wikilink"]],
  );
});

test("outlinks mark resolved notes and synced attachments", () => {
  const out = outlinks(notes, pathOf, b, { "attachments/foto.webp": "h1" });
  const wiki = out.find((o) => !o.is_attachment);
  const att = out.find((o) => o.is_attachment);
  assert.equal(wiki.target_id, "a");
  assert.equal(att.is_resolved, true);
});

test("graph keeps orphans and one edge per resolved note link", () => {
  const self = note("d", "Solo", "Me cito: [[Solo]] y [[Nadie]]\n");
  const g = graph([...notes, self], pathOf);
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["a", "b", "c", "d"]);
  assert.deepEqual(g.edges, [["b", "a"]]);
});

test("unlinked mentions exclude linking notes and the note itself", () => {
  assert.deepEqual(
    unlinkedMentions(notes, pathOf, "a", "Proyecto Alfa").map((m) => m.source_id),
    ["c"],
  );
});

test("link references and repair rewrite only wikilinks", () => {
  assert.equal(linkReferences(notes, pathOf, "Proyecto Alfa")[0].note_id, "b");
  const { edits, result } = repairLinks(notes, "Proyecto Alfa", "Proyecto Beta");
  assert.equal(result.updated_links_count, 1);
  assert.match(edits[0].body, /\[\[Proyecto Beta#Plan\]\]/);
});

test("stitch keeps frontmatter and id like the native save", () => {
  const doc = stitchDoc(a.doc, "\n# Nuevo\n", "a", 42);
  assert.match(doc, /^---\nnotium_id: a\n/);
  assert.match(doc, /updated: 42/);
  assert.ok(doc.endsWith("---\n\n# Nuevo\n"));
});

test("snippets and attachment names match the native shape", () => {
  assert.equal(snippetAround("x".repeat(50) + "Alfa", "alfa").startsWith("…"), true);
  assert.match(attachmentPath("Mi foto (1).webp"), /^attachments\/Mifoto1-[0-9a-f]{32}\.webp$/);
});
