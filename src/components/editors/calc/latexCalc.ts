// Evaluates the arithmetic in a LaTeX formula, so `$2+3\cdot4=$` can be completed to `$2+3\cdot4=14$`.
// Pure module (no DOM, no CodeMirror): tested by `tools/latex-calc.test.mjs`.
import Decimal from "decimal.js";
import {
  isDimensionless,
  multiplyUnits,
  parseUnit,
  powUnit,
  sameDims,
  unitDims,
  unitFactor,
  unitLatex,
  type Unit,
} from "./units.ts";

// 40 significant digits inside, 10 shown: `0.1+0.2` is 0.3 and `\frac{2}{3}\cdot3` is 2.
// The huge exponent limits keep `toFixed()` / `toString()` in plain notation.
const D = Decimal.clone({ precision: 40, toExpNeg: -9e15, toExpPos: 9e15 });
type Dec = Decimal;

const SHOWN_DIGITS = 10;

export type CalcLocale = "es" | "en";

/**
 * Why a formula has no result:
 * - `unknown`: it has letters that aren't numbers (`x+1`), so it isn't a calculation.
 * - `unsupported`: LaTeX this evaluator doesn't read (`\sum`, `\int`, units…).
 * - `syntax`: unbalanced or incomplete (`2+`, `\frac{1}`).
 * - `divzero`, `domain`, `overflow`: a real calculation with no finite real result.
 */
export type CalcFailure =
  "syntax" | "unsupported" | "unknown" | "divzero" | "domain" | "overflow" | "units";

/** Math errors worth showing to the user; the rest just mean "not a calculation". */
export function isMathError(reason: CalcFailure): boolean {
  return reason === "divzero" || reason === "domain" || reason === "overflow" || reason === "units";
}

/** A value in SI base units (`si`) with the unit it is shown in; `unit: null` is a plain number. */
export interface Quantity {
  si: Dec;
  unit: Unit | null;
}

export type CalcResult =
  | {
      ok: true;
      value: Quantity;
      latex: string;
      /** π, e, roots, trig…: the value is rounded, so it isn't shown as a fraction. */
      inexact?: boolean;
    }
  | { ok: false; reason: CalcFailure };

/** How angles are read and given back: the note always uses radians; the calculator can switch. */
export type AngleUnit = "rad" | "deg" | "grad";

class CalcError extends Error {
  readonly reason: CalcFailure;
  constructor(reason: CalcFailure) {
    super(reason);
    this.reason = reason;
  }
}

const fail = (reason: CalcFailure): never => {
  throw new CalcError(reason);
};

/** How the user wrote numbers, so the result copies it. */
interface NumberStyle {
  decimal: "dot" | "comma" | "brace" | null;
  grouped: boolean;
}

const FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "cot",
  "sec",
  "csc",
  "arcsin",
  "arccos",
  "arctan",
  "sinh",
  "cosh",
  "tanh",
  "ln",
  "log",
  "lg",
  "exp",
]);

const FRACTIONS = new Set(["frac", "dfrac", "tfrac", "cfrac"]);
const SPACES = new Set([",", ";", ":", "!", " ", "quad", "qquad", "thinspace", "medspace"]);
const TIMES = new Set(["cdot", "times", "ast"]);
// Commands that can start a factor, so `2\pi` and `3\sqrt{2}` multiply.
const PRIMARY_COMMANDS = new Set([
  ...FUNCTIONS,
  ...FRACTIONS,
  "sqrt",
  "sum",
  "prod",
  "int",
  "pi",
  "left",
  "{",
  "lvert",
  "vert",
  "mathrm",
  "operatorname",
  "binom",
  "gcd",
  "max",
  "min",
  "lfloor",
  "lceil",
]);

// `\operatorname{…}` names that are functions of one argument besides the LaTeX ones.
const NAMED_FUNCTIONS = new Set(["arsinh", "arcosh", "artanh", "sgn"]);
// Functions of a list: `\gcd(12,\,18)`, `\operatorname{lcm}(4,\,6)`, `\max(1,\,5,\,3)`.
const LIST_FUNCTIONS = new Set(["gcd", "lcm", "max", "min"]);

const GREEK = new Set(
  "alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi rho varrho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Sigma Upsilon Phi Psi Omega".split(
    " ",
  ),
);
// `\text{precio}` and friends name a variable.
const TEXT_NAMES = new Set(["text", "textrm", "mathrm", "mathit", "operatorname"]);
for (const g of GREEK) PRIMARY_COMMANDS.add(g);
for (const n of TEXT_NAMES) PRIMARY_COMMANDS.add(n);

/** Values of the variables defined earlier in the note, by normalised name (`v_0`, `\alpha`, `precio`). */
export type CalcScope = ReadonlyMap<string, Quantity>;

/** The scope name of a table cell: `ventas!D5`, whatever the case or `$` it was written with. */
export function tableCellName(table: string, col: string, row: string): string {
  return `${table.toLowerCase()}!${col.toUpperCase()}${Number(row)}`;
}

/** A plain number for the scope, from its decimal text (`"1234.5"`). */
export function plainQuantity(decimal: string): Quantity {
  return { si: new D(decimal), unit: null };
}

const plain = (si: Dec): Quantity => ({ si, unit: null });
/** The number in a quantity that must have no unit (function arguments, exponents, factorials). */
function bare(q: Quantity): Dec {
  if (!isDimensionless(q.unit)) fail("units");
  return q.si;
}
function add(a: Quantity, b: Quantity, sign: 1 | -1): Quantity {
  if (!sameDims(unitDims(a.unit), unitDims(b.unit))) {
    // `0 + 3\,\mathrm{m}` is fine; `2 + 3\,\mathrm{m}` isn't.
    if (a.si.isZero()) return sign === 1 ? b : { si: b.si.neg(), unit: b.unit };
    if (!b.si.isZero()) fail("units");
    return a;
  }
  return { si: sign === 1 ? a.si.plus(b.si) : a.si.minus(b.si), unit: a.unit ?? b.unit };
}
const mul = (a: Quantity, b: Quantity): Quantity => ({
  si: a.si.times(b.si),
  unit: multiplyUnits(a.unit, b.unit),
});
function div(a: Quantity, b: Quantity): Quantity {
  if (b.si.isZero()) fail("divzero");
  return { si: a.si.div(b.si), unit: multiplyUnits(a.unit, b.unit, -1) };
}
const neg = (q: Quantity): Quantity => ({ si: q.si.neg(), unit: q.unit });
const abs = (q: Quantity): Quantity => ({ si: q.si.abs(), unit: q.unit });

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isLetter = (c: string | undefined): boolean => c !== undefined && /[a-zA-Z]/.test(c);

