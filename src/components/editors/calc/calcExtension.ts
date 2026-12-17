// Completes LaTeX formulas that end in `=`: `$2+3\cdot4=$` shows a grey `14` while the caret is in
// the formula, Tab writes it, and leaving a formula you edited writes it too (Ajustes: "auto").
import { Annotation, Prec, Transaction, type EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { t } from "../../../lib/i18n";
import { calcLocale, calcMode, onCalcModeChange, tableNumberOptions } from "./calcSetting";
import { forceDecorationsEffect } from "../widgets/caches";
import { collectNamedTables, columnName, evaluateTable } from "./tableCalc";
import { unitLatex } from "./units";
import {
  completeFormula,
  findPendingFormula,
  isMathError,
  plainQuantity,
  tableCellName,
  readDefinition,
  recalcFormula,
  type FormulaCompletion,
  type Quantity,
} from "./latexCalc";

/** Marks Notium's own insertion, so it never counts as the user editing the formula. */
const calcInsert = Annotation.define<boolean>();

/**
 * A formula in document positions (`from`/`to` include the delimiters): `$…$` or `$$…$$` on one
 * line, or a `$$` / ```` ```math ```` block over several lines.
 */
export interface Formula {
  from: number;
  to: number;
  bodyFrom: number;
  body: string;
}

const DISPLAY = /\$\$([^$\n]+?)\$\$/g;
const INLINE = /(?<!\$)\$([^$\n]+?)\$(?!\$)/g;

/** Same rules as the live preview's math scanner, plus `\$` (an escaped dollar) never opening a formula. */
function formulasOnLine(text: string, lineFrom: number): Formula[] {
  const found: Formula[] = [];
  let masked = text.replace(/\\\$/g, "  ");
  for (const re of [DISPLAY, INLINE]) {
    const delim = re === DISPLAY ? 2 : 1;
    re.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = re.exec(masked));) {
      found.push({
        from: lineFrom + m.index,
        to: lineFrom + m.index + m[0].length,
        bodyFrom: lineFrom + m.index + delim,
        body: text.slice(m.index + delim, m.index + delim + m[1].length),
      });
    }
    // Display formulas are taken first, so `$$a$$` is never read as two inline ones.
    if (re === DISPLAY) masked = masked.replace(DISPLAY, (s) => " ".repeat(s.length));
  }
  return found;
}

/** Inside inline code, a code block or an HTML comment, `$` is just text. */
function inCode(state: EditorState, pos: number): boolean {
  const node = syntaxTree(state).resolveInner(pos, 1);
  for (let n: typeof node | null = node; n; n = n.parent) {
    if (/Code|Comment/.test(n.name)) return true;
  }
  return false;
}

const MATH_LANGS = new Set(["math", "latex", "tex", "katex"]);
const DOLLAR_FENCE = /^\s*\$\$\s*$/;
const CODE_FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/;

/**
 * Every formula in the note, in document order: blocks (`$$` lines and math fences, as the live
 * preview reads them) and inline formulas outside code. `onlyBlocks` skips the inline scan.
 */
function scanFormulas(state: EditorState, onlyBlocks = false): Formula[] {
  const doc = state.doc;
  const out: Formula[] = [];
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const fence = CODE_FENCE.exec(line.text);
    if (fence || DOLLAR_FENCE.test(line.text)) {
      const closes = fence
        ? (t: string) => new RegExp(`^\\s*\\${fence[1][0]}{${fence[1].length},}\\s*$`).test(t)
        : (t: string) => DOLLAR_FENCE.test(t);
      let last = i + 1;
      while (last <= doc.lines && !closes(doc.line(last).text)) last++;
      if (last > doc.lines) break; // Unclosed: the rest of the note is code (or raw).
      const isMath = !fence || MATH_LANGS.has(fence[2].toLowerCase());
      if (isMath && last > i + 1) {
        const bodyFrom = doc.line(i + 1).from;
        out.push({
          from: line.from,
          to: doc.line(last).to,
          bodyFrom,
          body: doc.sliceString(bodyFrom, doc.line(last - 1).to),
        });
      }
      i = last;
      continue;
    }
    if (onlyBlocks || !line.text.includes("$")) continue;
    for (const f of formulasOnLine(line.text, line.from)) {
      if (!inCode(state, f.bodyFrom)) out.push(f);
    }
  }
  return out;
}

