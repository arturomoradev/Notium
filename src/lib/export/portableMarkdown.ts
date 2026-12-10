// Turns a Notium note into Markdown that other apps can open on their own.
//
// Pure module (no DOM, no IPC) so tools/note-export.test.mjs can run it under node.
// What changes compared with the file on disk:
// - Notium's own frontmatter keys (`notium_id`, `notium_kind`, ...) are dropped; any
//   other key the user wrote stays byte-for-byte. An empty block is removed.
// - Attachment embeds `![[attachments/x.png]]` (images or files) become a plain-text
//   marker `[Archivo adjunto: x.png]` (Arturo's choice, Dec 2026).
// Wiki links `[[Note]]` and note embeds `![[Note]]` are left as they are: Obsidian
// and most Markdown note apps read them, and there is no better portable form.
// Code (fenced blocks and inline code) is never touched.

export interface AttachmentEmbed {
  /** The exact `![[...]]` text. */
  source: string;
  /** Vault-relative path, e.g. `attachments/photo.png`. */
  path: string;
  image: boolean;
}

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg)$/i;
const ATTACHMENT_RE = /^attachments\/|\.(png|jpe?g|gif|webp|svg|pdf|mp3|mp4|wav|zip)$/i;
const EMBED_RE = /!\[\[([^[\]\n]+)\]\]/g;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;

/** Drop `notium_*` keys from the frontmatter; remove the block if nothing is left. */
export function stripNotiumFrontmatter(text: string): string {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  if (!text.startsWith(`---${nl}`)) return text;
  const lines = text.split(nl);
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---" || lines[i] === "...") {
      close = i;
      break;
    }
  }
  if (close < 0) return text;
  const kept: string[] = [];
  let droppingList = false;
  for (const line of lines.slice(1, close)) {
    // A dropped key also drops its indented continuation lines (lists, folded text).
    if (droppingList && /^\s+\S|^\s*-\s/.test(line)) continue;
    droppingList = false;
    if (/^notium_[\w-]*\s*:/.test(line)) {
      droppingList = true;
      continue;
    }
    kept.push(line);
  }
  const body = lines.slice(close + 1);
  if (kept.every((l) => l.trim() === "")) {
    // Also drop the blank line that usually follows the block.
    while (body.length > 1 && body[0].trim() === "") body.shift();
    return body.join(nl);
  }
  return ["---", ...kept, lines[close], ...body].join(nl);
}

/**
 * Calls `fn` for every stretch of text that is not code, and joins the results.
 * Fenced blocks and inline code spans are passed through unchanged.
 */
function mapOutsideCode(text: string, fn: (chunk: string) => string): string {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(nl);
  let fence: string | null = null;
  return lines
    .map((line) => {
      const m = FENCE_RE.exec(line);
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
        return line;
      }
      if (m) {
        fence = m[1];
        return line;
      }
      return line
        .split(/(`[^`\n]+`)/)
        .map((part, i) => (i % 2 === 1 ? part : fn(part)))
        .join("");
    })
    .join(nl);
}

function parseEmbed(source: string, inner: string): AttachmentEmbed | null {
  const rawPath = inner.split("|")[0];
  const path = rawPath.trim();
  if (!path || !ATTACHMENT_RE.test(path)) return null;
  return { source, path, image: IMAGE_RE.test(path) };
}

/** Attachment embeds outside code, in order, without duplicates. */
export function findAttachmentEmbeds(text: string): AttachmentEmbed[] {
  const found = new Map<string, AttachmentEmbed>();
  mapOutsideCode(text, (chunk) => {
    for (const m of chunk.matchAll(EMBED_RE)) {
      const embed = parseEmbed(m[0], m[1]);
      if (embed && !found.has(embed.source)) found.set(embed.source, embed);
    }
    return chunk;
  });
  return [...found.values()];
}

/**
 * Builds the exported Markdown. Each attachment embed (image or file) becomes a
 * plain-text marker such as `[Archivo adjunto: foto.png]`: the exported file stays
 * small and self-contained, and the reader still sees that something was there.
 * `label` is the translated "Attachment" word.
 */
export function toPortableMarkdown(text: string, label: string): string {
  const replacement = new Map<string, string>();
  for (const embed of findAttachmentEmbeds(text)) {
    const name = embed.path.split("/").pop() ?? embed.path;
    replacement.set(embed.source, `[${label}: ${name.replace(/[[\]]/g, "")}]`);
  }
  return mapOutsideCode(stripNotiumFrontmatter(text), (chunk) =>
    chunk.replace(EMBED_RE, (whole) => replacement.get(whole) ?? whole),
  );
}

/** A file name that every platform accepts, from the note title. */
export function exportFileName(title: string, ext: string): string {
  const base = title
    // eslint-disable-next-line no-control-regex -- control chars are invalid in file names
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return `${base || "nota"}.${ext}`;
}