class Parser {
  private i = 0;
  /** Set when π, e or a transcendental function is involved: tiny leftovers then mean 0. */
  inexact = false;
  /** Set when the formula has a `\frac`: a periodic result is then shown as a fraction. */
  usedFraction = false;
  /** Significant digits worth showing (fewer when an integral's accuracy is lower). */
  maxDigits = SHOWN_DIGITS;
  readonly style: NumberStyle = { decimal: null, grouped: false };

  private readonly s: string;
  private readonly locale: CalcLocale;
  private readonly scope: CalcScope | undefined;
  /** Bound variables of a `\sum`, `\prod` or `\int` being evaluated (`i`, `x`). */
  private readonly locals = new Map<string, Quantity>();
  readonly angle: AngleUnit;

  constructor(s: string, locale: CalcLocale, scope?: CalcScope, angle: AngleUnit = "rad") {
    this.s = s;
    this.locale = locale;
    this.scope = scope;
    this.angle = angle;
  }

  /** At a variable name (`a`, `v_0`, `\alpha_{max}`, `\text{precio}`): reads it, else `null`. */
  identifier(): string | null {
    this.skip();
    const start = this.i;
    let name: string;
    const c = this.s[this.i];
    const cmd = this.peekCommand();
    if (isLetter(c)) {
      name = c;
      this.i++;
    } else if (cmd && GREEK.has(cmd)) {
      name = "\\" + cmd;
      this.i += cmd.length + 1;
    } else if (cmd && TEXT_NAMES.has(cmd)) {
      this.i += cmd.length + 1;
      // `\text{precio}`, or a cell of a named table of the note: `\text{ventas!D5}`.
      const m =
        /^\s*\{\s*([a-zA-Z\u00C0-\u024F][\w\u00C0-\u024F]*)(?:!\$?([a-zA-Z]{1,3})\$?([0-9]{1,6}))?\s*\}/.exec(
          this.s.slice(this.i),
        );
      if (!m) {
        this.i = start;
        return null;
      }
      this.i += m[0].length;
      name = m[2] ? tableCellName(m[1], m[2], m[3]) : m[1];
    } else {
      return null;
    }
    // Subscript: `v_0`, `v_{0}`, `v_{max}` all name `v_…` the same way.
    const sub = /^_(?:\{\s*([\w,]+)\s*\}|([a-zA-Z0-9]))/.exec(this.s.slice(this.i));
    if (sub) {
      this.i += sub[0].length;
      name += "_" + (sub[1] ?? sub[2]);
    }
    return name;
  }

  /** `name = …` or `name := …` at the start: the name and where the value starts. */
  definition(): { name: string; valueAt: number } | null {
    const name = this.identifier();
    if (!name || FUNCTIONS.has(name)) return null;
    if (!this.take(":=") && !this.take("=")) return null;
    return { name, valueAt: this.i };
  }

  get position(): number {
    return this.i;
  }

  parse(): Quantity {
    const v = this.expression();
    this.skip();
    if (this.i < this.s.length) fail(this.peekCommand() ? "unsupported" : "syntax");
    return v;
  }

  // ---------- Scanning ----------

  /** Skips whitespace and LaTeX spacing (`\,`, `\quad`, `~`…). */
  private skip(): void {
    for (;;) {
      const c = this.s[this.i];
      if (c === " " || c === "\t" || c === "\n" || c === "~") {
        this.i++;
        continue;
      }
      const cmd = this.peekCommand();
      if (cmd && SPACES.has(cmd)) {
        this.i += cmd.length + 1;
        continue;
      }
      return;
    }
  }

  /** Name of the command at the cursor (`frac` for `\frac`, `{` for `\{`), without consuming it. */
  private peekCommand(): string | null {
    if (this.s[this.i] !== "\\") return null;
    const m = /^\\([a-zA-Z]+|.)/.exec(this.s.slice(this.i));
    return m ? m[1] : null;
  }

  private takeCommand(name: string): boolean {
    this.skip();
    if (this.peekCommand() !== name) return false;
    this.i += name.length + 1;
    return true;
  }

  private take(ch: string): boolean {
    this.skip();
    if (!this.s.startsWith(ch, this.i)) return false;
    this.i += ch.length;
    return true;
  }

  private expect(ch: string): void {
    if (!this.take(ch)) fail("syntax");
  }

  // ---------- Grammar ----------

  private expression(): Quantity {
    let v = this.term();
    for (;;) {
      if (this.take("+")) v = add(v, this.term(), 1);
      else if (this.take("-") || this.take("−")) v = add(v, this.term(), -1);
      else return v;
    }
  }

  private term(): Quantity {
    let v = this.unary();
    for (;;) {
      this.skip();
      const cmd = this.peekCommand();
      if (
        this.take("*") ||
        this.take("·") ||
        this.take("×") ||
        (cmd && TIMES.has(cmd) && this.takeCommand(cmd))
      ) {
        v = mul(v, this.unary());
      } else if (this.take("/") || this.take("÷") || this.takeCommand("div")) {
        v = div(v, this.unary());
      } else if (this.takeCommand("bmod") || this.takeCommand("mod")) {
        const m = bare(this.unary());
        if (m.isZero()) fail("divzero");
        // The mathematical remainder: never negative for a positive modulus.
        const r = bare(v).mod(m);
        v = plain(r.isNeg() !== m.isNeg() && !r.isZero() ? r.plus(m) : r);
      } else if (this.startsFactor()) {
        // Implicit product: `2\pi`, `2(3+1)`, `(1+2)(3+4)`, `2\,\mathrm{km}`.
        v = mul(v, this.power());
      } else {
        return v;
      }
    }
  }

  private unary(): Quantity {
    if (this.take("-") || this.take("−")) return neg(this.unary());
    if (this.take("+")) return this.unary();
    return this.power();
  }

  /** `base^{exp}`, with TeX's rule that a bare superscript is one character: `2^10` is `2^1·0`. */
  private power(): Quantity {
    let v = this.postfix(this.primary());
    if (this.take("^")) {
      // `30^\circ` and `30^{\circ}` are degrees.
      if (
        this.takeCommand("circ") ||
        (this.s.startsWith("{", this.i) &&
          /^\{\s*\\circ\s*\}/.test(this.s.slice(this.i)) &&
          this.braced() !== null)
      ) {
        v = this.degrees(v);
      } else {
        v = raiseQ(v, bare(this.argument()), this);
      }
      v = this.postfix(v);
    }
    return v;
  }

