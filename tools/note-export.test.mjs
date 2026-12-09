import test from "node:test";
import assert from "node:assert/strict";
import {
  exportFileName,
  findAttachmentEmbeds,
  stripNotiumFrontmatter,
  toPortableMarkdown,
} from "../src/lib/export/portableMarkdown.ts";

const fail = async () => {
  throw new Error("no read expected");
};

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

test("links images and attachments in link mode", async () => {
  const src = "Foto ![[attachments/mi foto.png]] y ![[attachments/doc.pdf|Factura]]\n";
  const { markdown } = await toPortableMarkdown(src, "link", fail);
  assert.equal(
    markdown,
    "Foto ![mi foto](<attachments/mi foto.png>) y [Factura](attachments/doc.pdf)\n",
  );
});

test("inlines images as data URIs and reads each once", async () => {
  let reads = 0;
  const read = async () => {
    reads++;
    return new Uint8Array([1, 2, 3]);
  };
  const src = "![[attachments/a.png]]\n![[attachments/a.png]]\n";
  const { markdown } = await toPortableMarkdown(src, "inline", read);
  assert.equal(reads, 1);
  assert.equal(markdown, "![a](data:image/png;base64,AQID)\n![a](data:image/png;base64,AQID)\n");
});

test("falls back to a link when an image cannot be read", async () => {
  const { markdown, missing } = await toPortableMarkdown("![[attachments/x.jpg]]", "inline", fail);
  assert.equal(markdown, "![x](attachments/x.jpg)");
  assert.deepEqual(missing, ["attachments/x.jpg"]);
});

test("leaves note embeds, wiki links and code alone", async () => {
  const src =
    "![[Otra nota]] [[Enlace]] `![[attachments/a.png]]`\n```\n![[attachments/b.png]]\n```\n";
  assert.deepEqual(findAttachmentEmbeds(src), []);
  const { markdown } = await toPortableMarkdown(src, "link", fail);
  assert.equal(markdown, src);
});

test("builds safe file names", () => {
  assert.equal(exportFileName('Plan: "Q1/Q2"?', "md"), "Plan Q1 Q2.md");
  assert.equal(exportFileName("  ...  ", "pdf"), "nota.pdf");
});
