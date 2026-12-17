// Spreadsheet-style formulas in markdown table cells: `| Total | =SUM(B2:B4) |`.
// The formula is what the file stores; the value is only computed when the table is shown,
// so nothing is written back (no sync churn) and other markdown apps still see the formula.
// Pure module (no DOM, no CodeMirror): tested by `tools/table-calc.test.mjs`.
// Plan and syntax: `docs/TABLE_FORMULAS_PLAN.md`.
import Decimal from "decimal.js";
import type { CalcLocale } from "./latexCalc.ts";

const D = Decimal.clone({ precision: 40, toExpNeg: -9e15, toExpPos: 9e15 });
type Dec = Decimal;

const SHOWN_DIGITS = 10;

/** Excel's error codes, so they read the same as in a spreadsheet. */
export type CellError = "#DIV/0!" | "#REF!" | "#VALUE!" | "#NAME?" | "#CIRC!" | "#NUM!" | "#N/A";

/** How a date was written: `2026-12-09`, `09/12/2026` (Spanish) or `12/09/2026` (English). */
export type DateStyle = "iso" | "dmy" | "mdy";

/**
 * How a number was written, so results look like their operands: `1.234,50 €` + `10` shows
 * `1.244,50 €`, not `1244.5`. `decimals` is fixed when the source had decimals.
 */
export interface NumFormat {
  decimals: number;
  grouped: boolean;
  prefix: string;
  suffix: string;
  percent: boolean;
  date?: DateStyle;
}

/**
 * Why a cell shows an error or isn't calculated, for the tooltip: `code` names the reason
 * (`calc.why.<code>` in i18n), `params` fill its text, and `at` is the cell the error comes
 * from when it was only passed along (`B3`, `ventas!D5`).
 */
export interface ErrorInfo {
  code: string;
  params?: Record<string, string>;
  at?: string;
}

export type CellValue =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "number"; value: Dec; fmt?: NumFormat }
  | { kind: "bool"; value: boolean }
  | { kind: "error"; error: CellError; info?: ErrorInfo };

/** What a cell shows once evaluated. `formula` is set for cells that hold one. */
export interface CellResult {
  formula: boolean;
  value: CellValue;
  /** Display text for formulas (value or error code); `null` keeps the raw markdown. */
  display: string | null;
  /** A cell that starts with `=` but isn't valid formula syntax: why (shown on hover). */
  syntax?: ErrorInfo;
}

/** Other tables of the note by name (`^ventas` under the table), and the date for TODAY(). */
export interface TableContext {
  /** Lower-case name → its cells, as `evaluateTable` takes them. */
  tables?: ReadonlyMap<string, string[][]>;
  /** This table's own name, so other tables that refer back to it see the same cells. */
  name?: string;
  today?: Date;
  /**
   * Ajustes → Formato de números when it isn't "Automático": results are shown in this style,
   * with thousands always grouped, whatever style the table is written in.
   */
  display?: CalcLocale;
  /** Ajustes → Moneda por defecto: the symbol `MONEDA(x)` uses. Unset: € in Spanish, $ in English. */
  currency?: string;
}

/**
 * A formula starts with a single `=`: `==text==` is a highlight, not a formula.
 * Leading spaces are allowed because markdown cells are usually padded.
 */
export function isFormula(raw: string): boolean {
  return /^\s*=(?!=)/.test(raw);
}

// ---------------------------------------------------------------- markdown table rows

/** `[from, to)` of each cell in a table row, without the outer pipes; `\|` is a literal pipe. */
export function tableCellRanges(line: string): [number, number][] {
  const cuts = [...line.matchAll(/(?<!\\)\|/g)].map((m) => m.index);
  const edges = [-1, ...cuts, line.length];
  const ranges: [number, number][] = [];
  for (let k = 0; k < edges.length - 1; k++) ranges.push([edges[k] + 1, edges[k + 1]]);
  if (cuts.length && /^\s*\|/.test(line)) ranges.shift();
  if (cuts.length && /(?<!\\)\|\s*$/.test(line) && ranges.length) ranges.pop();
  return ranges;
}

export const isDelimiterRow = (raw: string): boolean => /^\s*\|?\s*:?-{3,}/.test(raw);
export const isTableLine = (line: string): boolean => line.trimStart().startsWith("|");

/** The cells of a table's lines as `evaluateTable` takes them: trimmed, no delimiter row. */
export function tableGrid(rows: string[]): string[][] {
  return rows
    .filter((raw) => !isDelimiterRow(raw))
    .map((raw) => tableCellRanges(raw).map(([a, b]) => raw.slice(a, b).trim()));
}

const NAME_LINE = /^\s*\^([\p{L}_][\p{L}\p{N}_]*)\s*$/u;

/**
 * The name given to the table that ends at line `last`: a block id (`^ventas`) on the next line
 * or after one blank line, as Obsidian writes it. Names are case-insensitive.
 */
export function tableNameAfter(lines: readonly string[], last: number): string | null {
  const next = lines[last + 1];
  if (next === undefined) return null;
  const m =
    NAME_LINE.exec(next) ?? (next.trim() === "" ? NAME_LINE.exec(lines[last + 2] ?? "") : null);
  return m ? m[1].toLowerCase() : null;
}

/** Every named table of a note: name → cells. */
export function collectNamedTables(lines: readonly string[]): Map<string, string[][]> {
  const out = new Map<string, string[][]>();
  for (let i = 0; i < lines.length; i++) {
    if (!isTableLine(lines[i])) continue;
    let last = i;
    while (last + 1 < lines.length && isTableLine(lines[last + 1])) last++;
    const name = tableNameAfter(lines, last);
    if (name && last > i && !out.has(name)) out.set(name, tableGrid(lines.slice(i, last + 1)));
    i = last;
  }
  return out;
}

// ---------------------------------------------------------------- cell literals

const DAY_MS = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30); // Excel's day 0, so serial numbers match spreadsheets

function serialOf(y: number, m: number, d: number): number | null {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return Math.round((t - EPOCH) / DAY_MS);
}

function dateOfSerial(serial: number): { y: number; m: number; d: number } {
  const t = new Date(EPOCH + Math.floor(serial) * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function parseDate(s: string, locale: CalcLocale): { serial: number; style: DateStyle } | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const serial = serialOf(+m[1], +m[2], +m[3]);
    return serial === null ? null : { serial, style: "iso" };
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    const serial = locale === "es" ? serialOf(y, b, a) : serialOf(y, a, b);
    return serial === null ? null : { serial, style: locale === "es" ? "dmy" : "mdy" };
  }
  return null;
}

const PLAIN: NumFormat = { decimals: 0, grouped: false, prefix: "", suffix: "", percent: false };

/** The currency a number is written in (`€`, `$`, or a code given to `MONEDA`), or "". */
export function currencyOf(fmt: NumFormat | undefined): string {
  if (!fmt || fmt.date) return "";
  return (fmt.prefix || (fmt.percent ? "" : fmt.suffix)).trim();
}

/**
 * The look of money in a number style: `1.234,50 €` in Spanish, `$1,234.50` in English.
 * A code such as `USD` keeps a space before the number (`USD 1,234.50`).
 */
export function currencyFmt(symbol: string, locale: CalcLocale, decimals: number): NumFormat {
  const base = { ...PLAIN, decimals, grouped: true };
  if (locale === "es") return { ...base, suffix: ` ${symbol}` };
  return { ...base, prefix: /\p{L}$/u.test(symbol) ? `${symbol} ` : symbol };
}

/**
 * Reads a plain cell as a number and how it is written: `12`, `-3,5`, `1.234,56 €`, `$1,234.50`,
 * `15 %`, `2026-12-09`. Spanish uses `.` for thousands and `,` for decimals; English the other
 * way round. A lone separator that can't be a thousands group (`3.5` in Spanish) is a decimal.
 */