  /** After `°`: minutes and seconds (`2^\circ30'15''`), then the angle in the working unit. */
  private degrees(v: Quantity): Quantity {
    let deg = bare(v);
    for (const [mark, part] of [
      ["'", 60],
      ["''", 3600],
    ] as const) {
      const m = new RegExp(String.raw`^\s*(\d+(?:(?:\.|\{,\}|,)\d+)?)\s*${mark}(?!')`).exec(
        this.s.slice(this.i),
      );
      if (!m) continue;
      this.i += m[0].length;
      const amount = new D(m[1].replace(/\{,\}|,/, "."));
      deg = deg.isNeg() ? deg.minus(amount.div(part)) : deg.plus(amount.div(part));
    }
    if (this.angle === "deg") return plain(deg);
    if (this.angle === "grad") return plain(deg.times(10).div(9));
    this.inexact = true;
    return plain(deg.times(D.acos(-1)).div(180));
  }

  private postfix(v: Quantity): Quantity {
    for (;;) {
      if (this.take("!")) v = plain(factorial(bare(v)));
      else if (this.takeCommand("%")) v = { si: v.si.div(100), unit: v.unit };
      else if (this.take("°")) v = this.degrees(v);
      else return v;
    }
  }

  /** A TeX argument: `{…}` or a single digit, letter or command (`\frac12`, `x^2`). */
  private argument(): Quantity {
    this.skip();
    if (this.take("{")) {
      const v = this.expression();
      this.expect("}");
      return v;
    }
    const c = this.s[this.i];
    if (isDigit(c)) {
      this.i++;
      return plain(new D(c));
    }
    if (isLetter(c) || c === "\\") return this.primary();
    return fail("syntax");
  }

  private startsFactor(): boolean {
    this.skip();
    const c = this.s[this.i];
    if (c === undefined) return false;
    if (isDigit(c) || c === "(" || c === "[" || c === "{" || isLetter(c)) return true;
    if (c === "." && isDigit(this.s[this.i + 1])) return true;
    const cmd = this.peekCommand();
    return cmd !== null && PRIMARY_COMMANDS.has(cmd);
  }