/** The formula the caret is in or touching (edges count, as in the live preview). */
export function formulaAt(state: EditorState, pos: number): Formula | null {
  const line = state.doc.lineAt(pos);
  for (const f of formulasOnLine(line.text, line.from)) {
    if (pos >= f.from && pos <= f.to) return inCode(state, f.bodyFrom) ? null : f;
  }
  return scanFormulas(state, true).find((f) => pos >= f.from && pos <= f.to) ?? null;
}

function formulaStartingAt(state: EditorState, from: number): Formula | null {
  if (from > state.doc.length) return null;
  const line = state.doc.lineAt(from);
  const inline = formulasOnLine(line.text, line.from).find((f) => f.from === from);
  if (inline) return inCode(state, inline.bodyFrom) ? null : inline;
  return scanFormulas(state, true).find((f) => f.from === from) ?? null;
}

/**
 * The numbers of the note's named tables (`^ventas` under a table), so a formula can use
 * `\text{ventas!D5}`. Cached by the tables' text: typing elsewhere doesn't re-evaluate them.
 */
function tableScope(state: EditorState): Map<string, Quantity> {
  const lines = state.doc.toString().split("\n");
  const tables = collectNamedTables(lines);
  const scope = new Map<string, Quantity>();
  if (!tables.size) return scope;
  const key = "t\u0000" + JSON.stringify([...tables]);
  const values = cached(key, () => {
    const out: [string, string][] = [];
    for (const [name, grid] of tables) {
      evaluateTable(grid, calcLocale(), { name, tables, ...tableNumberOptions() }).forEach(
        (row, r) =>
          row.forEach((cell, c) => {
            if (cell.value.kind === "number") {
              out.push([
                tableCellName(name, columnName(c), String(r + 1)),
                cell.value.value.toString(),
              ]);
            }
          }),
      );
    }
    return out;
  });
  for (const [k, v] of values) scope.set(k, plainQuantity(v));
  return scope;
}

/** Variables defined by the formulas before `pos` (`$a = 3$`, `$v_0 := 12$`), in note order. */
function scopeBefore(state: EditorState, pos: number): Map<string, Quantity> {
  const scope = tableScope(state);
  for (const f of scanFormulas(state)) {
    if (f.from >= pos) break;
    const def = readDefinition(f.body, calcLocale(), scope);
    if (def) scope.set(def.name, def.value);
  }
  return scope;
}

// Results by formula text (and the variables in scope), so moving the caret or typing elsewhere
// doesn't evaluate integrals and sums again.
const memo = new Map<string, unknown>();
function cached<T>(key: string, compute: () => T): T {
  if (memo.has(key)) return memo.get(key) as T;
  if (memo.size > 500) memo.clear();
  const v = compute();
  memo.set(key, v);
  return v;
}
const scopeKey = (scope: ReadonlyMap<string, Quantity>): string =>
  [...scope].map(([k, v]) => `${k}=${v.si.toString()}${v.unit ? unitLatex(v.unit) : ""}`).join(";");

function completionFor(state: EditorState, f: Formula): FormulaCompletion | null {
  const c = cached(`c\u0000${f.body}`, () => completeFormula(f.body, calcLocale()));
  // Letters it doesn't know may be variables from earlier in the note: only then scan the note.
  if (c && !c.ok && c.reason === "unknown") {
    const scope = scopeBefore(state, f.from);
    return cached(`c\u0000${f.body}\u0000${scopeKey(scope)}`, () =>
      completeFormula(f.body, calcLocale(), scope),
    );
  }
  return c;
}

/**
 * Inline formulas whose written result no longer matches (`$2+3=6$`, or after changing a number
 * or a variable) get a red "→ 5" after them; tapping it, or "Recalcular fórmulas", corrects them.
 */
class StaleWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly fix: () => void,
  ) {
    super();
  }
  eq(other: StaleWidget): boolean {
    return other.text === this.text;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-calc-stale";
    el.textContent = `→ ${this.text}`;
    el.title = t("calc.stale", { value: this.text });
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.fix();
    });
    return el;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

