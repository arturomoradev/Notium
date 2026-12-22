// Links to the outside (web pages and apps) in a note's text: `https://…`, `www.…`, `mailto:…`,
// `spotify:…`, `<https://…>` and `[label](https://…)`. Pure module, no editor or DOM, tested in
// tools/external-links.test.mjs.

/**
 * App schemes a link may open besides the web, mail and phone. A closed list on purpose: a note
 * can come from sync or an import, and some system schemes (`file:`, `ms-msdt:`, `javascript:`…)
 * do harm when opened. Must match `opener:allow-open-url` in src-tauri/capabilities/default.json.
 */
export const APP_SCHEMES = [
  "discord",
  "figma",
  "geo",
  "msteams",
  "notion",
  "obsidian",
  "slack",
  "sms",
  "spotify",
  "steam",
  "tg",
  "vscode",
  "whatsapp",
  "zoommtg",
] as const;

const SCHEMES = ["https?", "mailto", "tel", ...APP_SCHEMES].join("|");
const OPENABLE = new RegExp(`^(?:${SCHEMES}):[^\\s]+$`, "i");
// `sms:`-like schemes without `//` need a non-space right after, so "tel: 600…" is not a link.
const BARE = new RegExp(
  String.raw`(?<![\p{L}\p{N}/.@-])(?:https?:\/\/|www\.(?=[^\s.])|(?:mailto|tel|${APP_SCHEMES.join("|")}):(?=[\p{L}\p{N}+/]))[^\s<>"“”«»` +
    "`" +
    String.raw`|\\^{}]+`,
  "giu",
);

export interface LinkSpan {
  /** Offsets of the URL as written, relative to the text searched. */
  from: number;
  to: number;
  /** What to open. */
  href: string;
}

export interface FoundLink extends LinkSpan {
  /** Text of a `[label](url)` link; a URL written as it is has none. */
  label?: string;
}

/** The address to open for a URL as written (`www.x.com` gets https), or null if it may not be opened. */
export function toHref(url: string): string | null {
  // The app only opens lowercase schemes (its allowlist is case-sensitive).
  const href = /^www\./i.test(url)
    ? `https://${url}`
    : url.replace(/^[a-z]+:/i, (scheme) => scheme.toLowerCase());
  return OPENABLE.test(href) ? href : null;
}

const count = (s: string, ch: string) => s.split(ch).length - 1;

/** Cuts what belongs to the sentence around a URL: final punctuation, `)` never opened, `**`… */
function trimUrl(url: string, before: string): string {
  for (;;) {
    let next = url.replace(/[.,;:!?'’…]+$/u, "").replace(/(?:\*+|~~)$/, "");
    if (next.endsWith(")") && count(next, ")") > count(next, "(")) next = next.slice(0, -1);
    if (next.endsWith("]") && count(next, "]") > count(next, "[")) next = next.slice(0, -1);
    // `=` and `_` are common at the end of real URLs: a marker only if one was opened before.
    if (next.endsWith("==") && before.includes("==")) next = next.slice(0, -2);
    if (next.endsWith("_") && /(?:^|[^\p{L}\p{N}])_{1,2}(?=\S|$)/u.test(before))
      next = next.replace(/_{1,2}$/, "");
    if (next === url) return url;
    url = next;
  }
}

/** URLs written as they are in `text`, in order. */
export function findBareUrls(text: string): LinkSpan[] {
  const found: LinkSpan[] = [];
  for (const m of text.matchAll(BARE)) {
    const url = trimUrl(m[0], text.slice(0, m.index));
    // A scheme with nothing after it is still being typed.
    if (!/^(?:https?:\/\/|www\.|[a-z]+:\/*)[^\s/]/i.test(url)) continue;
    const href = toHref(url);
    if (href) found.push({ from: m.index, to: m.index + url.length, href });
  }
  return found;
}

/** `[label](url)` links (not images); the URL may hold balanced parentheses, as Wikipedia's do. */
export function findMarkdownLinks(text: string): FoundLink[] {
  const found: FoundLink[] = [];
  const re = /(?<!!)\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;
  for (const m of text.matchAll(re)) {
    const href = toHref(m[2]);
    if (href) found.push({ from: m.index, to: m.index + m[0].length, href, label: m[1] });
  }
  return found;
}

/** Every link in `text`, in order, outside the `occupied` ranges (code, formulas, images…). */
export function findLinks(
  text: string,
  occupied: readonly (readonly [number, number])[] = [],
): FoundLink[] {
  const taken = [...occupied];
  const found: FoundLink[] = [];
  for (const link of [...findMarkdownLinks(text), ...findBareUrls(text)]) {
    if (taken.some(([a, b]) => link.from < b && link.to > a)) continue;
    taken.push([link.from, link.to]);
    found.push(link);
  }
  return found.sort((a, b) => a.from - b.from);
}

/** The URL when `text` is a single one and nothing else (what a copied link looks like), else null. */
export function singleUrl(text: string): string | null {
  const url = text.trim();
  if (!url || /\s/.test(url)) return null;
  const [span] = findBareUrls(url);
  return span && span.from === 0 && span.to === url.length ? span.href : null;
}

/** `[label](href)` for a link pasted over selected text, or null when the text can't be a label. */
export function linkOver(label: string, pasted: string): string | null {
  const href = singleUrl(pasted);
  if (!href || !label.trim() || /[\n[\]]/.test(label) || singleUrl(label)) return null;
  const [lead] = /^\s*/.exec(label)!;
  const [trail] = /\s*$/.exec(label)!;
  // Parentheses would end the Markdown link early in other apps.
  const target = href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `${lead}[${label.trim()}](${target})${trail}`;
}