  private primary(): Quantity {
    this.skip();
    const c = this.s[this.i];
    if (c === undefined) return fail("syntax");
    if (isDigit(c) || (c === "." && isDigit(this.s[this.i + 1]))) return this.number();
    const perm = /^\{\s*\}\s*\^/.exec(this.s.slice(this.i));
    if (perm) {
      // `{}^{n}\mathrm{P}_{r}`: arrangements of r out of n.
      this.i += perm[0].length;
      const n = bare(this.argument());
      if (!this.takeCommand("mathrm") && !this.takeCommand("text")) {
        this.skip();
        if (this.s[this.i] !== "P") fail("syntax");
      }
      const name = this.s[this.i] === "P" ? (this.i++, "P") : this.braced();
      if (name !== "P" && name !== "C") fail("syntax");
      this.expect("_");
      const r = bare(this.argument());
      return plain(name === "P" ? permutations(n, r) : permutations(n, r).div(factorial(r)));
    }
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ]) {
      if (this.take(open)) {
        const v = this.expression();
        this.expect(close);
        return v;
      }
    }
    if (this.take("|")) {
      const v = this.expression();
      this.expect("|");
      return abs(v);
    }
    const cmd = this.peekCommand();
    if (
      isLetter(c) ||
      (cmd && (GREEK.has(cmd) || (TEXT_NAMES.has(cmd) && cmd !== "operatorname")))
    ) {
      const at = this.i;
      // `\mathrm{km/h}`, `\text{€}`: a unit, unless the note defines a variable with that name.
      const unit = cmd && TEXT_NAMES.has(cmd) ? this.unitAt() : null;
      if (unit) return unit;
      const name = this.identifier();
      if (name !== null) {
        const known = this.locals.get(name) ?? this.scope?.get(name);
        if (known) return known;
        // A lone `e` (or `\mathrm{e}`) is Euler's number unless the note defines `e`.
        if (name === "e") {
          this.inexact = true;
          return plain(D.exp(1));
        }
        return fail("unknown");
      }
      this.i = at;
    }
    if (cmd === null) return fail("syntax");
    this.i += cmd.length + 1;
    if (cmd === "{") {
      const v = this.expression();
      if (!this.takeCommand("}")) fail("syntax");
      return v;
    }
    if (cmd === "left") return this.leftRight();
    if (cmd === "lvert" || cmd === "vert") {
      const v = this.expression();
      if (!this.takeCommand("rvert") && !this.takeCommand("vert")) fail("syntax");
      return abs(v);
    }
    if (FRACTIONS.has(cmd)) {
      this.usedFraction = true;
      const num = this.argument();
      return div(num, this.argument());
    }
    if (cmd === "sqrt") return this.root();
    if (cmd === "pi") {
      this.inexact = true;
      return plain(D.acos(-1));
    }
    if (cmd === "binom") {
      const n = bare(this.argument());
      const r = bare(this.argument());
      return plain(permutations(n, r).div(factorial(r)));
    }
    if (cmd === "lfloor" || cmd === "lceil") {
      const v = bare(this.expression());
      if (!this.takeCommand(cmd === "lfloor" ? "rfloor" : "rceil")) fail("syntax");
      return plain(cmd === "lfloor" ? v.floor() : v.ceil());
    }
    if (LIST_FUNCTIONS.has(cmd)) return this.listFunction(cmd);
    if (cmd === "operatorname") {
      const name = this.braced();
      if (FUNCTIONS.has(name) || NAMED_FUNCTIONS.has(name)) return this.func(name);
      if (LIST_FUNCTIONS.has(name)) return this.listFunction(name);
      const known = this.scope?.get(name);
      return known ?? fail("unknown");
    }
    if (FUNCTIONS.has(cmd)) return this.func(cmd);
    if (cmd === "sum" || cmd === "prod") return this.series(cmd);
    if (cmd === "int") return this.integral();
    return fail(isLetter(cmd[0]) ? "unsupported" : "syntax");
  }

  /** At `\mathrm{…}` / `\text{…}` holding a unit (and no variable of that name): reads it. */
  private unitAt(): Quantity | null {
    const at = this.i;
    const cmd = this.peekCommand();
    if (!cmd) return null;
    this.i += cmd.length + 1;
    this.skip();
    const m = /^\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(this.s.slice(this.i));
    const raw = m?.[1].trim();
    if (!m || !raw || this.scope?.has(raw)) {
      this.i = at;
      return null;
    }
    const unit = parseUnit(raw);
    if (!unit) {
      this.i = at;
      return null;
    }
    this.i += m[0].length;
    return { si: unitFactor(unit), unit };
  }

  /** `_{i=1}^{n}` after `\sum` / `\prod` / `\int` (`\limits` allowed); `^` and `_` in any order. */
  private bounds(withVariable: boolean): { name: string | null; from: Dec; to: Dec } {
    this.takeCommand("limits");
    this.takeCommand("nolimits");
    let name: string | null = null;
    let from: Dec | null = null;
    let to: Dec | null = null;
    for (let k = 0; k < 2; k++) {
      if (this.take("_")) {
        if (withVariable) {
          this.expect("{");
          name = this.identifier();
          if (!name || !this.take("=")) fail("syntax");
          from = bare(this.expression());
          this.expect("}");
        } else {
          from = bare(this.argument());
        }
      } else if (this.take("^")) {
        to = bare(this.argument());
      }
    }
    if (from === null || to === null) return fail("syntax");
    return { name, from, to };
  }

  /** `\sum_{i=1}^{10} i^2`, `\prod_{k=1}^{5} k`: the terms are the product right after it. */
  private series(kind: "sum" | "prod"): Quantity {
    const { name, from, to } = this.bounds(true);
    if (!name || !from.isInteger() || !to.isInteger()) return fail("domain");
    if (to.minus(from).gt(100000)) return fail("overflow");
    const start = this.i;
    let end = start;
    let acc: Quantity = plain(new D(kind === "sum" ? 0 : 1));
    const outer = this.locals.get(name);
    // Empty range (`\sum_{i=5}^{1}`) is 0 (or 1): the body is still read once to find its end.
    const empty = to.lt(from);
    for (let k = from; empty ? k.eq(from) : k.lte(to); k = k.plus(1)) {
      this.locals.set(name, plain(k));
      this.i = start;
      const term = this.product();
      end = this.i;
      if (!empty) acc = kind === "sum" ? add(acc, term, 1) : mul(acc, term);
    }
    if (outer) this.locals.set(name, outer);
    else this.locals.delete(name);
    this.i = end;
    return acc;
  }

  /**
   * `\int_0^1 x^2\,dx`, `\int_{0}^{\pi}\sin(x)\,\mathrm{d}x`: a definite integral, by
   * Gauss–Legendre quadrature (10 points on 32 pieces), so it's exact for polynomials and
   * accurate to the 10 digits shown for smooth functions.
   */
  private integral(): Quantity {
    const { from, to } = this.bounds(false);
    this.skip();
    const rest = this.s.slice(this.i);
    // The body ends at the differential: `dx`, `\,dx`, `\mathrm{d}x`, `\, d t`.
    const dm = /(?:\\mathrm\{d\}|\\text\{d\}|(?<![a-zA-Z\\])d)\s*([a-zA-Z])(?![a-zA-Z])/.exec(rest);
    if (!dm) return fail("syntax");
    const body = rest.slice(0, dm.index);
    const name = dm[1];
    this.i += dm.index + dm[0].length;
    this.inexact = true;
    const sub = new Parser(body, this.locale, this.scope);
    for (const [k, v] of this.locals) sub.locals.set(k, v);
    const f = (x: Dec): Dec => {
      sub.locals.set(name, plain(x));
      sub.i = 0;
      return bare(sub.parse());
    };
    const quad = (pieces: number): Dec => {
      const h = to.minus(from).div(pieces);
      let total = new D(0);
      for (let k = 0; k < pieces; k++) {
        const mid = from.plus(h.times(k)).plus(h.div(2));
        for (const [node, weight] of GAUSS_10)
          total = total.plus(f(mid.plus(h.div(2).times(node))).times(weight));
      }
      return total.times(h.div(2));
    };
    // Two resolutions: where they disagree (`\sqrt{x}` near 0), only the digits they share are shown.
    const coarse = quad(16);
    const fine = quad(32);
    const err = fine.minus(coarse).abs();
    if (!err.isZero()) {
      const digits = fine.isZero() ? 0 : Math.floor(fine.abs().div(err).log(10).toNumber());
      this.maxDigits = Math.min(this.maxDigits, Math.max(3, digits));
    }
    return plain(fine);
  }

  /** Raw text of a `{…}` argument (`\mathrm{e}`, `\operatorname{sin}`). */
  private braced(): string {
    this.skip();
    const m = /^\{([^{}]*)\}/.exec(this.s.slice(this.i));
    if (!m) return fail("syntax");
    this.i += m[0].length;
    return m[1].trim();
  }

  /** `\left( … \right)`, `\left| … \right|` and friends; any closing delimiter is accepted. */
  private leftRight(): Quantity {
    this.skip();
    const isAbs = this.take("|") || this.takeCommand("lvert") || this.takeCommand("vert");
    if (!isAbs && !this.take("(") && !this.take("[") && !this.takeCommand("{") && !this.take("."))
      fail("syntax");
    const v = this.expression();
    if (!this.takeCommand("right")) fail("syntax");
    this.skip();
    const cmd = this.peekCommand();
    if (cmd === "}" || cmd === "rvert" || cmd === "vert") this.i += cmd.length + 1;
    else if (/^[)\]|.]/.test(this.s[this.i] ?? "")) this.i++;
    else fail("syntax");
    return isAbs ? abs(v) : v;
  }

  /** `\sqrt{x}` and `\sqrt[n]{x}`; odd roots of negatives stay real. */
  private root(): Quantity {
    let n = new D(2);
    if (this.take("[")) {
      n = bare(this.expression());
      this.expect("]");
    }
    const q = this.argument();
    const x = q.si;
    if (n.isZero()) fail("domain");
    // `\sqrt{16\,\mathrm{m}^2}` is 4 m; a root that leaves a fractional unit power isn't a result.
    let unit: Unit | null = null;
    if (q.unit) {
      if (!n.isInteger()) fail("units");
      unit = powUnit(q.unit, 1 / n.toNumber());
      if (!unit && !isDimensionless(q.unit)) fail("units");
    }
    if (x.isNeg()) {
      const odd = n.isInteger() && n.mod(2).abs().eq(1);
      if (!odd) fail("domain");
      return { si: rootOf(x.neg(), n, this).neg(), unit };
    }
    return { si: rootOf(x, n, this), unit };
  }

  /** `\sin x`, `\sin(x)`, `\sin^2 x`, `\log_2 8`, `\ln\left(e^2\right)`. */
  private func(name: string): Quantity {
    let base: Dec | null = null;
    if (name === "log" && this.take("_")) base = bare(this.argument());
    let exponent: Dec | null = null;
    if (this.take("^")) exponent = bare(this.argument());
    this.skip();
    // `\sin(x)` takes the bracket; `\sin 2\pi` takes the whole product after it.
    const arg =
      this.s[this.i] === "(" || this.peekCommand() === "left" ? this.power() : this.product();
    this.inexact = true;
    const x = plain(this.angled(name, bare(arg), base));
    return exponent ? raiseQ(x, exponent, this) : x;
  }

  /** Trig functions take and give angles in the working unit (the calculator's DEG/RAD/GRA). */
  private angled(name: string, x: Dec, base: Dec | null): Dec {
    if (this.angle === "rad") return applyFunction(name, x, base);
    const perRad = this.angle === "deg" ? new D(180).div(D.acos(-1)) : new D(200).div(D.acos(-1));
    if (TRIG.has(name)) {
      // Exact at the usual angles: sin 180° is 0, tan 45° is 1.
      const turn = this.angle === "deg" ? 360 : 400;
      const r = x.mod(turn);
      const q = r.div(turn / 4);
      if (q.isInteger()) {
        const k = q.toNumber() % 4;
        const sin = [0, 1, 0, -1][(k + 4) % 4];
        const cos = [1, 0, -1, 0][(k + 4) % 4];
        if (name === "sin") return new D(sin);
        if (name === "cos") return new D(cos);
        if (name === "tan") return cos === 0 ? fail("domain") : new D(sin / cos);
      }
      const eighth = r.div(turn / 8);
      if (name === "tan" && eighth.isInteger()) return new D(eighth.toNumber() % 4 === 1 ? 1 : -1);
      return applyFunction(name, x.div(perRad), base);
    }
    if (INVERSE_TRIG.has(name)) return applyFunction(name, x, base).times(perRad);
    return applyFunction(name, x, base);
  }

  /** `\gcd(12,\,18)`, `\max(1,\,5)`: a bracketed list, items split by a comma not followed by a digit. */
  private listFunction(name: string): Quantity {
    const left = this.takeCommand("left");
    this.expect("(");
    const items: Dec[] = [bare(this.expression())];
    while (this.take(";") || this.take(",")) items.push(bare(this.expression()));
    if (left && !this.takeCommand("right")) fail("syntax");
    this.expect(")");
    if (name === "max" || name === "min")
      return plain(items.reduce((a, b) => (name === "max" ? D.max(a, b) : D.min(a, b))));
    if (items.some((x) => !x.isInteger())) fail("domain");
    const gcd = (a: Dec, b: Dec): Dec => {
      let [x, y] = [a.abs(), b.abs()];
      while (!y.isZero()) [x, y] = [y, x.mod(y)];
      return x;
    };
    if (name === "gcd") return plain(items.reduce(gcd));
    return plain(
      items.reduce((a, b) =>
        a.isZero() || b.isZero() ? new D(0) : a.times(b).abs().div(gcd(a, b)),
      ),
    );
  }

  /** Factors multiplied side by side, for a function argument without brackets. */
  private product(): Quantity {
    let v = this.power();
    while (this.startsFactor() && !FUNCTIONS.has(this.peekCommand() ?? ""))
      v = mul(v, this.power());
    return v;
  }

  /** `12`, `3.5`, `3{,}5`, `3,5`, `1\,000`; the separators decide the result's style. */
  private number(): Quantity {
    let digits: string;
    const takeDigits = (): string => {
      const m = /^[0-9]+/.exec(this.s.slice(this.i));
      if (!m) return "";
      this.i += m[0].length;
      return m[0];
    };
    digits = takeDigits();
    // Thousands groups: `1\,000\,000`, and `1,000` in English.
    for (;;) {
      const rest = this.s.slice(this.i);
      const thin = /^\\,([0-9]{3})(?![0-9])/.exec(rest);
      const comma = this.locale === "en" ? /^,([0-9]{3})(?![0-9])/.exec(rest) : null;
      const g = thin ?? comma;
      if (!g || digits === "") break;
      this.i += g[0].length;
      digits += g[1];
      this.style.grouped = true;
    }
    const rest = this.s.slice(this.i);
    const sep = /^(\{,\}|,|\.)(?=[0-9])/.exec(rest);
    if (sep) {
      this.i += sep[1].length;
      this.style.decimal ??= sep[1] === "." ? "dot" : sep[1] === "," ? "comma" : "brace";
      digits += "." + takeDigits();
    }
    if (digits === "" || digits === ".") fail("syntax");
    return plain(new D(digits.startsWith(".") ? "0" + digits : digits));
  }
}

