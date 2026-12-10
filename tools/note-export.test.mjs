import test from "node:test";
import assert from "node:assert/strict";
import {
  exportFileName,
  findAttachmentEmbeds,
  stripNotiumFrontmatter,
  toPortableMarkdown,
} from "../src/lib/export/portableMarkdown.ts";

test("drops only Notium's frontmatter keys", () => {
  const src = "---\nnotium_id: abc\ntags: [a]\nnotium_kind: checklist\n---\n# Hola\n";
  assert.equal(stripNotiumFrontmatter(src), "---\ntags: [a]\n---\n# Hola\n");
});

test("removes a frontmatter block left empty", () => {
  assert.equal(stripNotiumFrontmatter("---\nnotium_id: abc\n---\n\n# Hola\n"), "# Hola\n");
  assert.equal(stripNotiumFrontmatter("---\r\nnotium_id: x\r\n---\r\nA"), "A");
});

test("keeps notes without frontmatter untouched", () => {
  assert.equal(stripNotiumFrontmatter("# Hola\n---\n"), "# Hola\n---\n");
});

test("replaces attachments with a plain-text marker", () => {
  const src = "Foto ![[attachments/mi foto.png]] y ![[attachments/doc.pdf|Factura]]\n";
  assert.equal(
    toPortableMarkdown(src, "Archivo adjunto"),
    "Foto [Archivo adjunto: mi foto.png] y [Archivo adjunto: doc.pdf]\n",
  );
});

test("leaves note embeds, wiki links and code alone", () => {
  const src =
    "![[Otra nota]] [[Enlace]] `![[attachments/a.png]]`\n```\n![[attachments/b.png]]\n```\n";
  assert.deepEqual(findAttachmentEmbeds(src), []);
  assert.equal(toPortableMarkdown(src, "Adjunto"), src);
});

test("builds safe file names", () => {
  assert.equal(exportFileName('Plan: "Q1/Q2"?', "md"), "Plan Q1 Q2.md");
  assert.equal(exportFileName("  ...  ", "pdf"), "nota.pdf");
});

test("darkens dark-theme accents until they read on white", async () => {
  const { contrastOnWhite, parseColor, printAccentVars, readableOnWhite } =
    await import("../src/lib/export/printColors.ts");
  assert.equal(readableOnWhite("#000"), "#000000");
  assert.equal(readableOnWhite("#1a56db"), "#1a56db"); // already fine on white
  const fixed = readableOnWhite("#e5c07b");
  assert.ok(contrastOnWhite(parseColor(fixed)) >= 4.5);
  assert.ok(contrastOnWhite(parseColor(readableOnWhite("#e5c07b", 4.5))) < 6); // not black
  assert.deepEqual(
    Object.keys(printAccentVars({ bg: "#282c34", h1: "#e06c75", text: "#abb2bf" })),
    ["--ed-h1"],
  );
  assert.equal(readableOnWhite("not a colour"), null);
});
