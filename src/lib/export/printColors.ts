// Colours for a PDF printed from the dark preview (Arturo's choice, Dec 2026): white paper and
// dark body text, but the dark theme's own editor colours for headings, bold, links, tags…
// Those are made for a dark background, so each one is darkened until it reads on white.
// Pure module (tested in tools/note-export.test.mjs).

/** Editor colour keys that are text accents; background-like keys (bg, highlight) stay light. */
export const ACCENT_KEYS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "bold",
  "italic",
  "strike",
  "code",
  "link",
  "tag",
  "quote",
  "marker",
] as const;

type Rgb = [number, number, number];

export function parseColor(value: string): Rgb | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16)) as Rgb;
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as Rgb;
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of a colour against white. */
export function contrastOnWhite(rgb: Rgb): number {
  return 1.05 / (luminance(rgb) + 0.05);
}

const hex = (rgb: Rgb) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** The colour itself if it already reads on white (≥ 4.5:1), else the lightest darker shade that does. */
export function readableOnWhite(value: string, minRatio = 4.5): string | null {
  const rgb = parseColor(value);
  if (!rgb) return null;
  if (contrastOnWhite(rgb) >= minRatio) return hex(rgb);
  for (let k = 0.95; k > 0; k -= 0.05) {
    const shade = rgb.map((c) => c * k) as Rgb;
    if (contrastOnWhite(shade) >= minRatio) return hex(shade);
  }
  return "#000000";
}

/** CSS custom properties (`--ed-h1: …`) for the dark theme's accents, readable on white. */
export function printAccentVars(dark: Partial<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ACCENT_KEYS) {
    const value = dark[key];
    const readable = value ? readableOnWhite(value) : null;
    if (readable) out[`--ed-${key}`] = readable;
  }
  return out;
}