/** Gauss–Legendre nodes and weights for 10 points on [-1, 1]. */
const GAUSS_10: [Dec, Dec][] = [
  ["0.1488743389816312108848260", "0.2955242247147528701738930"],
  ["0.4333953941292471907992659", "0.2692667193099963550912269"],
  ["0.6794095682990244062343274", "0.2190863625159820439955349"],
  ["0.8650633666889845107320967", "0.1494513491505805931457763"],
  ["0.9739065285171717200779640", "0.0666713443086881375935688"],
].flatMap(([x, w]) => [
  [new D(x), new D(w)],
  [new D(x).neg(), new D(w)],
]) as [Dec, Dec][];

function raiseQ(base: Quantity, exp: Dec, p: Parser): Quantity {
  if (!base.unit) return plain(raise(base.si, exp, p));
  if (!exp.isInteger()) fail("units");
  return { si: raise(base.si, exp, p), unit: powUnit(base.unit, exp.toNumber()) };
}

function divide(a: Dec, b: Dec): Dec {
  if (b.isZero()) fail("divzero");
  return a.div(b);
}

function raise(base: Dec, exp: Dec, p: Parser): Dec {
  if (base.isZero() && exp.isNeg()) fail("divzero");
  if (base.isNeg() && !exp.isInteger()) fail("domain");
  // Keep huge powers from hanging the editor: more than ~100k digits is not a useful note result.
  if (!base.isZero() && base.abs().log(10).times(exp).abs().gt(1e5)) fail("overflow");
  if (!exp.isInteger()) p.inexact = true;
  return base.pow(exp);
}

function rootOf(x: Dec, n: Dec, p: Parser): Dec {
  p.inexact = true;
  if (n.eq(2)) return x.sqrt();
  if (n.eq(3)) return x.cbrt();
  return x.pow(new D(1).div(n));
}

const TRIG = new Set(["sin", "cos", "tan", "cot", "sec", "csc"]);
const INVERSE_TRIG = new Set(["arcsin", "arccos", "arctan"]);

/** n!/(n−r)!: arrangements of r out of n (whole numbers, r ≤ n). */
function permutations(n: Dec, r: Dec): Dec {
  if (!n.isInteger() || !r.isInteger() || n.isNeg() || r.isNeg() || r.gt(n)) fail("domain");
  if (r.gt(100000)) fail("overflow");
  let out = new D(1);
  for (let k = n.minus(r).plus(1); k.lte(n); k = k.plus(1)) out = out.times(k);
  return out;
}