function staleMarks(state: EditorState, fixAt: (from: number) => void): DecorationSet {
  const marks = [];
  const scope = new Map<string, Quantity>();
  for (const f of scanFormulas(state)) {
    const key = `\u0000${f.body}\u0000${scopeKey(scope)}`;
    const inline = !f.body.includes("\n") && state.sliceDoc(f.from, f.from + 2) !== "$$";
    if (inline) {
      const fix = cached("s" + key, () =>
        findPendingFormula(f.body)
          ? null
          : (recalcFormula(f.body, calcLocale(), scope)?.text ?? null),
      );
      if (fix !== null) {
        // After the formula, so it shows whether the formula is rendered or raw; a tap corrects it.
        const widget = new StaleWidget(readableNumber(fix), () => fixAt(f.from));
        marks.push(Decoration.widget({ widget, side: 1 }).range(f.to));
      }
    }
    const def = cached("d" + key, () => readDefinition(f.body, calcLocale(), scope));
    if (def) scope.set(def.name, def.value);
  }
  return Decoration.set(marks);
}

const calcAnnotations = () => [
  calcInsert.of(true),
  Transaction.userEvent.of("input.calc"),
  isolateHistory.of("full"),
];

/**
 * Toolbar "Recalcular fórmulas": fills every formula that asks for a result and corrects written
 * results that no longer match (after changing a number or a variable), in one undo step.
 */
export const recalcFormulas = (view: EditorView): boolean => {
  const state = view.state;
  if (state.readOnly) return false;
  const scope = new Map<string, Quantity>();
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const f of scanFormulas(state)) {
    const edit = recalcFormula(f.body, calcLocale(), scope);
    let body = f.body;
    if (edit) {
      changes.push({ from: f.bodyFrom + edit.from, to: f.bodyFrom + edit.to, insert: edit.text });
      body = body.slice(0, edit.from) + edit.text + body.slice(edit.to);
    }
    const def = readDefinition(body, calcLocale(), scope);
    if (def) scope.set(def.name, def.value);
  }
  if (changes.length) view.dispatch({ changes, annotations: calcAnnotations() });
  return true;
};

/** The suggestion as people read it: `3{,}5` → 3,5, `1\,234` → 1 234, `\times10^{20}` → ×10²⁰. */
function readableNumber(latex: string): string {
  const sup = (s: string) =>
    s.replace(/[-0-9]/g, (c) => "⁻⁰¹²³⁴⁵⁶⁷⁸⁹"[c === "-" ? 0 : Number(c) + 1]);
  return latex
    .replace(/\\frac\{(\d+)\}\{(\d+)\}/, "$1/$2")
    .replace(/\\mathrm\{(.*)\}/, "$1")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mu\s*/g, "µ")
    .replace(/\\Omega/g, "Ω")
    .replace(/\\cdot\s*/g, "·")
    .replace(/\^\{(-?\d+)\}/g, (_m, e: string) => sup(e))
    .replace(/\{,\}/g, ",")
    .replace(/\\,/g, "\u202f")
    .replace(/\\times\s*10/, "×10")
    .trim();
}

const ERROR_KEYS = {
  divzero: "calc.error.divzero",
  domain: "calc.error.domain",
  overflow: "calc.error.overflow",
  units: "calc.error.units",
} as const;

class GhostWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly error: boolean,
    readonly accept: () => void,
  ) {
    super();
  }
  eq(other: GhostWidget): boolean {
    return other.text === this.text && other.error === this.error;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = this.error ? "cm-calc-error" : "cm-calc-ghost";
    el.textContent = this.error ? this.text : readableNumber(this.text);
    el.setAttribute("aria-hidden", "true");
    if (!this.error) {
      el.title = t("calc.accept");
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.accept();
      });
    }
    return el;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

class CalcPlugin {
  /** The grey result (or warning) at the formula under the caret. */
  ghost: DecorationSet = Decoration.none;
  stale: DecorationSet = Decoration.none;
  /** The formula the user edited and that still asks for a result, written when the caret leaves it. */
  private pending: { from: number; to: number } | null = null;
  private destroyed = false;
  private readonly unlisten: () => void;

  constructor(private readonly view: EditorView) {
    // A new mode in Settings redraws at once: the transaction re-runs update(), and the
    // forced rebuild redraws table widgets, whose formulas follow the same setting.
    this.unlisten = onCalcModeChange(() => {
      this.stale = Decoration.none;
      if (!this.destroyed) view.dispatch({ effects: forceDecorationsEffect.of(null) });
    });
    this.refresh(view.state);
    this.stale = calcMode() === "off" ? Decoration.none : staleMarks(view.state, this.fixAt);
  }

