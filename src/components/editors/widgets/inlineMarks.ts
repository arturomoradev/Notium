// Inline typography marks of the live editor (`**bold**`, `*italic*`, `__bold__`, `_italic_`,
// `~~strike~~`, `==highlight==`). Pure text logic, kept apart from the CodeMirror widgets so the
// plain-Node tests can load it.
//
// Elements found before them (inline formulas, links, tags, code…) are "occupied" ranges. A mark
// may wrap whole occupied ranges, so `**negativo por $18.000$ €**` is bold around its formula
// chip, but never cut one in half or use a marker inside one (`$a**b$` is not bold).

export interface InlineMark {
  /** Start of the opening marker, relative to the line. */
  from: number;
  /** End of the closing marker, relative to the line. */
  to: number;
  /** Length of each marker (`**` → 2). */
  markerLen: number;
  cls: string;
}

// Same flanking rules as CommonMark (and the reading/export renderer): the text right inside the
// markers is not a space, so `2 * 3 * 4` stays plain, and `_` only counts at word edges, so
// `snake_case_name` stays plain too.
const WORD = String.raw`[\p{L}\p{N}_]`;
const MARKS: { re: RegExp; markerLen: number; cls: string }[] = [
  { re: /\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*/gu, markerLen: 2, cls: "cm-bold" },
  {
    re: new RegExp(String.raw`(?<!${WORD})__(?!\s)([^_\n]+?)(?<!\s)__(?!${WORD})`, "gu"),
    markerLen: 2,
    cls: "cm-bold",
  },
  { re: /(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/gu, markerLen: 1, cls: "cm-italic" },
  {
    re: new RegExp(String.raw`(?<!${WORD}|_)_(?!\s)([^_\n]+?)(?<!\s)_(?!${WORD})`, "gu"),
    markerLen: 1,
    cls: "cm-italic",
  },
  { re: /~~([^~\n]+?)~~/gu, markerLen: 2, cls: "cm-strike" },
  { re: /==([^=\n]+?)==/gu, markerLen: 2, cls: "cm-highlight" },
];

/** Stands in for an occupied character: not a marker, a space or a word character. */
const HIDDEN = "\uFFFC";

function masked(text: string, occupied: readonly (readonly [number, number])[]): string {
  // One entry per UTF-16 unit, so match indices stay line offsets.
  const units = text.split("");
  for (const [a, b] of occupied) {
    for (let i = Math.max(0, a); i < Math.min(units.length, b); i++) units[i] = HIDDEN;
  }
  return units.join("");
}

/**
 * Find the inline marks of one line. `occupied` (line-relative, half-open) lists the elements
 * already drawn; each mark found is added to it, so marks can nest (`*a **b** c*`,
 * `**a *b* c**`, `***both***`).
 */
export function findInlineMarks(text: string, occupied: [number, number][]): InlineMark[] {
  const found: InlineMark[] = [];
  // Inner marks first: each pass hides what earlier passes found, until nothing new appears.
  for (let pass = 0; pass < 4; pass++) {
    const before = found.length;
    for (const { re, markerLen, cls } of MARKS) {
      const view = masked(text, occupied);
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(view))) {
        const from = m.index;
        const to = from + m[0].length;
        found.push({ from, to, markerLen, cls });
        occupied.push([from, to]);
      }
    }
    if (found.length === before) break;
  }
  return found;
}