function factorial(n: Dec): Dec {
  if (!n.isInteger() || n.isNeg()) fail("domain");
  if (n.gt(1000)) fail("overflow");
  let r = new D(1);
  for (let k = 2; k <= n.toNumber(); k++) r = r.times(k);
  return r;
}

function applyFunction(name: string, x: Dec, base: Dec | null): Dec {
  switch (name) {
    case "sin":
      return D.sin(x);
    case "cos":
      return D.cos(x);
    case "tan":
      return D.tan(x);
    case "cot":
      return divide(new D(1), D.tan(x));
    case "sec":
      return divide(new D(1), D.cos(x));
    case "csc":
      return divide(new D(1), D.sin(x));
    case "arcsin":
    case "arccos":
      if (x.abs().gt(1)) fail("domain");
      return name === "arcsin" ? D.asin(x) : D.acos(x);
    case "arctan":
      return D.atan(x);
    case "sinh":
      return D.sinh(x);
    case "cosh":
      return D.cosh(x);
    case "tanh":
      return D.tanh(x);
    case "exp":
      return D.exp(x);
    case "arsinh":
      return D.asinh(x);
    case "arcosh":
      if (x.lt(1)) fail("domain");
      return D.acosh(x);
    case "artanh":
      if (x.abs().gte(1)) fail("domain");
      return D.atanh(x);
    case "sgn":
      return new D(x.isZero() ? 0 : x.isNeg() ? -1 : 1);
    case "ln":
    case "log":
    case "lg": {
      if (x.lte(0)) fail("domain");
      if (name === "ln") return D.ln(x);
      const b = base ?? new D(10);
      if (b.lte(0) || b.eq(1)) fail("domain");
      return D.log(x, b);
    }
  }
  return fail("unsupported");
}

/** LaTeX for a number: 10 significant digits, the user's decimal separator, scientific when huge or tiny. */
export function formatNumber(
  value: Dec,
  style: NumberStyle,
  locale: CalcLocale,
  digits = SHOWN_DIGITS,
): string {
  const v = value.toSignificantDigits(digits);
  if (v.isZero()) return "0";
  const sep =
    style.decimal === "brace"
      ? "{,}"
      : style.decimal === "comma"
        ? ","
        : style.decimal === "dot"
          ? "."
          : locale === "es"
            ? "{,}"
            : ".";
  const plain = (d: Dec): string => {
    const [int, frac] = d.abs().toFixed().split(".");
    const grouped = style.grouped ? int.replace(/\B(?=(\d{3})+(?!\d))/g, "\\,") : int;
    return (d.isNeg() ? "-" : "") + grouped + (frac ? sep + frac : "");
  };
  const exp = v.e;
  if (exp >= 15 || exp < -6) {
    const mantissa = v.div(new D(10).pow(exp));
    return `${plain(mantissa)}\\times10^{${exp}}`;
  }
  return plain(v);
}

export interface EvaluateOptions {
  /** `\approx`: always a decimal, never a fraction. */
  approx?: boolean;
  /** The unit written after the `=` (`\mathrm{m/s}`): the result is converted to it and shown bare. */
  target?: string;
  /** That unit as written, degree sign included (`^\circ\mathrm{F}`), to spot temperatures. */
  targetLatex?: string;
  /** The calculator's angle unit; formulas in notes always use radians. */
  angle?: AngleUnit;
}

// Temperatures aren't a factor of kelvin (0 °C is 273,15 K), so they only convert:
// `25\,^\circ\mathrm{C}=^\circ\mathrm{F}` → 77. Written `^\circ\mathrm{C}`, `°\mathrm{C}`, `\mathrm{°C}`.
const TEMP_SRC = String.raw`(?:(?:\^\s*\{?\s*\\circ\s*\}?|°|\\degree)\s*\\(?:mathrm|text|textrm)\s*\{\s*([CF])\s*\}|\\(?:mathrm|text|textrm)\s*\{\s*(?:°|\^\s*\{?\\circ\}?)\s*([CF])\s*\}|\\(?:mathrm|text|textrm)\s*\{\s*(K)\s*\})`;
const TEMP_ONLY = new RegExp(String.raw`^\s*${TEMP_SRC}\s*$`);
const TEMP_VALUE = new RegExp(String.raw`^([\s\S]*?)(?:\\[,;: ]|~|\s)*${TEMP_SRC}\s*$`);
const TEMP_ANYWHERE = new RegExp(
  TEMP_SRC.replace(String.raw`|\\(?:mathrm|text|textrm)\s*\{\s*(K)\s*\}`, ""),
);

function tempScale(m: RegExpExecArray, at: number): "C" | "F" | "K" {
  return (m[at] ?? m[at + 1] ?? m[at + 2]) as "C" | "F" | "K";
}
const toKelvin = (v: Dec, u: "C" | "F" | "K"): Dec =>
  u === "K" ? v : u === "C" ? v.plus("273.15") : v.minus(32).times(5).div(9).plus("273.15");
const fromKelvin = (k: Dec, u: "C" | "F" | "K"): Dec =>
  u === "K" ? k : u === "C" ? k.minus("273.15") : k.minus("273.15").times(9).div(5).plus(32);

function convertTemperature(expr: string, target: string, locale: CalcLocale): CalcResult | null {
  const t = TEMP_ONLY.exec(target);
  if (!t) return null;
  const m = TEMP_VALUE.exec(expr);
  if (!m) return { ok: false, reason: "units" };
  const p = new Parser(m[1], locale);
  try {
    const v = bare(p.parse());
    const out = fromKelvin(toKelvin(v, tempScale(m, 2)), tempScale(t, 1));
    return { ok: true, value: plain(out), latex: formatNumber(out, p.style, locale) };
  } catch (e) {
    if (e instanceof CalcError) return { ok: false, reason: e.reason };
    return { ok: false, reason: "overflow" };
  }
}

/** `[p, q]` when `v` is exactly a fraction with denominator up to 10⁴ (`0,75` → 3/4), else `null`. */
export function rationalOf(v: Dec): [Dec, Dec] | null {
  // Continued fraction with denominators up to 10⁴; 40 digits make the match exact.
  let [h0, h1, k0, k1] = [new D(0), new D(1), new D(1), new D(0)];
  let x = v.abs();
  for (let step = 0; step < 40; step++) {
    const a = x.floor();
    [h0, h1] = [h1, a.times(h1).plus(h0)];
    [k0, k1] = [k1, a.times(k1).plus(k0)];
    if (k1.gt(10000)) return null;
    if (h1.div(k1).minus(v.abs()).abs().lt(new D(10).pow(-30))) break;
    const frac = x.minus(a);
    if (frac.isZero()) break;
    x = new D(1).div(frac);
  }
  if (!h1.div(k1).minus(v.abs()).abs().lt(new D(10).pow(-30))) return null;
  return [v.isNeg() ? h1.neg() : h1, k1];
}