export function parseCellValue(
  raw: string,
  locale: CalcLocale,
): { value: Dec; fmt: NumFormat } | null {
  const cleaned = raw
    .replace(/\\\|/g, "|")
    .replace(/\*\*|__|`/g, "")
    .trim();
  if (!cleaned) return null;
  const date = parseDate(cleaned, locale);
  if (date) return { value: new D(date.serial), fmt: { ...PLAIN, date: date.style } };
  let s = cleaned;
  let prefix = "";
  let suffix = "";
  let percent = false;
  const pm = /^([+-]?)\s*([€$£¥])\s*/.exec(s);
  if (pm) {
    prefix = pm[2];
    s = pm[1] + s.slice(pm[0].length);
  }
  // \s also covers no-break spaces (`12 €`).
  const sm = /(\s*)([€$£¥%])$/.exec(s);
  if (sm) {
    suffix = (sm[1] ? " " : "") + sm[2];
    percent = sm[2] === "%";
    s = s.slice(0, -sm[0].length);
  }
  s = s.replace(/\s+/g, "");
  const m = /^([+-]?)(\d[\d.,]*)$/.exec(s) ?? /^([+-]?)([.,]\d+)$/.exec(s);
  if (!m) return null;
  const [, sign, body] = m;
  const dec = locale === "es" ? "," : ".";
  const grp = locale === "es" ? "." : ",";
  let digits: string;
  let grouped = false;
  if (body.includes(dec)) {
    // `1.234,5`: groups before the decimal mark must be well formed.
    const [int, frac, extra] = body.split(dec);
    if (extra !== undefined || frac.includes(grp) || !validGroups(int, grp)) return null;
    grouped = int.includes(grp);
    digits = int.split(grp).join("") + "." + frac;
  } else if (body.includes(grp)) {
    // `1.234` in Spanish is a thousand; `3.5` can't be, so it's a decimal written the other way.
    if (validGroups(body, grp)) {
      grouped = true;
      digits = body.split(grp).join("");
    } else if (body.split(grp).length === 2) digits = body.replace(grp, ".");
    else return null;
  } else {
    digits = body;
  }
  if (digits.startsWith(".")) digits = "0" + digits;
  if (digits.endsWith(".")) return null;
  let value = new D(sign + digits);
  if (percent) value = value.div(100);
  const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
  return { value, fmt: { decimals, grouped, prefix, suffix, percent } };
}

/** The number in a plain cell, or `null` (see `parseCellValue`). */
export function parseCellNumber(raw: string, locale: CalcLocale): Dec | null {
  return parseCellValue(raw, locale)?.value ?? null;
}

function validGroups(int: string, grp: string): boolean {
  if (!int.includes(grp)) return /^\d*$/.test(int);
  return new RegExp(`^\\d{1,3}(\\${grp}\\d{3})+$`).test(int);
}

/**
 * The number style a table is written in, which may differ from the app language (a Spanish
 * note on an English system). Only unambiguous cells vote: `1.500,50` or `3,5` say Spanish,
 * `1,500.50` or `3.5` say English; `1.200` could be either and doesn't count.
 */
export function detectTableLocale(grid: string[][], fallback: CalcLocale): CalcLocale {
  return tableLocaleVote(grid) ?? fallback;
}

/** The style the table's own numbers say, or `null` when none decides. */
function tableLocaleVote(grid: string[][]): CalcLocale | null {
  let es = 0;
  let en = 0;
  for (const row of grid) {
    for (const raw of row) {
      if (isFormula(raw)) continue;
      const s = raw.replace(/\s+/g, "");
      const m = /^[+-]?[€$£¥]?(\d[\d.,]*\d|\d)[€$£¥%]?$/.exec(s);
      if (!m) continue;
      const body = m[1];
      const lastDot = body.lastIndexOf(".");
      const lastComma = body.lastIndexOf(",");
      if (lastDot >= 0 && lastComma >= 0) {
        if (lastComma > lastDot) es++;
        else en++;
      } else if (lastComma >= 0 && !/^\d{1,3}(,\d{3})+$/.test(body)) es++;
      else if (lastDot >= 0 && !/^\d{1,3}(\.\d{3})+$/.test(body)) en++;
    }
  }
  return es > en ? "es" : en > es ? "en" : null;
}

// ---------------------------------------------------------------- display

const boolName = (b: boolean, locale: CalcLocale) =>
  locale === "es" ? (b ? "VERDADERO" : "FALSO") : b ? "TRUE" : "FALSE";

/** A value as the table shows it, in the table's number style. */
export function formatCellValue(v: CellValue, locale: CalcLocale, group = false): string {
  switch (v.kind) {
    case "empty":
      return "";
    case "text":
      return v.text;
    case "bool":
      return boolName(v.value, locale);
    case "error":
      return v.error;
    case "number":
      return formatNumber(v.value, v.fmt, locale, group);
  }
}

/** A number in its look: fixed decimals, thousands, `€`/`%`, or a date. */
export function formatNumber(
  value: Dec,
  fmt: NumFormat | undefined,
  locale: CalcLocale,
  group = false,
): string {
  if (fmt?.date) {
    const { y, m, d } = dateOfSerial(value.toNumber());
    const p = (n: number) => String(n).padStart(2, "0");
    if (fmt.date === "iso") return `${y}-${p(m)}-${p(d)}`;
    return fmt.date === "dmy" ? `${p(d)}/${p(m)}/${y}` : `${p(m)}/${p(d)}/${y}`;
  }
  const decSep = locale === "es" ? "," : ".";
  const grpSep = locale === "es" ? "." : ",";
  let v = fmt?.percent ? value.times(100) : value;
  let text: string;
  if (fmt && fmt.decimals > 0) {
    v = v.toDecimalPlaces(fmt.decimals, Decimal.ROUND_HALF_UP);
    text = v.abs().toFixed(fmt.decimals);
  } else {
    v = v.toSignificantDigits(SHOWN_DIGITS);
    if (v.isZero()) text = "0";
    else if (!fmt && (v.e >= 15 || v.e < -6)) {
      const mantissa = v.div(new D(10).pow(v.e)).abs();
      return `${v.isNeg() ? "-" : ""}${mantissa.toFixed().replace(".", decSep)}E${v.e}`;
    } else text = v.abs().toFixed();
  }
  const [int, frac] = text.split(".");
  // Money always shows its thousands (`1.500 €`), and so does a fixed number style.
  const groups = fmt?.grouped || group || currencyOf(fmt) !== "";
  const grouped = groups ? int.replace(/\B(?=(\d{3})+(?!\d))/g, grpSep) : int;
  const body = grouped + (frac ? decSep + frac : "");
  const neg = v.isNeg() && !v.isZero() ? "-" : "";
  return neg + (fmt?.prefix ?? "") + body + (fmt?.suffix ?? "");
}

/** Up to 10 significant digits, the user's decimal mark, no thousands grouping. */
export function formatCellNumber(value: Dec, locale: CalcLocale): string {
  return formatNumber(value, undefined, locale);
}

// ---------------------------------------------------------------- addresses

/** `A` → 0, `Z` → 25, `AA` → 26. */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 0 → `A`, 26 → `AA`. */
export function columnName(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

export interface Ref {
  row: number; // 0-based: the header row is row 1 in A1 notation
  col: number;
}

// ---------------------------------------------------------------- tokenizer

type Op = "+" | "-" | "*" | "/" | "^" | "%" | "&" | "=" | "<>" | "<" | ">" | "<=" | ">=";

type Token =
  | { t: "num"; v: Dec; fmt?: NumFormat }
  | { t: "str"; v: string }
  | { t: "ref"; ref: Ref; table?: string }
  | { t: "range"; from: Ref; to: Ref; table?: string }
  | { t: "cols"; c0: number; c1: number; table?: string }
  | { t: "name"; v: string }
  | { t: "op"; v: Op }
  | { t: "(" }
  | { t: ")" }
  | { t: "sep" };

class SyntaxErr extends Error {
  readonly info: ErrorInfo;
  constructor(code: string, params?: Record<string, string>) {
    super(code);
    this.info = { code, params };
  }
}

const REF_SRC = String.raw`\$?([A-Za-z]{1,3})\$?([1-9]\d{0,5})`;
const COL_SRC = String.raw`\$?([A-Za-z]{1,3})`;
const RANGE_RE = new RegExp(String.raw`^${REF_SRC}:${REF_SRC}(?![\w(])`);
const COLS_RE = new RegExp(String.raw`^${COL_SRC}:${COL_SRC}(?![\w(])`);
const REF_RE = new RegExp(String.raw`^${REF_SRC}(?![\w(.])`);
const TABLE_RE = /^([\p{L}_][\p{L}\p{N}_]*)!/u;

const CURRENCY_FIRST_RE = /^([€$£¥])\s*(\d+(?:[.,]\d+)?|[.,]\d+)/;
const CURRENCY_AFTER_RE = /^(\s*)([€$£¥])(?![\p{L}\p{N}_$])/u;

function toRef(col: string, row: string): Ref {
  return { col: columnIndex(col), row: Number(row) - 1 };
}

/**
 * Only `;` separates arguments (as in Spanish Excel), in every number style, so `,` and `.`
 * between digits are both decimal marks: `=A1*1,5`, `=A1*1.5`, `=SUMA(A1; B1)`.
 */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    let rest = src.slice(i);
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    let m: RegExpExecArray | null;
    // `ventas!D5`, `ventas!B2:B4`, `ventas!B:B`: cells of another table of the note.
    let table: string | undefined;
    let skip = 0;
    const tm = TABLE_RE.exec(rest);
    if (tm) {
      const after = rest.slice(tm[0].length);
      if (RANGE_RE.test(after) || COLS_RE.test(after) || REF_RE.test(after)) {
        table = tm[1].toLowerCase();
        skip = tm[0].length;
        rest = after;
      }
    }
    if ((m = RANGE_RE.exec(rest))) {
      out.push({ t: "range", from: toRef(m[1], m[2]), to: toRef(m[3], m[4]), table });
      i += skip + m[0].length;
    } else if ((m = REF_RE.exec(rest))) {
      out.push({ t: "ref", ref: toRef(m[1], m[2]), table });
      i += skip + m[0].length;
    } else if ((m = COLS_RE.exec(rest))) {
      out.push({ t: "cols", c0: columnIndex(m[1]), c1: columnIndex(m[2]), table });
      i += skip + m[0].length;
    } else if ((m = /^"((?:[^"]|"")*)"/.exec(rest))) {
      out.push({ t: "str", v: m[1].replace(/""/g, '"') });
      i += m[0].length;
    } else if ((m = /^[\p{L}_][\p{L}\p{N}_.]*/u.exec(rest))) {
      out.push({ t: "name", v: m[0].toUpperCase() });
      i += m[0].length;
    } else if (
      (m = /^(\d+(?:[.,]\d+)?|[.,]\d+)/.exec(rest)) ||
      (m = CURRENCY_FIRST_RE.exec(rest))
    ) {
      // Money written in the formula: `€500`, `$1.5` (only before digits: `$A$1` is a reference).
      const sign = m[2] !== undefined ? m[1] : "";
      const digits = m[2] ?? m[1];
      // `1,5` and `1.5` are both decimals in a formula: thousands separators make no sense there.
      let n = digits.replace(",", ".");
      if (n.startsWith(".")) n = "0" + n;
      let len = m[0].length;
      const exp = /^[eE][+-]?\d+/.exec(src.slice(i + len));
      if (exp) {
        n += exp[0];
        len += exp[0].length;
      }
      const decimals = exp ? 0 : (n.split(".")[1]?.length ?? 0);
      let fmt: NumFormat | undefined;
      if (sign) fmt = { ...PLAIN, decimals, prefix: sign };
      else {
        // `500 €`, `500€`: a sign right after the number.
        const after = CURRENCY_AFTER_RE.exec(src.slice(i + len));
        if (after) {
          fmt = { ...PLAIN, decimals, suffix: (after[1] ? " " : "") + after[2] };
          len += after[0].length;
        }
      }
      out.push({ t: "num", v: new D(n), fmt });
      i += len;
    } else if ((m = /^(<>|<=|>=|[+\-*/^%&=<>])/.exec(rest))) {
      out.push({ t: "op", v: m[1] as Op });
      i += m[0].length;
    } else if (ch === "(" || ch === ")") {
      out.push({ t: ch });
      i++;
    } else if (ch === ";") {
      out.push({ t: "sep" });
      i++;
    } else if (ch === ",") {
      // Only `;` separates arguments, so `,` is always a decimal mark (`=A1*1,5`).
      throw new SyntaxErr("syntax-comma");
    } else {
      throw new SyntaxErr("syntax-char", { ch });
    }
  }
  return out;
}

// ---------------------------------------------------------------- parser (AST)

type BinOp = Exclude<Op, "%">;

type Node =
  | { k: "num"; v: Dec; fmt?: NumFormat }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "ref"; ref: Ref; table?: string }
  | { k: "range"; from: Ref; to: Ref; table?: string }
  | { k: "cols"; c0: number; c1: number; table?: string }
  | { k: "neg"; a: Node }
  | { k: "pct"; a: Node }
  | { k: "bin"; op: BinOp; a: Node; b: Node }
  | { k: "call"; name: string; args: Node[] };

const TRUE_NAMES = new Set(["TRUE", "VERDADERO"]);
const FALSE_NAMES = new Set(["FALSE", "FALSO"]);
const COMPARE: readonly Op[] = ["=", "<>", "<", ">", "<=", ">="];

/**
 * compare := concat (('='|'<>'|'<'|'>'|'<='|'>=') concat)*; concat := expr ('&' expr)*;
 * expr := term (('+'|'-') term)*; term := power (('*'|'/') power)*;
 * power := unary ('^' unary)*  (left to right, like Excel: `=2^3^2` is 64);
 * unary := ('-'|'+') unary | postfix  (Excel binds the sign tighter than `^`: `=-2^2` is 4).
 */
class Parser {
  private i = 0;
  private readonly toks: Token[];
  constructor(toks: Token[]) {
    this.toks = toks;
  }

  parse(): Node {
    const n = this.compare();
    if (this.i < this.toks.length) throw new SyntaxErr("syntax-trailing");
    return n;
  }
  private peek(): Token | undefined {
    return this.toks[this.i];
  }
  private opIn(ops: readonly Op[]): Op | null {
    const p = this.peek();
    return p?.t === "op" && ops.includes(p.v) ? p.v : null;
  }
  private binaryLevel(ops: readonly Op[], next: () => Node): Node {
    let a = next();
    let op: Op | null;
    while ((op = this.opIn(ops))) {
      this.i++;
      a = { k: "bin", op: op as BinOp, a, b: next() };
    }
    return a;
  }
  private compare(): Node {
    return this.binaryLevel(COMPARE, () => this.concat());
  }
  private concat(): Node {
    return this.binaryLevel(["&"], () => this.expr());
  }
  private expr(): Node {
    return this.binaryLevel(["+", "-"], () => this.term());
  }
  private term(): Node {
    return this.binaryLevel(["*", "/"], () => this.power());
  }
  private power(): Node {
    return this.binaryLevel(["^"], () => this.unary());
  }
  private unary(): Node {
    const op = this.opIn(["-", "+"]);
    if (op) {
      this.i++;
      const a = this.unary();
      return op === "-" ? { k: "neg", a } : a;
    }
    return this.postfix();
  }
  private postfix(): Node {
    let a = this.primary();
    while (this.opIn(["%"])) {
      this.i++;
      a = { k: "pct", a };
    }
    return a;
  }
  private primary(): Node {
    const tok = this.toks[this.i++];
    if (!tok) throw new SyntaxErr("syntax-end");
    switch (tok.t) {
      case "num":
        return { k: "num", v: tok.v, fmt: tok.fmt };
      case "str":
        return { k: "str", v: tok.v };
      case "ref":
        return { k: "ref", ref: tok.ref, table: tok.table };
      case "range":
        return { k: "range", from: tok.from, to: tok.to, table: tok.table };
      case "cols":
        return { k: "cols", c0: tok.c0, c1: tok.c1, table: tok.table };
      case "(": {
        const n = this.compare();
        if (this.toks[this.i++]?.t !== ")") throw new SyntaxErr("syntax-paren");
        return n;
      }
      case "name": {
        if (this.peek()?.t !== "(") {
          if (TRUE_NAMES.has(tok.v)) return { k: "bool", v: true };
          if (FALSE_NAMES.has(tok.v)) return { k: "bool", v: false };
          throw new SyntaxErr("syntax-name", { name: tok.v });
        }
        this.i++;
        const args: Node[] = [];
        if (this.peek()?.t !== ")") {
          for (;;) {
            args.push(this.compare());
            if (this.peek()?.t === "sep") {
              this.i++;
              continue;
            }
            break;
          }
        }
        if (this.toks[this.i++]?.t !== ")") throw new SyntaxErr("syntax-paren");
        return { k: "call", name: tok.v, args };
      }
      default:
        throw new SyntaxErr("syntax-token");
    }
  }
}

/** Parses the part after `=`; `null` when it isn't valid formula syntax. */
/** `_locale` is kept for callers: `,` and `.` are decimal marks in every style. */
export function parseFormula(raw: string, _locale?: CalcLocale): Node | null {
  return parseOrWhy(raw).node;
}

/** The formula's tree, or why it isn't valid syntax. */
function parseOrWhy(raw: string): { node: Node | null; why?: ErrorInfo } {
  const body = raw.replace(/^\s*=/, "");
  try {
    return { node: new Parser(tokenize(body)).parse() };
  } catch (e) {
    if (e instanceof SyntaxErr) return { node: null, why: e.info };
    throw e;
  }
}

// ---------------------------------------------------------------- functions

/** Each function by its English name, with its Spanish name and the arguments it takes. */
export const TABLE_FUNCTIONS: readonly { en: string; es: string; args: string }[] = [
  { en: "SUM", es: "SUMA", args: "rango" },
  { en: "AVERAGE", es: "PROMEDIO", args: "rango" },
  { en: "MIN", es: "MIN", args: "rango" },
  { en: "MAX", es: "MAX", args: "rango" },
  { en: "COUNT", es: "CONTAR", args: "rango" },
  { en: "COUNTA", es: "CONTARA", args: "rango" },
  { en: "MEDIAN", es: "MEDIANA", args: "rango" },
  { en: "PRODUCT", es: "PRODUCTO", args: "rango" },
  { en: "SUMIF", es: "SUMAR.SI", args: "rango; criterio; [rango_suma]" },
  { en: "COUNTIF", es: "CONTAR.SI", args: "rango; criterio" },
  { en: "AVERAGEIF", es: "PROMEDIO.SI", args: "rango; criterio; [rango_promedio]" },
  { en: "IF", es: "SI", args: "condición; si_verdadero; [si_falso]" },
  { en: "IFERROR", es: "SI.ERROR", args: "valor; si_error" },
  { en: "AND", es: "Y", args: "condición; …" },
  { en: "OR", es: "O", args: "condición; …" },
  { en: "NOT", es: "NO", args: "condición" },
  { en: "ROUND", es: "REDONDEAR", args: "número; [decimales]" },
  { en: "ROUNDUP", es: "REDONDEAR.MAS", args: "número; [decimales]" },
  { en: "ROUNDDOWN", es: "REDONDEAR.MENOS", args: "número; [decimales]" },
  { en: "INT", es: "ENTERO", args: "número" },
  { en: "ABS", es: "ABS", args: "número" },
  { en: "MOD", es: "RESIDUO", args: "número; divisor" },
  { en: "POWER", es: "POTENCIA", args: "número; exponente" },
  { en: "SQRT", es: "RAIZ", args: "número" },
  { en: "CONCAT", es: "CONCAT", args: "texto; …" },
  { en: "CURRENCY", es: "MONEDA", args: "número; [decimales]; [símbolo]" },
  { en: "TODAY", es: "HOY", args: "" },
  { en: "DATE", es: "FECHA", args: "año; mes; día" },
  { en: "YEAR", es: "AÑO", args: "fecha" },
  { en: "MONTH", es: "MES", args: "fecha" },
  { en: "DAY", es: "DIA", args: "fecha" },
  { en: "DAYS", es: "DIAS", args: "fecha_final; fecha_inicial" },
];

const CANONICAL = new Map<string, string>();
for (const f of TABLE_FUNCTIONS) {
  CANONICAL.set(f.en, f.en);
  CANONICAL.set(f.es, f.en);
}
for (const [alias, en] of [
  ["AVG", "AVERAGE"],
  ["CONCATENAR", "CONCAT"],
  ["DOLLAR", "CURRENCY"],
  ["DÍA", "DAY"],
  ["DÍAS", "DAYS"],
  ["RAÍZ", "SQRT"],
  ["REDONDEAR.MÁS", "ROUNDUP"],
]) {
  CANONICAL.set(alias, en);
}

/** Aggregates that, written with nothing inside (`=SUM()`), take the cells above. */
const ABOVE_BY_DEFAULT = new Set(["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "MEDIAN", "PRODUCT"]);

// ---------------------------------------------------------------- evaluation

class CellErr extends Error {
  readonly code: CellError;
  readonly info?: ErrorInfo;
  constructor(code: CellError, why?: string | ErrorInfo, params?: Record<string, string>) {
    super(code);
    this.code = code;
    this.info = typeof why === "string" ? { code: why, params } : why;
  }
}

/** Passes on the error of another cell, keeping why it happened. */
const fail = (v: CellValue & { kind: "error" }): never => {
  throw new CellErr(v.error, v.info);
};

const num = (value: Dec, fmt?: NumFormat): CellValue => ({ kind: "number", value, fmt });
const fmtOf = (v: CellValue) => (v.kind === "number" ? v.fmt : undefined);
const noDate = (f: NumFormat | undefined) => (f?.date ? undefined : f);

/**
 * The look of a sum of differently written numbers: the most decimals and thousands grouping if
 * any has them, the first currency sign. `1.200 €` + `3,50` shows `1.203,50 €`.
 */
function mergeFmt(a: NumFormat | undefined, b: NumFormat | undefined): NumFormat | undefined {
  // Euros and dollars can't be added without an exchange rate.
  const ca = currencyOf(a);
  const cb = currencyOf(b);
  if (ca && cb && ca !== cb) throw new CellErr("#VALUE!", "currency-mix", { a: ca, b: cb });
  if (!a || !b) return a ?? b;
  if (a.date || b.date || a.percent !== b.percent) return a;
  // The sign stays where the first amount had it (`€5` + `3 €` shows `€8`).
  const sign = ca ? a : cb ? b : a;
  return {
    ...a,
    decimals: Math.max(a.decimals, b.decimals),
    grouped: a.grouped || b.grouped,
    prefix: sign.prefix,
    suffix: sign.suffix,
  };
}

/**
 * `*` and `/`: a percentage cell gives way to an amount (`=B2*B4` with B4 `21 %` stays in €).
 * Money times or over a number stays money; money over money (a ratio or an exchange rate),
 * money times money and a number over money are plain numbers, whatever the order.
 */
function productFmt(
  a: NumFormat | undefined,
  b: NumFormat | undefined,
  op: "*" | "/",
): NumFormat | undefined {
  const ca = currencyOf(a);
  const cb = currencyOf(b);
  if (ca && cb) return undefined;
  if (cb) return op === "/" ? noDate(a) : noDate(b);
  if (a?.percent && b && !b.percent) return noDate(b);
  return noDate(a ?? b);
}

/** A table and how its numbers are written. */
interface Sheet {
  grid: string[][];
  locale: CalcLocale;
}

/** All the tables a formula can reach, with one cache and one cycle guard across them. */
class Book {
  private readonly sheets = new Map<string, Sheet>();
  private readonly cache = new Map<string, CellValue>();
  private readonly visiting = new Set<string>();
  private readonly parsed = new Map<string, Node | null>();
  private readonly appLocale: CalcLocale;
  private readonly today: Date;
  private readonly tables: ReadonlyMap<string, string[][]>;
  private readonly display?: CalcLocale;
  private readonly currency?: string;

  constructor(appLocale: CalcLocale, ctx: TableContext) {
    this.appLocale = appLocale;
    this.today = ctx.today ?? new Date();
    this.tables = ctx.tables ?? new Map();
    this.display = ctx.display;
    this.currency = ctx.currency;
  }

  /** The style results are shown in: the fixed one from Ajustes, else the table's own. */
  shownLocale(key: string): CalcLocale {
    return this.display ?? this.sheet(key).locale;
  }

  /** Whether a fixed number style groups every result's thousands. */
  get groupAll(): boolean {
    return this.display !== undefined;
  }

  /** A value as shown: with a fixed number style, money also moves its sign (`1.500 €` → `€1,500`). */
  show(key: string, v: CellValue): string {
    const locale = this.shownLocale(key);
    const sym = v.kind === "number" ? currencyOf(v.fmt) : "";
    if (this.display && sym && v.kind === "number") {
      return formatNumber(v.value, currencyFmt(sym, locale, v.fmt?.decimals ?? 0), locale);
    }
    return formatCellValue(v, locale, this.groupAll);
  }

  /** The symbol `MONEDA(x)` uses when none is given. */
  defaultCurrency(key: string): string {
    return this.currency || (this.shownLocale(key) === "es" ? "€" : "$");
  }

  addSheet(key: string, grid: string[][]): Sheet {
    const sheet = { grid, locale: detectTableLocale(grid, this.appLocale) };
    this.sheets.set(key, sheet);
    return sheet;
  }

  sheet(key: string): Sheet {
    const s = this.sheets.get(key);
    if (s) return s;
    const grid = this.tables.get(key);
    if (!grid) throw new CellErr("#REF!", "no-table", { name: key });
    return this.addSheet(key, grid);
  }

  node(key: string, r: number, c: number): Node | null {
    const id = `${key}\u0000${r}:${c}`;
    if (!this.parsed.has(id)) {
      const sheet = this.sheet(key);
      this.parsed.set(id, parseFormula(sheet.grid[r][c], sheet.locale));
    }
    return this.parsed.get(id)!;
  }

  value(key: string, ref: Ref): CellValue {
    const sheet = this.sheet(key);
    const { row, col } = ref;
    if (row < 0 || col < 0 || row >= sheet.grid.length) {
      throw new CellErr("#REF!", "out-of-table", {
        cell: columnName(Math.max(col, 0)) + (row + 1),
      });
    }
    if (col >= sheet.grid[row].length) return { kind: "empty" };
    const id = `${key}\u0000${row}:${col}`;
    const hit = this.cache.get(id);
    if (hit) return hit;
    if (this.visiting.has(id)) throw new CellErr("#CIRC!", "circular");
    this.visiting.add(id);
    let v: CellValue;
    try {
      v = this.compute(key, row, col);
    } catch (e) {
      if (!(e instanceof CellErr)) throw e;
      v = { kind: "error", error: e.code, info: e.info };
    } finally {
      this.visiting.delete(id);
    }
    this.cache.set(id, v);
    return v;
  }

  private compute(key: string, row: number, col: number): CellValue {
    const sheet = this.sheet(key);
    const raw = sheet.grid[row][col];
    if (!raw.trim()) return { kind: "empty" };
    if (isFormula(raw)) {
      const node = this.node(key, row, col);
      if (!node) return { kind: "text", text: raw.trim() };
      const v = new Scope(this, key, { row, col }).eval(node);
      return v.kind === "empty" ? num(new D(0)) : v;
    }
    const n = parseCellValue(raw, sheet.locale);
    return n ? num(n.value, n.fmt) : { kind: "text", text: raw.replace(/\\\|/g, "|").trim() };
  }

  todaySerial(): number {
    const t = this.today;
    return serialOf(t.getFullYear(), t.getMonth() + 1, t.getDate())!;
  }

  /** A date written in the table sets the look of computed dates; otherwise the language's. */
  dateStyle(key: string): DateStyle {
    const sheet = this.sheet(key);
    for (const row of sheet.grid) {
      for (const raw of row) {
        const d = parseCellValue(raw, sheet.locale)?.fmt.date;
        if (d) return d;
      }
    }
    return sheet.locale === "es" ? "dmy" : "iso";
  }

  /**
   * Cells that add up whole columns (`B:B`, `SUM()`) are left out of whole-column ranges, so a
   * Total and an Average row can both use them without a circular reference.
   */
  isTotalCell(key: string, r: number, c: number): boolean {
    const raw = this.sheet(key).grid[r]?.[c] ?? "";
    if (!isFormula(raw)) return false;
    const body = raw.replace(/^\s*=/, "").replace(/"(?:[^"]|"")*"/g, "");
    return /(^|[^\w!])\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(])|\(\s*\)/.test(body);
  }
}

/** Evaluates the formula of one cell. */
class Scope {
  private readonly book: Book;
  private readonly key: string;
  private readonly self: Ref;
  constructor(book: Book, key: string, self: Ref) {
    this.book = book;
    this.key = key;
    this.self = self;
  }

  eval(n: Node): CellValue {
    switch (n.k) {
      case "num":
        return num(n.v, n.fmt);
      case "str":
        return { kind: "text", text: n.v };
      case "bool":
        return { kind: "bool", value: n.v };
      case "ref":
        return this.read(n.table ?? this.key, n.ref);
      case "range":
      case "cols": {
        // A single cell written as a range (`B2:B2`) still works; anything bigger needs a function.
        const cells = this.cells(n);
        if (cells.length === 1) return cells[0];
        throw new CellErr("#VALUE!", "range-as-value");
      }
      case "neg": {
        const a = this.eval(n.a);
        return num(this.number(a).neg(), noDate(fmtOf(a)));
      }
      case "pct":
        // `%` in a formula only divides by 100 (`=B2*21%`); cells written `21 %` show as percents.
        return num(this.number(this.eval(n.a)).div(100));
      case "bin":
        return this.binary(n.op, this.eval(n.a), this.eval(n.b));
      case "call":
        return this.call(n.name, n.args);
    }
  }

  /** Another cell's value; its error says which cell it comes from. */
  private read(key: string, ref: Ref): CellValue {
    const v = this.book.value(key, ref);
    if (v.kind !== "error" || v.info?.at) return v;
    const cell = columnName(ref.col) + (ref.row + 1);
    const at = key === this.key ? cell : `${key}!${cell}`;
    return { ...v, info: { ...(v.info ?? { code: "error" }), at } };
  }

  private binary(op: BinOp, a: CellValue, b: CellValue): CellValue {
    if (a.kind === "error") fail(a);
    if (b.kind === "error") fail(b);
    if (op === "&") return { kind: "text", text: this.text(a) + this.text(b) };
    if (COMPARE.includes(op)) {
      const c = compareValues(a, b);
      const results: Record<string, boolean> = {
        "=": c === 0,
        "<>": c !== 0,
        "<": c < 0,
        ">": c > 0,
        "<=": c <= 0,
        ">=": c >= 0,
      };
      return { kind: "bool", value: results[op] };
    }
    const x = this.number(a);
    const y = this.number(b);
    const fa = fmtOf(a);
    const fb = fmtOf(b);
    switch (op) {
      case "+":
        // A date plus days is a date; two dates added make no date.
        return num(
          x.plus(y),
          fa?.date && fb?.date ? undefined : fa?.date ? fa : fb?.date ? fb : mergeFmt(fa, fb),
        );
      case "-":
        // A date minus a date is a number of days.
        if (fa?.date && fb?.date) return num(x.minus(y));
        return num(x.minus(y), fa?.date ? fa : noDate(mergeFmt(fa, fb)));
      case "*":
      case "/": {
        if (op === "/" && y.isZero()) throw new CellErr("#DIV/0!", "div-zero");
        return num(op === "*" ? x.times(y) : x.div(y), productFmt(fa, fb, op));
      }
      default:
        return num(power(x, y), noDate(fa));
    }
  }

  /** Arithmetic operand: empty is 0, TRUE is 1, numeric text counts, an error propagates. */
  number(v: CellValue): Dec {
    switch (v.kind) {
      case "number":
        return v.value;
      case "empty":
        return new D(0);
      case "bool":
        return new D(v.value ? 1 : 0);
      case "error":
        return fail(v);
      case "text": {
        const n = parseCellValue(v.text, this.book.sheet(this.key).locale);
        if (n) return n.value;
        throw new CellErr("#VALUE!", "not-number", { text: v.text });
      }
    }
  }

  private text(v: CellValue): string {
    if (v.kind === "error") fail(v);
    return this.book.show(this.key, v);
  }

  private truth(v: CellValue): boolean {
    if (v.kind === "bool") return v.value;
    if (v.kind === "text") {
      const t = v.text.toUpperCase();
      if (TRUE_NAMES.has(t)) return true;
      if (FALSE_NAMES.has(t)) return false;
      throw new CellErr("#VALUE!", "not-boolean", { text: v.text });
    }
    return !this.number(v).isZero();
  }

  /** The cells of a range or of whole columns, row by row. */
  private cells(n: Node & { k: "range" | "cols" }): CellValue[] {
    const key = n.table ?? this.key;
    const sheet = this.book.sheet(key);
    let r0: number, r1: number, c0: number, c1: number;
    if (n.k === "range") {
      [r0, r1] = [Math.min(n.from.row, n.to.row), Math.max(n.from.row, n.to.row)];
      [c0, c1] = [Math.min(n.from.col, n.to.col), Math.max(n.from.col, n.to.col)];
      if (r1 >= sheet.grid.length) {
        throw new CellErr("#REF!", "out-of-table", { cell: columnName(c1) + (r1 + 1) });
      }
    } else {
      [r0, r1] = [0, sheet.grid.length - 1];
      [c0, c1] = [Math.min(n.c0, n.c1), Math.max(n.c0, n.c1)];
    }
    const out: CellValue[] = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (n.k === "cols") {
          // Whole columns leave out this cell and the other totals over whole columns.
          if (key === this.key && r === this.self.row && c === this.self.col) continue;
          if (this.book.isTotalCell(key, r, c)) continue;
        }
        out.push(this.read(key, { row: r, col: c }));
      }
    }
    return out;
  }

  /** The cells an argument covers, in order (one value for anything else). */
  private rangeOf(a: Node): CellValue[] {
    return a.k === "range" || a.k === "cols" ? this.cells(a) : [this.eval(a)];
  }

  /** The numbers among the arguments, like Excel: text and empty cells of ranges are skipped. */
  private numbers(args: Node[]): { nums: Dec[]; fmt?: NumFormat } {
    const nums: Dec[] = [];
    let fmt: NumFormat | undefined;
    for (const a of args) {
      const fromCells = a.k === "range" || a.k === "cols" || a.k === "ref";
      for (const v of this.rangeOf(a)) {
        if (v.kind === "error") fail(v);
        if (v.kind === "number") {
          nums.push(v.value);
          fmt = nums.length === 1 ? v.fmt : mergeFmt(fmt, v.fmt);
        } else if (!fromCells && v.kind !== "empty") nums.push(this.number(v));
      }
    }
    return { nums, fmt };
  }

  /** `SUM()` with nothing inside: the cells above it in its column, below the header. */
  private aboveArgs(): Node[] {
    if (this.self.row <= 1) return [];
    const { row, col } = this.self;
    return [{ k: "range", from: { row: 1, col }, to: { row: row - 1, col } }];
  }

  private call(name: string, rawArgs: Node[]): CellValue {
    const fn = CANONICAL.get(name);
    if (!fn) throw new CellErr("#NAME?", "unknown-function", { name });
    const args = rawArgs.length === 0 && ABOVE_BY_DEFAULT.has(fn) ? this.aboveArgs() : rawArgs;
    const need = (min: number, max = min) => {
      if (args.length < min || args.length > max) {
        const count = min === max ? String(min) : max === Infinity ? `${min}+` : `${min}-${max}`;
        throw new CellErr("#VALUE!", "arg-count", { name, count, got: String(args.length) });
      }
    };
    const arg = (i: number) => this.eval(args[i]);
    const n = (i: number) => this.number(arg(i));
    const sum = (xs: Dec[]) => xs.reduce((s, v) => s.plus(v), new D(0));
    switch (fn) {
      case "SUM": {
        const { nums, fmt } = this.numbers(args);
        return num(sum(nums), noDate(fmt));
      }
      case "AVERAGE": {
        const { nums, fmt } = this.numbers(args);
        if (!nums.length) throw new CellErr("#DIV/0!", "no-numbers");
        return num(sum(nums).div(nums.length), fmt);
      }
      case "MIN":
      case "MAX": {
        const { nums, fmt } = this.numbers(args);
        if (!nums.length) return num(new D(0));
        return num(fn === "MIN" ? D.min(...nums) : D.max(...nums), fmt);
      }
      case "MEDIAN": {
        const { nums, fmt } = this.numbers(args);
        if (!nums.length) throw new CellErr("#NUM!", "no-numbers");
        const s = [...nums].sort((a, b) => a.comparedTo(b));
        const mid = Math.floor(s.length / 2);
        return num(s.length % 2 ? s[mid] : s[mid - 1].plus(s[mid]).div(2), fmt);
      }
      case "PRODUCT": {
        const { nums, fmt } = this.numbers(args);
        const product = nums.reduce((p, v) => p.times(v), new D(1));
        return num(product, noDate(fmt?.percent ? undefined : fmt));
      }
      case "COUNT":
        return num(new D(this.numbers(args).nums.length));
      case "COUNTA": {
        let count = 0;
        for (const a of args) for (const v of this.rangeOf(a)) if (v.kind !== "empty") count++;
        return num(new D(count));
      }
      case "SUMIF":
      case "AVERAGEIF":
      case "COUNTIF": {
        need(2, fn === "COUNTIF" ? 2 : 3);
        const range = this.rangeOf(args[0]);
        const matches = criterion(arg(1), this.book.sheet(this.key).locale);
        const target = args[2] ? this.rangeOf(args[2]) : range;
        let count = 0;
        let total = new D(0);
        let fmt: NumFormat | undefined;
        range.forEach((v, i) => {
          if (!matches(v)) return;
          count++;
          const t = target[i];
          if (t?.kind === "number") {
            total = total.plus(t.value);
            fmt = count === 1 ? t.fmt : mergeFmt(fmt, t.fmt);
          } else if (t?.kind === "error") fail(t);
        });
        if (fn === "COUNTIF") return num(new D(count));
        if (fn === "SUMIF") return num(total, fmt);
        if (!count) throw new CellErr("#DIV/0!", "no-matches");
        return num(total.div(count), fmt);
      }
      case "IF": {
        need(2, 3);
        const branch = this.truth(arg(0)) ? args[1] : args[2];
        return branch ? this.eval(branch) : { kind: "bool", value: false };
      }
      case "IFERROR": {
        need(2);
        try {
          const v = arg(0);
          if (v.kind !== "error") return v;
        } catch (e) {
          if (!(e instanceof CellErr)) throw e;
        }
        return arg(1);
      }
      case "AND":
      case "OR": {
        const truths: boolean[] = [];
        for (const a of args) {
          for (const v of this.rangeOf(a)) {
            if (v.kind === "error") fail(v);
            if (v.kind !== "empty" && v.kind !== "text") truths.push(this.truth(v));
          }
        }
        if (!truths.length) throw new CellErr("#VALUE!", "no-conditions");
        return { kind: "bool", value: fn === "AND" ? truths.every(Boolean) : truths.some(Boolean) };
      }
      case "NOT":
        need(1);
        return { kind: "bool", value: !this.truth(arg(0)) };
      case "ROUND":
      case "ROUNDUP":
      case "ROUNDDOWN": {
        need(1, 2);
        const x = arg(0);
        const d = args[1] ? n(1).trunc().toNumber() : 0;
        const f = new D(10).pow(d);
        // Away from zero for ROUND's halves and for ROUNDUP, like Excel.
        const mode =
          fn === "ROUND"
            ? Decimal.ROUND_HALF_UP
            : fn === "ROUNDUP"
              ? Decimal.ROUND_UP
              : Decimal.ROUND_DOWN;
        return num(this.number(x).times(f).toDecimalPlaces(0, mode).div(f), noDate(fmtOf(x)));
      }
      case "INT": {
        need(1);
        const x = arg(0);
        return num(this.number(x).toDecimalPlaces(0, Decimal.ROUND_FLOOR), noDate(fmtOf(x)));
      }
      case "ABS": {
        need(1);
        const x = arg(0);
        return num(this.number(x).abs(), noDate(fmtOf(x)));
      }
      case "MOD": {
        need(2);
        const x = arg(0);
        const d = n(1);
        if (d.isZero()) throw new CellErr("#DIV/0!", "div-zero");
        // The sign of the divisor, like Excel: MOD(-3; 2) is 1.
        const v = this.number(x);
        return num(v.minus(d.times(v.div(d).floor())), noDate(fmtOf(x)));
      }
      case "POWER": {
        need(2);
        const x = arg(0);
        return num(power(this.number(x), n(1)), noDate(fmtOf(x)));
      }
      case "SQRT": {
        need(1);
        const x = n(0);
        if (x.isNeg()) throw new CellErr("#NUM!", "sqrt-negative");
        return num(x.sqrt());
      }
      case "CONCAT": {
        const parts: string[] = [];
        for (const a of args) for (const v of this.rangeOf(a)) parts.push(this.text(v));
        return { kind: "text", text: parts.join("") };
      }
      case "CURRENCY": {
        // `MONEDA(x)`, `MONEDA(x; 0)`, `MONEDA(x; "$")`, `MONEDA(x; 2; "$")`. Unlike Excel the
        // result is still a number, so other formulas can add it up and the table sorts it.
        need(1, 3);
        let decimals = 2;
        let symbol = "";
        for (const i of [1, 2]) {
          if (!args[i]) continue;
          const v = arg(i);
          if (v.kind === "text" && i === args.length - 1 && !parseCellValue(v.text, "es")) {
            symbol = v.text.trim();
          } else if (i === 1) {
            decimals = this.number(v).trunc().toNumber();
          } else throw new CellErr("#VALUE!", "currency-args");
        }
        if (decimals < 0 || decimals > 10) throw new CellErr("#VALUE!", "currency-decimals");
        if (symbol.length > 5 || /\d/.test(symbol)) {
          throw new CellErr("#VALUE!", "currency-symbol", { text: symbol });
        }
        const sym = symbol || this.book.defaultCurrency(this.key);
        return num(n(0), currencyFmt(sym, this.book.shownLocale(this.key), decimals));
      }
      case "TODAY":
        need(0);
        return num(new D(this.book.todaySerial()), {
          ...PLAIN,
          date: this.book.dateStyle(this.key),
        });
      case "DATE": {
        need(3);
        const [y, m, d] = [n(0), n(1), n(2)].map((x) => x.trunc().toNumber());
        // Months and days past their end roll over, like Excel: DATE(2026; 13; 1) is 2027-01-01.
        const t = Date.UTC(y, m - 1, d);
        if (!Number.isFinite(t)) throw new CellErr("#NUM!", "bad-date");
        const serial = Math.round((t - EPOCH) / DAY_MS);
        return num(new D(serial), { ...PLAIN, date: this.book.dateStyle(this.key) });
      }
      case "YEAR":
      case "MONTH":
      case "DAY": {
        need(1);
        const { y, m, d } = dateOfSerial(n(0).toNumber());
        return num(new D(fn === "YEAR" ? y : fn === "MONTH" ? m : d));
      }
      case "DAYS":
        need(2);
        return num(n(0).floor().minus(n(1).floor()));
    }
    throw new CellErr("#NAME?", "unknown-function", { name });
  }
}

function power(x: Dec, y: Dec): Dec {
  if (x.isZero() && y.isNeg()) throw new CellErr("#DIV/0!", "div-zero");
  if (x.isNeg() && !y.isInteger()) throw new CellErr("#NUM!", "root-negative");
  const v = x.pow(y);
  if (!v.isFinite()) throw new CellErr("#NUM!", "too-big");
  return v;
}

/** Empty compares as 0 against numbers, "" against text and FALSE against booleans. */
function fillEmpty(v: CellValue, other: CellValue): CellValue {
  if (v.kind !== "empty") return v;
  if (other.kind === "text") return { kind: "text", text: "" };
  if (other.kind === "bool") return { kind: "bool", value: false };
  return num(new D(0));
}

/** Excel's order: numbers < text < booleans; text compares without case. */
function compareValues(x: CellValue, y: CellValue): number {
  const a = fillEmpty(x, y);
  const b = fillEmpty(y, x);
  const rank = (v: CellValue) =>
    v.kind === "number" ? 0 : v.kind === "text" ? 1 : v.kind === "bool" ? 2 : -1;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (a.kind === "number" && b.kind === "number") return a.value.comparedTo(b.value);
  if (a.kind === "text" && b.kind === "text") {
    return a.text.localeCompare(b.text, undefined, { sensitivity: "accent" });
  }
  if (a.kind === "bool" && b.kind === "bool") return Number(a.value) - Number(b.value);
  return 0;
}

/** SUMIF/COUNTIF criteria: `5`, `">10"`, `"<>pagado"`, `"pend*"` (`*` and `?` wildcards). */
function criterion(c: CellValue, locale: CalcLocale): (v: CellValue) => boolean {
  if (c.kind === "number" || c.kind === "bool") {
    return (v) => v.kind === c.kind && compareValues(v, c) === 0;
  }
  if (c.kind !== "text") return (v) => v.kind === "empty";
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c.text)!;
  const op = m[1] ?? "=";
  const rest = m[2].trim();
  if (!rest) return op === "<>" ? (v) => v.kind !== "empty" : (v) => v.kind === "empty";
  const n = parseCellValue(rest, locale);
  const target: CellValue = n ? num(n.value) : { kind: "text", text: rest };
  const wildcard = !n && /[*?]/.test(rest);
  const re = wildcard
    ? new RegExp(
        "^" +
          rest
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*/g, ".*")
            .replace(/\?/g, ".") +
          "$",
        "i",
      )
    : null;
  return (v) => {
    if (v.kind === "error") return false;
    if (re) {
      const hit = v.kind === "text" && re.test(v.text);
      return op === "<>" ? !hit : op === "=" && hit;
    }
    // Numbers only match numbers and text only text, as in Excel.
    if ((target.kind === "number") !== (v.kind === "number")) return op === "<>";
    const cmp = compareValues(v, target);
    if (op === "=") return cmp === 0;
    if (op === "<>") return cmp !== 0;
    if (op === "<") return cmp < 0;
    if (op === ">") return cmp > 0;
    if (op === "<=") return cmp <= 0;
    return cmp >= 0;
  };
}

/**
 * Evaluates every cell of a table. `grid[r][c]` is the raw text of each cell, header first and
 * without the `|---|` delimiter row, so `A1` is the first header cell and `A2` the first body cell.
 * Numbers are read and shown in the table's own style (see `detectTableLocale`), else the app's.
 */
export function evaluateTable(
  grid: string[][],
  appLocale: CalcLocale,
  ctx: TableContext = {},
): CellResult[][] {
  // A table without numbers of its own (a summary of other tables) shows them in their style.
  let locale = appLocale;
  if (!tableLocaleVote(grid) && ctx.tables?.size) {
    const used =
      grid
        .flat()
        .join(" ")
        .match(/[\p{L}_][\p{L}\p{N}_]*(?=!)/gu) ?? [];
    for (const name of used) {
      const other = ctx.tables.get(name.toLowerCase());
      const vote = other && tableLocaleVote(other);
      if (vote) {
        locale = vote;
        break;
      }
    }
  }
  const book = new Book(locale, ctx);
  // A named table is the same sheet whether reached from itself or from another table.
  const key = ctx.name?.toLowerCase() ?? "\u0000self";
  book.addSheet(key, grid);
  return grid.map((cells, r) =>
    cells.map((raw, c): CellResult => {
      const value = book.value(key, { row: r, col: c });
      if (!isFormula(raw)) return { formula: false, value, display: null };
      if (!book.node(key, r, c)) {
        const why = parseOrWhy(raw).why;
        return { formula: false, value, display: null, syntax: why };
      }
      return { formula: true, value, display: book.show(key, value) };
    }),
  );
}

// ---------------------------------------------------------------- editing helpers

/**
 * `=SUM(…)` for the Σ button: the numbers right above the cell in its column, else those to
 * its left in its row. Function names follow the app language.
 */
export function autoSumFormula(
  grid: string[][],
  row: number,
  col: number,
  locale: CalcLocale,
): string {
  const name = locale === "es" ? "SUMA" : "SUM";
  const tableLocale = detectTableLocale(grid, locale);
  const isNum = (r: number, c: number) => {
    const raw = grid[r]?.[c] ?? "";
    return isFormula(raw) || parseCellValue(raw, tableLocale) !== null;
  };
  let top = row;
  while (top - 1 >= 1 && isNum(top - 1, col)) top--;
  if (top < row) return `=${name}(${columnName(col)}${top + 1}:${columnName(col)}${row})`;
  let left = col;
  while (left - 1 >= 0 && isNum(row, left - 1)) left--;
  if (left < col) {
    return `=${name}(${columnName(left)}${row + 1}:${columnName(col - 1)}${row + 1})`;
  }
  return `=${name}()`;
}

/** The table's markdown with every formula replaced by its value, to paste elsewhere. */
export function tableWithValues(
  rows: string[],
  appLocale: CalcLocale,
  ctx: TableContext = {},
): string {
  const results = evaluateTable(tableGrid(rows), appLocale, ctx);
  let g = 0;
  return rows
    .map((raw) => {
      if (isDelimiterRow(raw)) return raw;
      const res = results[g++];
      const ranges = tableCellRanges(raw);
      let out = raw;
      for (let c = ranges.length - 1; c >= 0; c--) {
        const r = res?.[c];
        if (!r?.formula || r.display === null) continue;
        const [a, b] = ranges[c];
        out = out.slice(0, a) + ` ${r.display.replace(/\|/g, "\\|")} ` + out.slice(b);
      }
      return out;
    })
    .join("\n");
}

export type StructureChange = { axis: "row" | "col"; at: number; delta: 1 | -1 };

const SHIFT_RE =
  /"(?:[^"]|"")*"|([\p{L}_][\p{L}\p{N}_]*!)?(\$?)([A-Za-z]{1,3})(\$?)(\d{1,6})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,6}))?(?![\p{L}\p{N}_(.])|([\p{L}_][\p{L}\p{N}_]*!)?(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_(])/gu;

/**
 * Keeps a formula pointing at the same cells after a row or column is inserted (`delta` 1, the
 * new one gets index `at`) or deleted (`delta` -1, index `at` goes away), as Excel does. A
 * reference to a deleted cell becomes `#REF!`; a range loses the deleted row. A range that ends
 * right above an inserted row grows into it when the formula is below it (a Total row).
 * `self` is the formula's own cell before the change. References to other tables stay as they are.
 */
export function shiftFormula(formula: string, change: StructureChange, self: Ref): string {
  if (!isFormula(formula)) return formula;
  const { axis, at, delta } = change;
  const selfIdx = axis === "row" ? self.row : self.col;
  const moveIdx = (i: number): number | null => {
    if (delta === 1) return i >= at ? i + 1 : i;
    if (i === at) return null;
    return i > at ? i - 1 : i;
  };
  const moveRange = (a: number, b: number): [number, number] | null => {
    let lo = Math.min(a, b);
    let hi = Math.max(a, b);
    if (delta === 1) {
      const grow = hi === at - 1 && selfIdx >= at;
      return [lo >= at ? lo + 1 : lo, hi >= at || grow ? hi + 1 : hi];
    }
    if (lo === at && hi === at) return null;
    lo = lo > at ? lo - 1 : lo;
    hi = hi >= at ? hi - 1 : hi;
    return [lo, hi];
  };
  const cell = (c$: string, col: number, r$: string, row: number) =>
    `${c$}${columnName(col)}${r$}${row + 1}`;
  const replaced = formula.replace(
    SHIFT_RE,
    (
      whole: string,
      table: string | undefined,
      c1$: string,
      c1: string,
      r1$: string,
      r1: string,
      c2$: string | undefined,
      c2: string | undefined,
      r2$: string | undefined,
      r2: string | undefined,
      ctable: string | undefined,
      cc1$: string | undefined,
      cc1: string | undefined,
      cc2$: string | undefined,
      cc2: string | undefined,
      offset: number,
      str: string,
    ) => {
      if (whole.startsWith('"') || table || ctable) return whole;
      // Part of a longer word (a function name like LOG10): not a reference.
      const before = str[offset - 1];
      if (before && /[\p{L}\p{N}_.!]/u.test(before)) return whole;
      if (cc1 !== undefined) {
        if (axis === "row") return whole;
        const r = moveRange(columnIndex(cc1), columnIndex(cc2!));
        return r ? `${cc1$}${columnName(r[0])}:${cc2$}${columnName(r[1])}` : "#REF!";
      }
      const a = { col: columnIndex(c1), row: Number(r1) - 1 };
      if (c2 === undefined) {
        const i = moveIdx(axis === "row" ? a.row : a.col);
        if (i === null) return "#REF!";
        return axis === "row" ? cell(c1$, a.col, r1$, i) : cell(c1$, i, r1$, a.row);
      }
      const b = { col: columnIndex(c2), row: Number(r2) - 1 };
      const r = axis === "row" ? moveRange(a.row, b.row) : moveRange(a.col, b.col);
      if (!r) return "#REF!";
      return axis === "row"
        ? `${cell(c1$, a.col, r1$, r[0])}:${cell(c2$!, b.col, r2$!, r[1])}`
        : `${cell(c1$, r[0], r1$, a.row)}:${cell(c2$!, r[1], r2$!, b.row)}`;
    },
  );
  return replaced;
}

/** Cells a formula refers to in its own table, in order, for highlighting while it is edited. */
export function formulaRefs(formula: string, _locale?: CalcLocale): { from: Ref; to: Ref }[] {
  if (!isFormula(formula)) return [];
  const body = formula.replace(/^\s*=/, "");
  let toks: Token[] = [];
  // Half-typed formulas: read as much as can be tokenized.
  for (let end = body.length; end > 0; end--) {
    try {
      toks = tokenize(body.slice(0, end));
      break;
    } catch {
      // shorten and retry
    }
  }
  const out: { from: Ref; to: Ref }[] = [];
  for (const t of toks) {
    if (t.t === "ref" && !t.table) out.push({ from: t.ref, to: t.ref });
    else if (t.t === "range" && !t.table) out.push({ from: t.from, to: t.to });
  }
  return out;
}

/** Calls `fn` for each reference to this table's cells in a formula; strings and `other!B2` are skipped. */
function rewriteRefs(
  formula: string,
  fn: {
    cell: (c$: string, col: number, r$: string, row: number) => string;
    range: (a: Ref, b: Ref, marks: [string, string, string, string]) => string;
    cols: (c0: number, c1: number, marks: [string, string]) => string;
  },
): string {
  return formula.replace(
    SHIFT_RE,
    (
      whole: string,
      table: string | undefined,
      c1$: string,
      c1: string,
      r1$: string,
      r1: string,
      c2$: string | undefined,
      c2: string | undefined,
      r2$: string | undefined,
      r2: string | undefined,
      ctable: string | undefined,
      cc1$: string | undefined,
      cc1: string | undefined,
      cc2$: string | undefined,
      cc2: string | undefined,
      offset: number,
      str: string,
    ) => {
      if (whole.startsWith('"') || table || ctable) return whole;
      const before = str[offset - 1];
      if (before && /[\p{L}\p{N}_.!]/u.test(before)) return whole;
      if (cc1 !== undefined) return fn.cols(columnIndex(cc1), columnIndex(cc2!), [cc1$!, cc2$!]);
      const a = { col: columnIndex(c1), row: Number(r1) - 1 };
      if (c2 === undefined) return fn.cell(c1$, a.col, r1$, a.row);
      const b = { col: columnIndex(c2), row: Number(r2) - 1 };
      return fn.range(a, b, [c1$, r1$, c2$!, r2$!]);
    },
  );
}

const refText = (c$: string, col: number, r$: string, row: number) =>
  `${c$}${columnName(col)}${r$}${row + 1}`;

/**
 * Keeps a formula pointing at the same cells after the rows (or columns) of its table are
 * reordered: moved by dragging, moved one step, or sorted. `newIndex[old]` is where each row
 * (column) went. A range follows its cells while they stay together; a range whose cells got
 * split up keeps its place, as it can't follow them all.
 */
export function remapFormula(
  formula: string,
  axis: "row" | "col",
  newIndex: readonly number[],
): string {
  if (!isFormula(formula)) return formula;
  const to = (i: number) => newIndex[i] ?? i;
  const span = (lo: number, hi: number): [number, number] => {
    const mapped: number[] = [];
    for (let i = lo; i <= hi; i++) mapped.push(to(i));
    const min = Math.min(...mapped);
    const max = Math.max(...mapped);
    return max - min === hi - lo ? [min, max] : [lo, hi];
  };
  return rewriteRefs(formula, {
    cell: (c$, col, r$, row) =>
      axis === "row" ? refText(c$, col, r$, to(row)) : refText(c$, to(col), r$, row),
    range: (a, b, [c1$, r1$, c2$, r2$]) => {
      if (axis === "row") {
        const [lo, hi] = span(Math.min(a.row, b.row), Math.max(a.row, b.row));
        return `${refText(c1$, a.col, r1$, lo)}:${refText(c2$, b.col, r2$, hi)}`;
      }
      const [lo, hi] = span(Math.min(a.col, b.col), Math.max(a.col, b.col));
      return `${refText(c1$, lo, r1$, a.row)}:${refText(c2$, hi, r2$, b.row)}`;
    },
    cols: (c0, c1, [m0, m1]) => {
      if (axis === "row") return `${m0}${columnName(c0)}:${m1}${columnName(c1)}`;
      const [lo, hi] = span(Math.min(c0, c1), Math.max(c0, c1));
      return `${m0}${columnName(lo)}:${m1}${columnName(hi)}`;
    },
  });
}

/**
 * A formula copied `by` rows (or columns) away, as a spreadsheet pastes it: relative references
 * move along, `$`-anchored ones stay. A reference pushed off the table becomes `#REF!`.
 */
export function offsetFormula(formula: string, axis: "row" | "col", by: number): string {
  if (!isFormula(formula) || by === 0) return formula;
  const move = (i: number, anchored: string) => (anchored ? i : i + by);
  return rewriteRefs(formula, {
    cell: (c$, col, r$, row) => {
      const r = axis === "row" ? move(row, r$) : row;
      const c = axis === "col" ? move(col, c$) : col;
      return r < 0 || c < 0 ? "#REF!" : refText(c$, c, r$, r);
    },
    range: (a, b, [c1$, r1$, c2$, r2$]) => {
      const ar = axis === "row" ? move(a.row, r1$) : a.row;
      const br = axis === "row" ? move(b.row, r2$) : b.row;
      const ac = axis === "col" ? move(a.col, c1$) : a.col;
      const bc = axis === "col" ? move(b.col, c2$) : b.col;
      if (Math.min(ar, br, ac, bc) < 0) return "#REF!";
      return `${refText(c1$, ac, r1$, ar)}:${refText(c2$, bc, r2$, br)}`;
    },
    cols: (c0, c1, [m0, m1]) => {
      if (axis === "row") return `${m0}${columnName(c0)}:${m1}${columnName(c1)}`;
      const a = move(c0, m0);
      const b = move(c1, m1);
      return Math.min(a, b) < 0 ? "#REF!" : `${m0}${columnName(a)}:${m1}${columnName(b)}`;
    },
  });
}

/**
 * Orders two evaluated cells for "Sort A to Z": numbers (and dates) by value before text,
 * text in the language's alphabetical order (`2` before `10`), empty cells always last.
 * `desc` reverses everything but the empty cells.
 */
export function compareCellValues(a: CellValue, b: CellValue, desc = false, locale = "es"): number {
  const empty = (v: CellValue) => v.kind === "empty" || (v.kind === "text" && v.text.trim() === "");
  if (empty(a) || empty(b)) return empty(a) === empty(b) ? 0 : empty(a) ? 1 : -1;
  const rank = (v: CellValue) =>
    v.kind === "number" ? 0 : v.kind === "text" ? 1 : v.kind === "bool" ? 2 : 3;
  let out = rank(a) - rank(b);
  if (out === 0) {
    if (a.kind === "number" && b.kind === "number") out = a.value.cmp(b.value);
    else if (a.kind === "text" && b.kind === "text") {
      out = a.text.localeCompare(b.text, locale, { numeric: true, sensitivity: "base" });
    } else if (a.kind === "bool" && b.kind === "bool") out = Number(a.value) - Number(b.value);
    else if (a.kind === "error" && b.kind === "error") out = a.error.localeCompare(b.error);
  }
  return desc ? -out : out;
}
