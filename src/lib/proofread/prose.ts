// Which parts of a Markdown note are prose for the proofreader
// (docs/SPELLCHECK_PLAN.md §3.3). Each line comes back with everything that is
// not prose replaced by MASK characters of the same UTF-16 length, so the
// checker's offsets stay valid in the editor. The rules treat a masked span as
// an opaque word (crates/notium-core/src/proofread/rules.rs, `MASK`).

import { APP_SCHEMES } from "../links/externalLinks.ts";

/** Language the user set for a text: Spanish, English or automatic (""). */
export type ProseLang = "" | "es" | "en";

/** A line to check: its document offset and its text with non-prose blanked. */
export interface ProseLine {
  from: number;
  text: string;
  /** Set by a language mark (see `LANG_MARK`); "" detects it per sentence. */
  lang: ProseLang;
}

/**
 * Language mark, an HTML comment other Markdown apps hide: `<!-- lang: en -->`
 * alone on a line sets the language of everything below it (at the top: the
 * whole note); at the start of a paragraph, of that paragraph only. `auto`
 * goes back to detecting it.
 */
export const LANG_MARK = /<!--\s*lang:\s*(es|en|auto)\s*-->[ \t]?/gi;
const LANG_LINE = /^\s*<!--\s*lang:\s*(es|en|auto)\s*-->\s*$/i;

const langOf = (code: string): ProseLang => {
  const c = code.toLowerCase();
  return c === "es" || c === "en" ? c : "";
};

/** Language set by a mark alone on `line`, or null if the line is not one. */
export function langLine(line: string): ProseLang | null {
  const m = LANG_LINE.exec(line);
  return m ? langOf(m[1]) : null;
}

/** Language set by a mark inside `line` (a paragraph's first line), or null. */
export function inlineLang(line: string): ProseLang | null {
  const m = new RegExp(LANG_MARK.source, "i").exec(line);
  return m ? langOf(m[1]) : null;
}

export const MASK = "\u0000";
const blank = (s: string): string => MASK.repeat(s.length);

const APP_URL = new RegExp(
  String.raw`\b(?:mailto|tel|${APP_SCHEMES.join("|")}):(?=[^\s)\]>])[^\s)\]>]+`,
  "gi",
);

// Inline spans that are not prose, in the order they are blanked.
const INLINE: RegExp[] = [
  /(`+)[^\n]*?(?<!`)\1(?!`)/g, // inline code, also ``` `` ``` and ```` ``` ````
  /(?<!\$)\$\$[^$\n]+\$\$|(?<!\$)\$[^$\n]+?\$(?!\$)/g, // inline LaTeX
  /!?\[\[[^\[\]\n]*\]\]/g, // wiki links and embeds (targets are note names)
  /!\[[^\]\n]*\]\([^)\n]*\)/g, // images
  /\]\([^)\n]*\)/g, // link targets (the link text stays)
  /<[^>\n]+>/g, // HTML tags and autolinks
  /\b(?:https?:\/\/|www\.)[^\s)\]>]+/gi, // bare URLs
  APP_URL, // `spotify:…`, `mailto:…`
  /[\w.+-]+@[\w-]+\.[\w.-]+/g, // e-mail addresses
  /(?<=^|[\s({;,])#[\p{L}\p{N}_/-]+/gu, // #tags
  /\*\*|__|~~|==/g, // bold, strikethrough and highlight markers
  /(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gu, // italic markers
  /\[\^[^\]\n]+\]/g, // footnote references
  /(?<=^|\s)[~./\\]?[\w.-]+[/\\][\w./\\-]+/g, // paths like src/lib or C:\x\y
  /\b[\w-]+\.(?:md|ts|js|rs|json|svelte|css|html|png|jpe?g|pdf|txt|toml|yml|yaml)\b/gi, // file names
  /(?<![\p{L}\p{N}.])\.[a-z][a-z0-9]{0,4}\b/gu, // extensions on their own (".json")
];

/** Blank everything that is not prose inside one line of text. */
export function maskInline(text: string): string {
  let out = text;
  for (const re of INLINE) out = out.replace(re, blank);
  return out;
}

/** Lines that start a new block (so they never continue the previous paragraph). */
const BLOCK_START = /^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||`{3,}|~{3,}|\$\$|---|\*\*\*|___)/;

/** A quoted line that is plain text (not a list, heading, nested quote or callout). */
const QUOTE_CONTINUATION = /^\s*>\s*(?![-*+]\s|\d+[.)]\s|#|>|\[!)\S/;

/**
 * Prose of a whole note, one entry per paragraph: lines soft-wrapped in the
 * source are joined (with their "\n") so a sentence or a "(…)" that spans them
 * is seen whole. Skips the YAML frontmatter, fenced code (and Mermaid) blocks,
 * `$$` display math blocks and tables (their cells are edited in a widget and
 * may hold formulas).
 */
export function proseLines(doc: string): ProseLine[] {
  const out: ProseLine[] = [];
  let prev: { line: ProseLine; end: number; heading: boolean; quote: boolean } | null = null;
  for (const l of maskedLines(doc)) {
    const raw = doc.slice(l.from, l.from + l.text.length);
    const heading = /^\s*#{1,6}\s/.test(raw);
    const quote = /^\s*>/.test(raw);
    // Inside a blockquote, "> more text" continues the quoted paragraph.
    const continues =
      !BLOCK_START.test(raw) || (prev?.quote === true && QUOTE_CONTINUATION.test(raw));
    if (prev && !prev.heading && l.from === prev.end + 1 && continues) {
      prev.line.text += "\n" + l.text;
      prev.end = l.from + l.text.length;
      continue;
    }
    const line = { from: l.from, text: l.text, lang: l.lang };
    out.push(line);
    prev = { line, end: l.from + l.text.length, heading, quote };
  }
  return out.filter((l) => /\p{L}/u.test(l.text));
}

/** Each source line that holds prose, masked. */
function maskedLines(doc: string): ProseLine[] {
  const lines = doc.split("\n");
  const out: ProseLine[] = [];
  let pos = 0;
  let i = 0;
  const next = () => {
    pos += lines[i].length + 1;
    i++;
  };

  // Frontmatter: from a first `---` line to the next `---` or `...` line.
  if (lines[0] === "---") {
    const end = lines.findIndex((l, k) => k > 0 && (l === "---" || l === "..."));
    if (end > 0) while (i <= end) next();
  }

  let fence: string | null = null;
  let math = false;
  // Language of the section, set by marks alone on a line.
  let section: ProseLang = "";
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    const sectionMark = fence || math ? null : langLine(line);
    if (sectionMark !== null) {
      section = sectionMark;
    } else if (fence) {
      if (trimmed.startsWith(fence) && trimmed.replace(/[`~]/g, "") === "") fence = null;
    } else if (math) {
      if (trimmed.endsWith("$$")) math = false;
    } else {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) fence = open[1];
      else if (trimmed.startsWith("$$") && !(trimmed.length > 2 && trimmed.endsWith("$$")))
        math = true;
      else if (trimmed.startsWith("$$")) {
        // One-line display formula: nothing to check.
      } else if (trimmed.startsWith("|")) {
        // Table row.
      } else {
        // The mark becomes spaces, not MASK: it is not a word of the sentence.
        const text = maskInline(line.replace(LANG_MARK, (m) => " ".repeat(m.length)));
        if (text.trim()) out.push({ from: pos, text, lang: inlineLang(line) ?? section });
      }
    }
    next();
  }
  return out;
}