/** `p/q` when `v` is a fraction with a small denominator that never ends as a decimal (`1/3`, `7/12`). */
function periodicFraction(v: Dec): [Dec, Dec] | null {
  const r = rationalOf(v);
  if (!r) return null;
  const [h1, k1] = r;
  // Denominators made of 2s and 5s end as decimals (1/4 = 0,25): those stay decimal.
  let q = k1;
  for (const p of [2, 5]) while (q.mod(p).isZero()) q = q.div(p);
  if (q.eq(1)) return null;
  return [h1, k1];
}

/** Evaluates a LaTeX expression (no `=`), with the note's variables in `scope`. */
export function evaluateLatex(
  expr: string,
  locale: CalcLocale = "es",
  scope?: CalcScope,
  options: EvaluateOptions = {},
): CalcResult {
  const temp = options.targetLatex ? convertTemperature(expr, options.targetLatex, locale) : null;
  if (temp) return temp;
  // `25\,^\circ\mathrm{C}` alone isn't something to add or multiply.
  if (TEMP_ANYWHERE.test(expr)) return { ok: false, reason: "units" };
  const p = new Parser(expr, locale, scope, options.angle);
  try {
    const value = p.parse();
    let si = value.si;
    if (!si.isFinite()) return { ok: false, reason: si.isNaN() ? "domain" : "overflow" };
    // `\sin(\pi)` lands on ~1e-40 rather than 0.
    if (p.inexact && si.abs().lt(1e-30)) si = new D(0);
    let unit = isDimensionless(value.unit) ? null : value.unit;
    let shown = si.div(unitFactor(unit));
    let suffix = unit ? unitLatex(unit) : "";
    if (options.target !== undefined) {
      const target = parseUnit(options.target);
      if (!target || !sameDims(unitDims(target), unitDims(unit)))
        return { ok: false, reason: "units" };
      unit = target;
      shown = si.div(unitFactor(target));
      suffix = "";
    }
    const quantity = { si, unit: value.unit };
    const fraction = !options.approx && !p.inexact && p.usedFraction && periodicFraction(shown);
    if (fraction) {
      const [n, d] = fraction;
      const latex = `${n.isNeg() ? "-" : ""}\\frac{${n.abs().toFixed()}}{${d.toFixed()}}${suffix}`;
      return { ok: true, value: quantity, latex };
    }
    return {
      ok: true,
      value: quantity,
      inexact: p.inexact,
      latex: formatNumber(shown, p.style, locale, p.maxDigits) + suffix,
    };
  } catch (e) {
    if (e instanceof CalcError) return { ok: false, reason: e.reason };
    // decimal.js throws on its own limits; treat it as "no result" rather than breaking the editor.
    return { ok: false, reason: "overflow" };
  }
}

/** A formula body that asks for a result: `2+3=`, `a=2+3=`, `2+3 = ?`, `\pi\approx`, `5\,\mathrm{km}=\mathrm{m}`. */
export interface PendingFormula {
  /** The expression to evaluate: the last non-empty step before the final `=`. */
  expr: string;
  /** Where the result goes, as offsets in the body; equal when inserting, a range when replacing `?`. */
  insertFrom: number;
  insertTo: number;
  approx: boolean;
  /** Unit written after the `=`, to convert to. */
  target?: string;
  /** Text to add after the number so it doesn't touch the target unit (`\,`). */
  gap: string;
  targetLatex?: string;
}

// Steps of a chain: `a = 2+3 =` evaluates only `2+3`; `&`, `\\` and environments split aligned blocks.
const RELATION =
  /=|<|>|&|\\\\|\\(?:begin|end)\{[a-zA-Z*]+\}|\\(?:approx|neq?|leq?|geq?|leqslant|geqslant|equiv|sim|simeq|to)(?![a-zA-Z])/g;
// What may follow the ask in a block: a line break `\\` and closing environments.
const BLOCK_TAIL = /(?:\s*(?:\\\\|\\end\{[a-zA-Z*]+\}))*\s*$/;
// A unit after the `=`: `\mathrm{m/s}`, `\,\text{€}`, `\mathrm{m}^2`.
const UNIT_TAIL = String.raw`((?:\\[,;: ]|~|\s)*)((?:\^\s*\{?\s*\\circ\s*\}?\s*|°\s*)?\\(?:mathrm|text|textrm)\s*\{((?:[^{}]|\{[^{}]*\})*)\}(?:\^\s*(?:\{\s*(-?\d+)\s*\}|(\d)))?)`;
const TRAILING_ASK = new RegExp(
  String.raw`(=|\\approx(?![a-zA-Z]))(\s*)(\?)?(?:${UNIT_TAIL})?\s*$`,
);

/** Relations outside braces: the `=` in `\sum_{i=1}` is part of the sum, not a step. */
function topRelations(text: string): RegExpExecArray[] {
  const found: RegExpExecArray[] = [];
  const depthAt: number[] = [];
  let depth = 0;
  for (let k = 0; k < text.length; k++) {
    depthAt.push(depth);
    if (text[k] === "\\") {
      depthAt.push(depth);
      k++;
    } else if (text[k] === "{") depth++;
    else if (text[k] === "}") depth = Math.max(0, depth - 1);
  }
  RELATION.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = RELATION.exec(text));)
    if (!depthAt[m.index]) found.push(m);
  return found;
}

/** The step before the relation that ends at `before`'s end. */
function lastStep(before: string): string | null {
  const cuts = [0];
  for (const m of topRelations(before)) cuts.push(m.index, m.index + m[0].length);
  cuts.push(before.length);
  // Pairs [start, end) between relations, last first; `&=` on a new line reuses the previous step.
  for (let k = cuts.length - 2; k >= 0; k -= 2) {
    const step = before.slice(cuts[k], cuts[k + 1]);
    if (step.trim()) return step;
  }
  return null;
}

/** `\mathrm{m}^2` as the unit text `m^{2}`. */
const targetUnit = (inner: string, exp?: string): string =>
  exp ? `(${inner})^{${exp}}`.replace(/^\((\w+)\)/, "$1") : inner;

