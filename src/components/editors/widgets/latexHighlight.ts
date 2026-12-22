// Colours for the raw LaTeX of a formula: what each piece is and where the formulas of a note
// are. Pure text logic, kept apart from the CodeMirror widgets so the plain-Node tests can load it.

export type LatexTokenKind =
  | "delim" // `$`, `$$`
  | "command" // `\frac`, `\left`, `\,`
  | "variable" // letters, also the words inside `\text{…}`
  | "number"
  | "bracket"
  | "operator"
  | "comment";

export interface LatexToken {
  from: number;
  to: number;
  kind: LatexTokenKind;
}

// First alternative that matches wins. Decimals are `1.5`, `1,5` or LaTeX's `1{,}5`.
const TOKEN = new RegExp(
  [
    String.raw`(?<command>\\(?:[a-zA-Z]+\*?|[^\n]|$))`,
    String.raw`(?<comment>%.*)`,
    String.raw`(?<delim>\$+)`,
    String.raw`(?<number>\d+(?:(?:[.,]|\{,\})\d+)*)`,
    String.raw`(?<variable>[\p{L}\p{M}]+)`,
    String.raw`(?<bracket>[()[\]{}]+)`,
    String.raw`(?<operator>[^\s\p{L}\p{M}\d\\%$()[\]{}]+)`,
  ].join("|"),
  "gmu",
);

/** The coloured pieces of a formula's source, in order; only the spaces are left out. */
export function latexTokens(source: string): LatexToken[] {
  const tokens: LatexToken[] = [];
  for (const m of source.matchAll(TOKEN)) {
    const kind = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0];
    if (kind)
      tokens.push({ from: m.index, to: m.index + m[0].length, kind: kind as LatexTokenKind });
  }
  return tokens;
}

/** A stretch of formula source: `row` indexes the lines given, `from`/`to` that line's text. */
export interface FormulaSpan {
  row: number;
  from: number;
  to: number;
}

/**
 * Every formula written in `lines`, delimiters included, by the same rules as the live preview:
 * `$…$`, `$$…$$`, `$$` blocks and ```` ```math ```` blocks, but nothing inside code.
 */
export function findFormulas(lines: readonly string[]): FormulaSpan[] {
  const spans: FormulaSpan[] = [];
  const closing = (from: number, re: RegExp) => {
    let row = from;
    while (row < lines.length && !re.test(lines[row])) row++;
    return row;
  };
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const fence = /^\s*```\s*([\w+#.-]*)\s*$/.exec(text);
    if (fence) {
      const last = closing(i + 1, /^\s*```\s*$/);
      if (last < lines.length && /^(math|latex|tex)$/i.test(fence[1])) {
        for (let row = i + 1; row < last; row++)
          spans.push({ row, from: 0, to: lines[row].length });
      }
      i = last;
      continue;
    }
    if (/^\s*\$\$\s*$/.test(text)) {
      const last = closing(i + 1, /^\s*\$\$\s*$/);
      if (last < lines.length) {
        for (let row = i; row <= last; row++) spans.push({ row, from: 0, to: lines[row].length });
        i = last;
      }
      continue;
    }
    if (/^\s*\$\$[^$\n]+\$\$\s*$/.test(text)) {
      spans.push({ row: i, from: 0, to: text.length });
      continue;
    }
    const noCode = text.replace(/`[^`\n]+?`/g, (code) => " ".repeat(code.length));
    for (const m of noCode.matchAll(/(?<!\$)\$[^$\n]+?\$(?!\$)/g)) {
      spans.push({ row: i, from: m.index, to: m.index + m[0].length });
    }
  }
  return spans;
}
