// Notium's scientific calculator: what each key writes, the LaTeX line being edited, and how a
// result is shown or written into the note. Pure module (no DOM): tested by tools/latex-calc.test.mjs.
import Decimal from "decimal.js";
import {
  evaluateLatex,
  formatNumber,
  rationalOf,
  type AngleUnit,
  type CalcFailure,
  type CalcLocale,
  type Quantity,
} from "./latexCalc.ts";

type Dec = Decimal;
const D = Decimal.clone({ precision: 40, toExpNeg: -9e15, toExpPos: 9e15 });

/* ---------- The line being typed: LaTeX plus a caret ---------- */

/** `text` is LaTeX; `caret` an offset into it. */
export interface Line {
  text: string;
  caret: number;
}

export const EMPTY_LINE: Line = { text: "", caret: 0 };

// Pieces the caret never stops inside.
const ATOM =
  /^(?:\\mathrm\{Ans\}|\\operatorname\{[A-Za-z#\\]+\}|\\left\||\\right\||\\left\(|\\right\)|\{,\}|\^\\circ ?|\\[A-Za-z]+ ?|\\.)/;
const ATOM_BEFORE =
  /(?:\\mathrm\{Ans\}|\\operatorname\{[A-Za-z#\\]+\}|\\left\||\\right\||\\left\(|\\right\)|\{,\}|\^\\circ ?|\\[A-Za-z]+ ?|\\.)$/;

/** `@` in `latex` marks where the caret goes; `#` is replaced by the operand before the caret. */
export function insert(line: Line, latex: string): Line {
  let { text, caret } = line;
  let piece = latex;
  if (piece.includes("#")) {
    const start = operandStart(text, caret);
    const operand = text.slice(start, caret);
    text = text.slice(0, start) + text.slice(caret);
    caret = start;
    // No operand: its slot stays empty and takes the caret.
    piece = operand ? piece.replace("#", operand) : piece.replace("@", "").replace("#", "@");
  }
  const at = piece.indexOf("@");
  const clean = piece.replace("@", "");
  return {
    text: text.slice(0, caret) + clean + text.slice(caret),
    caret: caret + (at < 0 ? clean.length : at),
  };
}

/** Start of the number, variable or bracketed group right before `caret` (`caret` when none). */
export function operandStart(text: string, caret: number): number {
  let i = caret;
  const before = () => text.slice(0, i);
  for (;;) {
    const b = before();
    const num = /(?:\d|\{,\}|\.)+$/.exec(b);
    if (num) {
      i -= num[0].length;
      break;
    }
    const ans = /\\mathrm\{Ans\}$|\\pi ?$|[A-Za-z]$/.exec(b);
    if (ans) {
      i -= ans[0].length;
      break;
    }
    const close = b.slice(-1);
    if (close === ")" || close === "}" || close === "|") {
      const open = matchingOpen(text, i - 1);
      if (open < 0) return caret;
      i = open;
      // The command or function the group belongs to: `\sqrt{2}`, `\frac{1}{2}`, `\sin(30)`.
      for (;;) {
        const b2 = before();
        const group = b2.endsWith("}") ? matchingOpen(text, i - 1) : -1;
        if (group >= 0) {
          i = group;
          continue;
        }
        const cmd = /(?:\\(?:operatorname\{[A-Za-z#]+\}|[A-Za-z]+)(?:\^\{-1\})?|\\left|\^|_)$/.exec(
          b2,
        );
        if (cmd) {
          i -= cmd[0].length;
          continue;
        }
        break;
      }
      break;
    }
    return caret;
  }
  return i;
}

function matchingOpen(text: string, close: number): number {
  const pairs: Record<string, string> = { ")": "(", "}": "{", "]": "[" };
  const c = text[close];
  if (c === "|") {
    const at = text.lastIndexOf("\\left|", close);
    return at;
  }
  const open = pairs[c];
  let depth = 0;
  for (let k = close; k >= 0; k--) {
    if (text[k] === c && text[k - 1] !== "\\") depth++;
    else if (text[k] === open && text[k - 1] !== "\\") {
      depth--;
      if (depth === 0) return text.slice(k - 5, k) === "\\left" ? k - 5 : k;
    }
  }
  return -1;
}

// Templates removed whole once every slot is empty.
const EMPTY_TEMPLATES =
  /\{\}\^\{\}\\mathrm\{P\}_\{\}|\\(?:frac|binom)\{\}\{\}|\\sqrt(?:\[3?\])?\{\}|\\log_\{\}\(\)|\\(?:sum|prod)_\{x=\}\^\{\}|\\int_\{\}\^\{\}\\,dx|\\left\|\\right\||\\l(?:floor|ceil) ?\\r(?:floor|ceil)|\^\{\}|_\{\}/g;

/** DEL: a whole command, an emptied template, or one character. */
export function backspace(line: Line): Line {
  const { text, caret } = line;
  if (caret === 0) return line;
  for (const m of text.matchAll(EMPTY_TEMPLATES)) {
    const end = m.index + m[0].length;
    if (caret > m.index && caret <= end)
      return { text: text.slice(0, m.index) + text.slice(end), caret: m.index };
  }
  const before = text.slice(0, caret);
  const after = text.slice(caret);
  // A function and its bracket: `\sin(` (with `)` right after it, both go).
  const fn = /\\(?:operatorname\{[A-Za-z#]+\}|[A-Za-z]+)(?:\^\{-1\})?\($|\\left\($|\($/.exec(
    before,
  );
  if (fn) {
    const closeLen = after.startsWith("\\right)") ? 7 : after.startsWith(")") ? 1 : 0;
    return {
      text: before.slice(0, -fn[0].length) + after.slice(closeLen),
      caret: caret - fn[0].length,
    };
  }
  // At the start of a slot: step out of it rather than break the template.
  if (/[{[]$/.test(before) || /[}\]]$/.test(before)) return moveLeft(line);
  const atom = ATOM_BEFORE.exec(before);
  const len = atom ? atom[0].length : 1;
  return { text: before.slice(0, -len) + after, caret: caret - len };
}

/** Delete forward (Shift + DEL). */
export function deleteForward(line: Line): Line {
  if (line.caret >= line.text.length) return line;
  const moved = moveRight(line);
  if (moved.caret === line.caret) return line;
  const removed = line.text.slice(line.caret, moved.caret);
  // Never delete half a template: stepping into a slot isn't a character.
  if (/[{}[\]]/.test(removed)) return line;
  return { text: line.text.slice(0, line.caret) + line.text.slice(moved.caret), caret: line.caret };
}

export function moveRight(line: Line): Line {
  const { text } = line;
  let i = line.caret;
  if (i >= text.length) return line;
  const atom = ATOM.exec(text.slice(i));
  i += atom ? atom[0].length : 1;
  // Straight into the next slot: `\frac|{` → `\frac{|`, `}|{` → `}{|`, `^{`, `_{`.
  for (;;) {
    const rest = text.slice(i);
    const prev = text[i - 1];
    if (
      /^[{[]/.test(rest) &&
      (prev === "}" || prev === "]" || /\\[A-Za-z]+$/.test(text.slice(0, i)))
    )
      i++;
    else if (/^[_^]\{/.test(rest) && prev !== "(") i += 2;
    else if (/^\\mathrm\{P\}_\{/.test(rest)) i += 12;
    else break;
  }
  return { text, caret: i };
}

export function moveLeft(line: Line): Line {
  const { text } = line;
  let i = line.caret;
  if (i <= 0) return line;
  const atom = ATOM_BEFORE.exec(text.slice(0, i));
  i -= atom ? atom[0].length : 1;
  for (;;) {
    const before = text.slice(0, i);
    if (/\\mathrm\{P\}_\{$/.test(before)) i -= 12;
    else if (/[}\]]\{$|\][{]$/.test(before)) i -= 1;
    else if (/[_^]\{$/.test(before) && before.length > 2) i -= 2;
    else if (/\\[A-Za-z]+[{[]$/.test(before)) i -= /\\[A-Za-z]+[{[]$/.exec(before)![0].length;
    else break;
  }
  return { text, caret: Math.max(0, i) };
}

/** ▲/▼ inside a fraction: between numerator and denominator (end of the slot). Null when not in one. */
export function moveVertical(line: Line, up: boolean): Line | null {
  const { text, caret } = line;
  const close = (open: number): number => {
    let depth = 0;
    for (let k = open; k < text.length; k++) {
      if (text[k] === "{" && text[k - 1] !== "\\") depth++;
      else if (text[k] === "}" && text[k - 1] !== "\\" && --depth === 0) return k;
    }
    return -1;
  };
  // The innermost fraction around the caret wins.
  for (
    let at = text.lastIndexOf("\\frac{", caret);
    at >= 0;
    at = text.lastIndexOf("\\frac{", at - 1)
  ) {
    const num = close(at + 5);
    const den = num < 0 || text[num + 1] !== "{" ? -1 : close(num + 1);
    if (den < 0) continue;
    if (caret > at + 5 && caret <= num) return up ? line : { text, caret: den };
    if (caret > num + 1 && caret <= den) return up ? { text, caret: num } : line;
    if (at === 0) break;
  }
  return null;
}

/* ---------- Keys ---------- */

export type Command =
  | "shift"
  | "alpha"
  | "exit"
  | "setup"
  | "insertNote"
  | "insertResult"
  | "optn"
  | "left"
  | "right"
  | "up"
  | "down"
  | "del"
  | "delForward"
  | "undo"
  | "ac"
  | "exe"
  | "approx"
  | "sd"
  | "mixed"
  | "eng"
  | "engBack"
  | "dms"
  | "fact"
  | "sto"
  | "recall"
  | "mPlus"
  | "mMinus"
  | "ran"
  | "ranInt"
  | "rnd"
  | "reset"
  | "pol"
  | "rec";

/** What a key does on one layer: write LaTeX (`@` caret, `#` previous operand), use a variable, or run a command. */
export type Action =
  | { label: string; latex: string; postfix?: boolean }
  | { label: string; variable: string }
  | { label: string; command: Command };

export interface CalcKey {
  id: string;
  base: Action;
  shift?: Action;
  alpha?: Action;
  kind?: "num" | "op" | "fn" | "mod" | "del" | "exe" | "nav";
}

const w = (label: string, latex: string, postfix = false): Action => ({ label, latex, postfix });
const c = (label: string, command: Command): Action => ({ label, command });
const v = (name: string): Action => ({ label: name, variable: name });

/** The keypad, row by row. `decimal` is the locale's separator key. */
export function keypad(locale: CalcLocale): { top: CalcKey[]; rows: CalcKey[][] } {
  const decimal = locale === "es" ? "{,}" : ".";
  return {
    // Around the arrow pad: SHIFT ALPHA · OPTN x³ on the left, EXIT INSERT · Abs log on the right.
    top: [
      { id: "shift", base: c("SHIFT", "shift"), kind: "mod" },
      { id: "alpha", base: c("ALPHA", "alpha"), kind: "mod" },
      { id: "exit", base: c("EXIT", "exit"), shift: c("SETUP", "setup"), kind: "nav" },
      {
        id: "insert",
        base: c("INSERT", "insertNote"),
        shift: c("RESULT", "insertResult"),
        kind: "exe",
      },
      { id: "optn", base: c("OPTN", "optn"), kind: "fn" },
      { id: "cube", base: w("x³", "^{3}", true), shift: w("∛", "\\sqrt[3]{@}"), kind: "fn" },
      {
        id: "abs",
        base: w("Abs", "\\left|@\\right|"),
        shift: w("⌊x⌋", "\\lfloor @\\rfloor "),
        alpha: w("⌈x⌉", "\\lceil @\\rceil "),
        kind: "fn",
      },
      { id: "logb", base: w("log□", "\\log_{@}()"), shift: w("mod", "\\bmod ", true), kind: "fn" },
    ],
    rows: [
      [
        { id: "frac", base: w("▭/▭", "\\frac{#}{@}"), kind: "fn" },
        { id: "sqrt", base: w("√", "\\sqrt{@}"), shift: w("∛", "\\sqrt[3]{@}"), kind: "fn" },
        { id: "sq", base: w("x²", "^{2}", true), kind: "fn" },
        { id: "pow", base: w("x^▭", "^{@}", true), shift: w("ⁿ√", "\\sqrt[@]{}"), kind: "fn" },
        { id: "log", base: w("log", "\\log(@)"), shift: w("10^▭", "10^{@}"), kind: "fn" },
        { id: "ln", base: w("ln", "\\ln(@)"), shift: w("e^▭", "e^{@}"), kind: "fn" },
      ],
      [
        { id: "neg", base: w("(−)", "-"), alpha: v("A"), kind: "fn" },
        { id: "dms", base: c("°′″", "dms"), shift: c("FACT", "fact"), alpha: v("B"), kind: "fn" },
        {
          id: "inv",
          base: w("x⁻¹", "^{-1}", true),
          shift: w("x!", "!", true),
          alpha: v("C"),
          kind: "fn",
        },
        {
          id: "sin",
          base: w("sin", "\\sin(@)"),
          shift: w("sin⁻¹", "\\arcsin(@)"),
          alpha: v("D"),
          kind: "fn",
        },
        {
          id: "cos",
          base: w("cos", "\\cos(@)"),
          shift: w("cos⁻¹", "\\arccos(@)"),
          alpha: v("E"),
          kind: "fn",
        },
        {
          id: "tan",
          base: w("tan", "\\tan(@)"),
          shift: w("tan⁻¹", "\\arctan(@)"),
          alpha: v("F"),
          kind: "fn",
        },
      ],
      [
        { id: "sto", base: c("STO", "sto"), shift: c("RECALL", "recall"), kind: "fn" },
        { id: "eng", base: c("ENG", "eng"), shift: c("←ENG", "engBack"), kind: "fn" },
        {
          id: "open",
          base: w("(", "("),
          shift: w("max", "\\max(@)"),
          alpha: w("min", "\\min(@)"),
          kind: "fn",
        },
        { id: "close", base: w(")", ")"), shift: w(",", ",\\,"), alpha: v("x"), kind: "fn" },
        { id: "sd", base: c("S⇔D", "sd"), shift: c("a b/c", "mixed"), alpha: v("y"), kind: "fn" },
        {
          id: "mplus",
          base: c("M+", "mPlus"),
          shift: c("M−", "mMinus"),
          alpha: v("M"),
          kind: "fn",
        },
      ],
      [
        {
          id: "7",
          base: w("7", "7"),
          shift: w("Σ", "\\sum_{x=@}^{}"),
          alpha: w("∫", "\\int_{@}^{}\\,dx"),
          kind: "num",
        },
        { id: "8", base: w("8", "8"), shift: w("∏", "\\prod_{x=@}^{}"), kind: "num" },
        { id: "9", base: w("9", "9"), shift: c("RESET", "reset"), kind: "num" },
        {
          id: "del",
          base: c("DEL", "del"),
          shift: c("DEL→", "delForward"),
          alpha: c("UNDO", "undo"),
          kind: "del",
        },
        { id: "ac", base: c("AC", "ac"), shift: c("OFF", "exit"), kind: "del" },
      ],
      [
        { id: "4", base: w("4", "4"), shift: w("GCD", "\\gcd(@)"), kind: "num" },
        { id: "5", base: w("5", "5"), shift: w("LCM", "\\operatorname{lcm}(@)"), kind: "num" },
        { id: "6", base: w("6", "6"), shift: w("mod", "\\bmod ", true), kind: "num" },
        {
          id: "times",
          base: w("×", "\\times ", true),
          shift: w("nPr", "{}^{#}\\mathrm{P}_{@}"),
          kind: "op",
        },
        { id: "div", base: w("÷", "\\div ", true), shift: w("nCr", "\\binom{#}{@}"), kind: "op" },
      ],
      [
        {
          id: "1",
          base: w("1", "1"),
          shift: w("sinh", "\\sinh(@)"),
          alpha: w("sinh⁻¹", "\\operatorname{arsinh}(@)"),
          kind: "num",
        },
        {
          id: "2",
          base: w("2", "2"),
          shift: w("cosh", "\\cosh(@)"),
          alpha: w("cosh⁻¹", "\\operatorname{arcosh}(@)"),
          kind: "num",
        },
        {
          id: "3",
          base: w("3", "3"),
          shift: w("tanh", "\\tanh(@)"),
          alpha: w("tanh⁻¹", "\\operatorname{artanh}(@)"),
          kind: "num",
        },
        { id: "plus", base: w("+", "+", true), shift: c("Pol", "pol"), kind: "op" },
        { id: "minus", base: w("−", "-", true), shift: c("Rec", "rec"), kind: "op" },
      ],
      [
        { id: "0", base: w("0", "0"), shift: c("Rnd", "rnd"), kind: "num" },
        {
          id: "dot",
          base: w(locale === "es" ? "," : ".", decimal),
          shift: c("Ran#", "ran"),
          alpha: c("RanInt", "ranInt"),
          kind: "num",
        },
        {
          id: "exp",
          base: w("×10ˣ", "\\times10^{@}", true),
          shift: w("π", "\\pi "),
          alpha: w("e", "e"),
          kind: "num",
        },
        { id: "ans", base: w("Ans", "\\mathrm{Ans}"), shift: w("%", "\\%", true), kind: "num" },
        { id: "exe", base: c("=", "exe"), shift: c("≈", "approx"), kind: "exe" },
      ],
    ],
  };
}

/** The OPTN menu: every extra function, in groups, for when the key labels aren't enough. */
export function optnMenu(): { group: string; items: Action[] }[] {
  return [
    {
      group: "calculus",
      items: [
        w("Σ", "\\sum_{x=@}^{}"),
        w("∏", "\\prod_{x=@}^{}"),
        w("∫", "\\int_{@}^{}\\,dx"),
        w("x!", "!", true),
        w("nPr", "{}^{#}\\mathrm{P}_{@}"),
        w("nCr", "\\binom{#}{@}"),
      ],
    },
    {
      group: "hyperbolic",
      items: [
        w("sinh", "\\sinh(@)"),
        w("cosh", "\\cosh(@)"),
        w("tanh", "\\tanh(@)"),
        w("sinh⁻¹", "\\operatorname{arsinh}(@)"),
        w("cosh⁻¹", "\\operatorname{arcosh}(@)"),
        w("tanh⁻¹", "\\operatorname{artanh}(@)"),
      ],
    },
    {
      group: "numbers",
      items: [
        w("GCD", "\\gcd(@)"),
        w("LCM", "\\operatorname{lcm}(@)"),
        w("mod", "\\bmod ", true),
        w("⌊x⌋", "\\lfloor @\\rfloor "),
        w("⌈x⌉", "\\lceil @\\rceil "),
        w("max", "\\max(@)"),
        w("min", "\\min(@)"),
        w("sgn", "\\operatorname{sgn}(@)"),
        w("Abs", "\\left|@\\right|"),
      ],
    },
    {
      group: "trig",
      items: [
        w("sec", "\\sec(@)"),
        w("csc", "\\csc(@)"),
        w("cot", "\\cot(@)"),
        w("π", "\\pi "),
        w("e", "e"),
        w("°", "^\\circ "),
      ],
    },
  ];
}

/** Keys that continue a result (`Ans+…`) rather than start a new calculation. */
export const continuesAns = (a: Action): boolean => "latex" in a && !!a.postfix;

/* ---------- Evaluating ---------- */

export interface Settings {
  angle: AngleUnit;
  /** Fractions shown when exact (`auto`) or always decimals. */
  fractions: "auto" | "decimal";
  /** Fixed decimals, or `null` for the usual 10 significant digits. */
  fix: number | null;
}

export const DEFAULT_SETTINGS: Settings = { angle: "deg", fractions: "auto", fix: null };

export const VARIABLES = ["A", "B", "C", "D", "E", "F", "x", "y", "M"] as const;

export type Memory = Record<string, Dec>;

/** How a result is shown: the toggles of S⇔D, a b/c, ENG and °′″ on the last answer. */
export type ResultForm =
  "auto" | "decimal" | "fraction" | "mixed" | "dms" | "fact" | { eng: number };

export type Evaluation =
  | {
      ok: true;
      value: Dec;
      inexact: boolean;
      /** The expression with random numbers fixed and `Ans` as written: what `=` computed. */
      resolved: string;
      /** For Pol( and Rec(: the two results. */
      pair?: [Dec, Dec];
    }
  | { ok: false; reason: CalcFailure };

function scopeOf(memory: Memory, ans: Dec): Map<string, Quantity> {
  const scope = new Map<string, Quantity>();
  for (const name of VARIABLES) scope.set(name, { si: memory[name] ?? new D(0), unit: null });
  scope.set("Ans", { si: ans, unit: null });
  return scope;
}

const POL_REC = /^\s*\\operatorname\{(Pol|Rec)\}\(([\s\S]*?)\)?\s*$/;

/** Evaluates the line; `random` gives the numbers for `Ran#` and `RanInt` (fixed so `=` and INSERT agree). */
export function evaluateLine(
  text: string,
  locale: CalcLocale,
  settings: Settings,
  memory: Memory,
  ans: Dec,
  options: { approx?: boolean; random?: () => number } = {},
): Evaluation {
  const scope = scopeOf(memory, ans);
  const opts = { angle: settings.angle, approx: options.approx };
  const random = options.random ?? Math.random;
  let resolved = text.replace(/\\operatorname\{Ran\\#\}/g, () =>
    formatNumber(new D(random()).toDecimalPlaces(3), { decimal: null, grouped: false }, locale),
  );
  // `RanInt(a, b)`: a whole number between a and b.
  for (let guard = 0; guard < 20; guard++) {
    const m = /\\operatorname\{RanInt\}\(([^()]*?),\\,([^()]*?)\)/.exec(resolved);
    if (!m) break;
    const a = evaluateLatex(m[1], locale, scope, opts);
    const b = evaluateLatex(m[2], locale, scope, opts);
    if (!a.ok || !b.ok)
      return { ok: false, reason: !a.ok ? a.reason : (b as { reason: CalcFailure }).reason };
    const lo = a.value.si.ceil();
    const hi = b.value.si.floor();
    if (hi.lt(lo)) return { ok: false, reason: "domain" };
    const n = lo.plus(Math.floor(random() * (hi.minus(lo).toNumber() + 1)));
    resolved = resolved.slice(0, m.index) + n.toFixed() + resolved.slice(m.index + m[0].length);
  }
  const polRec = POL_REC.exec(resolved);
  if (polRec) {
    const args = (polRec[2] ?? "").split(",\\,");
    if (args.length !== 2) return { ok: false, reason: "syntax" };
    const [a, b] = args.map((x) => evaluateLatex(x, locale, scope, opts));
    if (!a.ok) return a;
    if (!b.ok) return b;
    const perRad =
      settings.angle === "deg"
        ? new D(180).div(D.acos(-1))
        : settings.angle === "grad"
          ? new D(200).div(D.acos(-1))
          : new D(1);
    const [x, y] = [a.value.si, b.value.si];
    const pair: [Dec, Dec] =
      polRec[1] === "Pol"
        ? [x.pow(2).plus(y.pow(2)).sqrt(), D.atan2(y, x).times(perRad)]
        : [x.times(D.cos(y.div(perRad))), x.times(D.sin(y.div(perRad)))];
    const clean = pair.map((d) => (d.abs().lt(1e-30) ? new D(0) : d)) as [Dec, Dec];
    return { ok: true, value: clean[0], inexact: true, resolved, pair: clean };
  }
  const r = evaluateLatex(closeBrackets(resolved), locale, scope, opts);
  if (!r.ok) return r;
  return { ok: true, value: r.value.si, inexact: !!r.inexact, resolved };
}

/** `\sin(30` → `\sin(30)`: like a calculator, missing closing brackets are implied. */
export function closeBrackets(text: string): string {
  let depth = 0;
  for (let k = 0; k < text.length; k++) {
    if (text[k] === "\\") {
      const m = /^\\(?:left|right)?[()]?|^\\./.exec(text.slice(k));
      if (m && m[0].startsWith("\\left(")) depth++;
      else if (m && m[0].startsWith("\\right)")) depth--;
      k += (m?.[0].length ?? 1) - 1;
    } else if (text[k] === "(") depth++;
    else if (text[k] === ")") depth--;
  }
  return text + ")".repeat(Math.max(0, depth));
}

/* ---------- Showing a result ---------- */

const sepFor = (locale: CalcLocale) => (locale === "es" ? "{,}" : ".");

function decimalLatex(value: Dec, locale: CalcLocale, settings: Settings): string {
  if (settings.fix !== null && value.abs().lt(1e15)) {
    const s = value.toFixed(settings.fix);
    return s.replace(".", sepFor(locale));
  }
  return formatNumber(value, { decimal: null, grouped: false }, locale);
}

function fractionLatex(value: Dec, mixed: boolean): string | null {
  const r = rationalOf(value);
  if (!r || r[1].eq(1)) return null;
  const [n, d] = r;
  const sign = n.isNeg() ? "-" : "";
  if (mixed && n.abs().gt(d)) {
    const whole = n.abs().div(d).floor();
    return `${sign}${whole.toFixed()}\\tfrac{${n.abs().mod(d).toFixed()}}{${d.toFixed()}}`;
  }
  return `${sign}\\frac{${n.abs().toFixed()}}{${d.toFixed()}}`;
}

function dmsLatex(value: Dec, locale: CalcLocale): string {
  const sign = value.isNeg() ? "-" : "";
  let total = value.abs().times(3600).toDecimalPlaces(2);
  const deg = total.div(3600).floor();
  total = total.minus(deg.times(3600));
  const min = total.div(60).floor();
  const sec = total.minus(min.times(60));
  const secText = sec.toDecimalPlaces(2).toFixed().replace(".", sepFor(locale));
  return `${sign}${deg.toFixed()}^\\circ ${min.toFixed()}'\\,${secText}''`;
}

function factLatex(value: Dec): string | null {
  if (!value.isInteger() || value.lt(2) || value.gt(1e12)) return null;
  let n = value.toNumber();
  const parts: string[] = [];
  for (let p = 2; p * p <= n; p++) {
    let e = 0;
    while (n % p === 0) {
      n /= p;
      e++;
    }
    if (e) parts.push(e > 1 ? `${p}^{${e}}` : `${p}`);
  }
  if (n > 1) parts.push(String(n));
  return parts.join("\\times ");
}

function engLatex(value: Dec, step: number, locale: CalcLocale): string {
  if (value.isZero()) return "0";
  const e = Math.floor(value.abs().log(10).toNumber() / 3) * 3 + step * 3;
  const mantissa = value.div(new D(10).pow(e)).toSignificantDigits(10);
  return `${mantissa.toFixed().replace(".", sepFor(locale))}\\times10^{${e}}`;
}

/** The result as LaTeX in the form asked for; `null` when that form doesn't apply (1/3 as FACT). */
export function showResult(
  value: Dec,
  inexact: boolean,
  form: ResultForm,
  locale: CalcLocale,
  settings: Settings,
): string | null {
  if (typeof form === "object") return engLatex(value, form.eng, locale);
  switch (form) {
    case "fraction":
      return fractionLatex(value, false);
    case "mixed":
      return fractionLatex(value, true);
    case "dms":
      return dmsLatex(value, locale);
    case "fact":
      return factLatex(value);
    case "decimal":
      return decimalLatex(value, locale, settings);
    default: {
      const frac = !inexact && settings.fractions === "auto" ? fractionLatex(value, false) : null;
      return frac ?? decimalLatex(value, locale, settings);
    }
  }
}

/* ---------- Writing into the note ---------- */

/** Matching `)` for the `(` at `open`. */
function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    if (text[k] === "(") depth++;
    else if (text[k] === ")" && --depth === 0) return k;
  }
  return -1;
}

/**
 * Only the result, for SHIFT+INSERT: `12` rather than `3\cdot 4=12`.
 * An inverse trig result in degrees keeps its degree sign, as in `noteFormula`.
 */
export function noteResultOnly(resolved: string, result: string, settings: Settings): string {
  const angle =
    settings.angle === "deg" &&
    /\\arc(?:sin|cos|tan)/.test(resolved) &&
    !/\\(?:sin|cos|tan)\(/.test(resolved);
  return angle ? `${result}^\\circ` : result;
}

/**
 * The calculation as a note formula: `Ans` and the calculator's variables become numbers, and in
 * DEG/GRA mode trig arguments get `°` (notes work in radians), so the note computes the same.
 */
export function noteFormula(
  resolved: string,
  result: string,
  locale: CalcLocale,
  settings: Settings,
  memory: Memory,
  ans: Dec,
): string {
  const num = (d: Dec): string => {
    const s = formatNumber(d, { decimal: null, grouped: false }, locale);
    return d.isNeg() || s.includes("times") ? `\\left(${s}\\right)` : s;
  };
  let expr = closeBrackets(resolved).replace(/\\mathrm\{Ans\}/g, () => num(ans));
  // Variables (A–F, x, y, M) unless bound by a sum or integral.
  const bound = new Set<string>();
  for (const m of expr.matchAll(/\\(?:sum|prod)_\{([A-Za-z])=|d([A-Za-z])\s*$/g))
    bound.add(m[1] ?? m[2]);
  for (const m of expr.matchAll(/\\int[\s\S]*?\\,d([A-Za-z])/g)) bound.add(m[1]);
  expr = expr.replace(
    /(\\[A-Za-z]+|\\mathrm\{[^}]*\}|\\operatorname\{[^}]*\})|(?<![A-Za-z\\])([A-FMxy])(?![A-Za-z])/g,
    (all, cmd, name, at: number, whole: string) => {
      if (cmd || bound.has(name)) return all;
      // `2A` stays a product once A is a number: `2\cdot 15`.
      const times = /[\d)}]\s*$/.test(whole.slice(0, at)) ? "\\cdot " : "";
      return times + num(memory[name] ?? new D(0));
    },
  );
  if (settings.angle !== "rad") {
    const suffix =
      settings.angle === "deg" ? "^\\circ" : "\\cdot 0{,}9^\\circ".replace("{,}", sepFor(locale));
    let out = "";
    let k = 0;
    const trig = /\\(?:sin|cos|tan|sec|csc|cot)\(/g;
    for (let m: RegExpExecArray | null; (m = trig.exec(expr));) {
      const open = m.index + m[0].length - 1;
      const close = closingParen(expr, open);
      if (close < 0) continue;
      const inner = expr.slice(open + 1, close);
      const plainNumber = /^-?[\d{},.]+$/.test(inner) || /\^\\circ/.test(inner);
      const arg = /\^\\circ/.test(inner)
        ? inner
        : plainNumber
          ? inner + suffix
          : `\\left(${inner}\\right)${suffix}`;
      out += expr.slice(k, open + 1) + arg + ")";
      k = close + 1;
      trig.lastIndex = close;
    }
    expr = out + expr.slice(k);
    // An inverse trig result is an angle: written with its degree sign.
    if (
      /\\arc(?:sin|cos|tan)/.test(expr) &&
      !/\\(?:sin|cos|tan)\(/.test(expr) &&
      settings.angle === "deg"
    )
      return `${expr}=${result}^\\circ`;
  }
  return `${expr}=${result}`;
}