export function findPendingFormula(body: string): PendingFormula | null {
  const core = body.slice(0, body.length - (BLOCK_TAIL.exec(body)?.[0].length ?? 0));
  const ask = TRAILING_ASK.exec(core);
  if (!ask) return null;
  const relationAt = ask.index;
  // `:=` is a definition and `==` / `!=` aren't LaTeX relations: none of them asks for a result.
  const before = core.slice(0, relationAt);
  if (ask[1] === "=" && /[:=<>]$/.test(before)) return null;
  const expr = lastStep(before);
  if (expr === null) return null;
  const approx = ask[1] !== "=";
  const target = ask[6] !== undefined ? targetUnit(ask[6], ask[7] ?? ask[8]) : undefined;
  // `=\mathrm{m}` needs a thin space after the number; `=\,\mathrm{m}` already has one.
  const gap = target !== undefined && !/\\,|\;|\\ |~/.test(ask[4] ?? "") ? "\\," : "";
  const afterRelation = relationAt + ask[1].length;
  if (ask[3]) {
    const q = afterRelation + ask[2].length;
    return { expr, insertFrom: q, insertTo: q + 1, approx, target, gap, targetLatex: ask[5] };
  }
  return {
    expr,
    insertFrom: afterRelation,
    insertTo: afterRelation,
    approx,
    target,
    gap,
    targetLatex: ask[5],
  };
}

export type FormulaCompletion =
  | { ok: true; insertFrom: number; insertTo: number; text: string }
  | { ok: false; insertFrom: number; insertTo: number; reason: CalcFailure };

/** What to write into a formula body that asks for a result, or `null` when it doesn't ask. */
export function completeFormula(
  body: string,
  locale: CalcLocale = "es",
  scope?: CalcScope,
): FormulaCompletion | null {
  const pending = findPendingFormula(body);
  if (!pending) return null;
  const { insertFrom, insertTo } = pending;
  const r = evaluateLatex(pending.expr, locale, scope, pending);
  return r.ok
    ? { ok: true, insertFrom, insertTo, text: r.latex + pending.gap }
    : { ok: false, insertFrom, insertTo, reason: r.reason };
}

/**
 * A variable the formula defines: `a = 3`, `v_0 := 12`, `\text{precio} = 20\cdot1{,}21`,
 * `d = 5\,\mathrm{km}`, `t = 2+3 = 5` (the first step decides). `null` when it isn't a
 * definition or has no value yet.
 */
export function readDefinition(
  body: string,
  locale: CalcLocale = "es",
  scope?: CalcScope,
): { name: string; value: Quantity } | null {
  const p = new Parser(body, locale, scope);
  const def = p.definition();
  if (!def) return null;
  const rest = body.slice(def.valueAt);
  const end = topRelations(rest)[0];
  const expr = end ? rest.slice(0, end.index) : rest;
  if (!expr.trim()) return null;
  const r = evaluateLatex(expr, locale, scope);
  return r.ok ? { name: def.name, value: r.value } : null;
}

// A result already written after the last `=`: `14`, `-0{,}75`, `1\,234`, `1{,}2\times10^{20}`,
// `\frac{7}{12}`, optionally followed by its unit.
const WRITTEN_RESULT = new RegExp(
  String.raw`(=|\\approx(?![a-zA-Z]))(\s*)(-?(?:\d(?:\d|\.(?=\d)|\{,\}(?=\d)|,(?=\d)|\\,(?=\d))*(?:\\times\s*10\^\{-?\d+\})?|\\frac\{\d+\}\{\d+\}))(?:${UNIT_TAIL})?\s*$`,
);

/**
 * For "Recalcular fórmulas": the edit that fills a formula asking for a result or corrects one
 * whose written result no longer matches. `null` when nothing changes. Never touches a plain
 * definition (`a = 3`), so redefining a variable isn't "corrected" to its old value.
 */
export function recalcFormula(
  body: string,
  locale: CalcLocale = "es",
  scope?: CalcScope,
): { from: number; to: number; text: string } | null {
  const pending = completeFormula(body, locale, scope);
  if (pending)
    return pending.ok
      ? { from: pending.insertFrom, to: pending.insertTo, text: pending.text }
      : null;
  const core = body.slice(0, body.length - (BLOCK_TAIL.exec(body)?.[0].length ?? 0));
  const written = WRITTEN_RESULT.exec(core);
  if (!written) return null;
  const expr = lastStep(core.slice(0, written.index));
  if (expr === null || isBareName(expr, locale) || /^\s*-?[\d.,{}\\\s]+$/.test(expr)) return null;
  const target =
    written[6] !== undefined ? targetUnit(written[6], written[7] ?? written[8]) : undefined;
  const r = evaluateLatex(expr, locale, scope, { approx: written[1] !== "=", target });
  if (!r.ok) return null;
  const from = written.index + written[1].length + written[2].length;
  // Without a unit after it, the whole result (number and the unit it computed) is replaced.
  const to = target !== undefined ? from + written[3].length : core.trimEnd().length;
  const old = core.slice(from, to);
  if (sameNumber(old, r.latex, locale)) return null;
  return { from, to, text: keepSeparator(r.latex, old) };
}

function isBareName(expr: string, locale: CalcLocale): boolean {
  const p = new Parser(expr, locale);
  return p.identifier() !== null && !expr.slice(identifierEnd(expr, locale)).trim();
}

function identifierEnd(expr: string, locale: CalcLocale): number {
  const p = new Parser(expr, locale);
  p.identifier();
  return p.position;
}

/** A corrected result keeps the decimal separator of the one it replaces (`2.4` → `2.5`). */
function keepSeparator(latex: string, old: string): string {
  const sep = /\{,\}(?=\d)/.test(old)
    ? "{,}"
    : /\d,\d/.test(old)
      ? ","
      : /\d\.\d/.test(old)
        ? "."
        : null;
  return sep ? latex.replace(/\{,\}(?=\d)|(?<=\d)[.,](?=\d)/g, sep) : latex;
}

/** `0{,}5` and `0,5` are the same written result: only a different value counts as stale. */
function sameNumber(a: string, b: string, locale: CalcLocale): boolean {
  const norm = (s: string) => s.replace(/\{,\}|,/g, ".").replace(/\\,|\s/g, "");
  if (norm(a) === norm(b)) return true;
  // `\frac{1}{2}` and `0{,}5` are the same result too (the calculator may write either).
  const x = evaluateLatex(a, locale);
  const y = evaluateLatex(b, locale);
  return (
    x.ok &&
    y.ok &&
    x.value.si.toSignificantDigits(SHOWN_DIGITS).eq(y.value.si.toSignificantDigits(SHOWN_DIGITS))
  );
}