  update(u: ViewUpdate): void {
    if (this.pending && u.docChanged) {
      this.pending = {
        from: u.changes.mapPos(this.pending.from, 1),
        to: u.changes.mapPos(this.pending.to, -1),
      };
    }
    const mode = calcMode();
    // Stale results are flagged in every mode but "off", reading included.
    if (mode === "off") this.stale = Decoration.none;
    else if (u.docChanged || this.stale === Decoration.none)
      this.stale = staleMarks(u.state, this.fixAt);
    if (mode === "off" || !u.state.facet(EditorView.editable) || u.state.readOnly) {
      this.pending = null;
      this.ghost = Decoration.none;
      return;
    }
    const head = u.state.selection.main.head;
    // Leaving the edited formula writes its result (deferred: an update can't dispatch).
    const left = this.pending && (head < this.pending.from || head > this.pending.to);
    if (left && this.pending) {
      const at = this.pending.from;
      if (mode === "auto") queueMicrotask(() => this.insertAt(at, false));
      this.pending = null;
    }
    // Only the user's own typing marks a formula: never opening a note, sync, undo, paste or our insert.
    const typed = u.transactions.some(
      (tr) =>
        tr.docChanged &&
        !tr.annotation(calcInsert) &&
        (tr.isUserEvent("input.type") ||
          tr.isUserEvent("input.complete") ||
          tr.isUserEvent("delete")),
    );
    if (typed || u.selectionSet || u.docChanged) this.refresh(u.state, typed);
  }

  private refresh(state: EditorState, typed = false): void {
    const f = formulaAt(state, state.selection.main.head);
    const c = f && completionFor(state, f);
    if (f && c && typed) this.pending = { from: f.from, to: f.to };
    if (!f || !c || (!c.ok && !isMathError(c.reason))) {
      this.ghost = Decoration.none;
      return;
    }
    const text = c.ok ? c.text : t(ERROR_KEYS[c.reason as keyof typeof ERROR_KEYS]);
    const widget = new GhostWidget(text, !c.ok, () => this.accept());
    this.ghost = Decoration.set([
      Decoration.widget({ widget, side: 1 }).range(f.bodyFrom + c.insertTo),
    ]);
  }

  /** A tap on "→ 5": writes the right result over the stale one. */
  private readonly fixAt = (from: number): void => {
    const state = this.view.state;
    const f = formulaStartingAt(state, from);
    if (!f || state.readOnly) return;
    const edit = recalcFormula(f.body, calcLocale(), scopeBefore(state, f.from));
    if (!edit) return;
    this.view.dispatch({
      changes: { from: f.bodyFrom + edit.from, to: f.bodyFrom + edit.to, insert: edit.text },
      annotations: calcAnnotations(),
    });
  };

  /** Tab or a tap on the suggestion: writes the result and puts the caret after the formula. */
  accept(): boolean {
    const f = formulaAt(this.view.state, this.view.state.selection.main.head);
    if (!f) return false;
    this.pending = null;
    return this.insertAt(f.from, true);
  }

  private insertAt(from: number, moveCaret: boolean): boolean {
    if (this.destroyed) return false;
    const state = this.view.state;
    const f = formulaStartingAt(state, from);
    if (!f) return false;
    const c = completionFor(state, f);
    if (!c?.ok) return false;
    const change = { from: f.bodyFrom + c.insertFrom, to: f.bodyFrom + c.insertTo, insert: c.text };
    const grow = c.text.length - (c.insertTo - c.insertFrom);
    this.view.dispatch({
      changes: change,
      selection: moveCaret ? { anchor: f.to + grow } : undefined,
      // Its own undo step: Ctrl+Z takes the result back out and leaves the formula as typed.
      annotations: calcAnnotations(),
    });
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    this.unlisten();
  }
}

const calcPlugin: ViewPlugin<CalcPlugin> = ViewPlugin.fromClass(CalcPlugin, {
  provide: (plugin) => [
    EditorView.decorations.of((v) => v.plugin(plugin)?.ghost ?? Decoration.none),
    EditorView.decorations.of((v) => v.plugin(plugin)?.stale ?? Decoration.none),
  ],
});

export function latexCalc(): Extension {
  return [
    calcPlugin,
    // Before the editor's own Tab (links, indentation): only taken while a suggestion or warning shows.
    Prec.highest(
      keymap.of([
        {
          key: "Tab",
          run: (view) => {
            const p = view.plugin(calcPlugin);
            if (!p || p.ghost.size === 0) return false;
            const ghost = p.ghost.iter().value?.spec.widget as GhostWidget | undefined;
            if (!ghost) return false;
            // A warning has nothing to write: swallow Tab rather than indent the line under it.
            return ghost.error ? true : p.accept();
          },
        },
      ]),
    ),
  ];
}
