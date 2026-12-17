// The scientific calculator's state: the line, Shift/Alpha, the last result, memory and settings.
// Settings, variables and Ans are kept per device, like a real calculator keeps them when off.
import Decimal from "decimal.js";
import type { EditorView } from "@codemirror/view";
import { calcLocale } from "./calcSetting";
import { formulaAt } from "./calcExtension";
import type { CalcFailure } from "./latexCalc";
import {
  DEFAULT_SETTINGS,
  EMPTY_LINE,
  backspace,
  continuesAns,
  deleteForward,
  evaluateLine,
  insert,
  moveLeft,
  moveRight,
  moveVertical,
  noteFormula,
  noteResultOnly,
  showResult,
  type Action,
  type CalcKey,
  type Command,
  type Line,
  type Memory,
  type ResultForm,
  type Settings,
} from "./sciCalc";

const D = Decimal.clone({ precision: 40, toExpNeg: -9e15, toExpPos: 9e15 });
const KEY = "notium-sci-calc";

export type Layer = "base" | "shift" | "alpha";
export type Panel = null | "optn" | "setup" | "recall";

interface Shown {
  value: Decimal;
  inexact: boolean;
  resolved: string;
  pair?: [Decimal, Decimal];
}

function load(): { settings: Settings; memory: Memory; ans: Decimal } {
  const out = { settings: { ...DEFAULT_SETTINGS }, memory: {} as Memory, ans: new D(0) };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (raw.settings) out.settings = { ...out.settings, ...raw.settings };
    for (const [k, v] of Object.entries(raw.memory ?? {})) out.memory[k] = new D(v as string);
    if (raw.ans) out.ans = new D(raw.ans);
  } catch {
    // Blocked or corrupt storage: a fresh calculator.
  }
  return out;
}

class SciCalcStore {
  open = $state(false);
  line = $state<Line>(EMPTY_LINE);
  layer = $state<Layer>("base");
  /** STO pressed: the next variable key stores the result. */
  storing = $state(false);
  panel = $state<Panel>(null);
  result = $state<Shown | null>(null);
  error = $state<CalcFailure | null>(null);
  form = $state<ResultForm>("auto");
  /** The result on screen still belongs to the line (nothing typed since `=`). */
  fresh = $state(false);
  settings = $state<Settings>(DEFAULT_SETTINGS);
  memory = $state<Memory>({});
  ans = $state(new D(0));
  /** A short note on the display (`A=12`, "Inserted"). */
  flash = $state<string | null>(null);

  private history: string[] = [];
  private historyAt = -1;
  private undoStack: Line[] = [];

  constructor() {
    if (typeof window === "undefined") return;
    const saved = load();
    this.settings = saved.settings;
    this.memory = saved.memory;
    this.ans = saved.ans;
  }

  private save(): void {
    try {
      const memory = Object.fromEntries(
        Object.entries(this.memory).map(([k, v]) => [k, v.toString()]),
      );
      localStorage.setItem(
        KEY,
        JSON.stringify({ settings: this.settings, memory, ans: this.ans.toString() }),
      );
    } catch {
      // Blocked storage: kept for this session only.
    }
  }

  /** The result as shown, honouring S⇔D / ENG / °′″ toggles. */
  get resultLatex(): string | null {
    const r = this.result;
    if (!r) return null;
    if (r.pair) {
      const [a, b] = r.pair.map((x) => showResult(x, true, "decimal", calcLocale(), this.settings));
      return /Pol/.test(r.resolved) ? `r=${a},\\ \\theta=${b}` : `x=${a},\\ y=${b}`;
    }
    return (
      showResult(r.value, r.inexact, this.form, calcLocale(), this.settings) ??
      showResult(r.value, r.inexact, "auto", calcLocale(), this.settings)
    );
  }

  setOpen(open: boolean): void {
    this.open = open;
    // A stale "inserted" would close the calculator again as soon as it opens on a phone.
    this.flash = null;
    this.layer = "base";
    this.panel = null;
    this.storing = false;
  }

  /** A key press on the current layer. */
  press(key: CalcKey, view: () => EditorView | undefined): void {
    const action =
      (this.layer === "shift" ? key.shift : this.layer === "alpha" ? key.alpha : null) ?? key.base;
    const wasLayer = this.layer;
    if (!("command" in action && (action.command === "shift" || action.command === "alpha")))
      this.layer = "base";
    // A key without a function on the active layer does nothing, like on the real thing.
    if (
      wasLayer !== "base" &&
      action === key.base &&
      !("command" in action && /shift|alpha/.test(action.command))
    ) {
      this.layer = "base";
      return;
    }
    this.run(action, view);
  }

  run(action: Action, view: () => EditorView | undefined): void {
    this.flash = null;
    // Any other key closes an open menu, so it never hides what's being typed.
    if (!("command" in action && /^(shift|alpha|exit|setup|optn|recall)$/.test(action.command)))
      this.panel = null;
    // Any key but ▲▼ (and the layer keys) ends browsing the history.
    if (!("command" in action && /^(up|down|shift|alpha)$/.test(action.command)))
      this.historyAt = -1;
    if ("command" in action) return this.command(action.command, view);
    if ("variable" in action) {
      if (this.storing) {
        this.storing = false;
        const value = this.computeForStore();
        if (value === null) return;
        this.memory = { ...this.memory, [action.variable]: value };
        this.flash = `${action.variable}=${showResult(value, true, "decimal", calcLocale(), this.settings)}`;
        this.save();
        return;
      }
      return this.write(action.variable, false);
    }
    this.write(action.latex, !!action.postfix);
  }

  /** Writes LaTeX at the caret; after `=`, an operator continues from Ans and anything else starts over. */
  write(latex: string, postfix: boolean): void {
    this.storing = false;
    let line = this.line;
    if (this.fresh) {
      line =
        postfix || continuesAns({ label: "", latex, postfix })
          ? { text: "\\mathrm{Ans}", caret: 12 }
          : EMPTY_LINE;
      this.clearResult();
    }
    this.remember();
    this.line = insert(line, latex);
  }

  private remember(): void {
    this.undoStack.push(this.line);
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  private clearResult(): void {
    this.fresh = false;
    this.result = null;
    this.error = null;
    this.form = "auto";
  }

  private edit(next: Line): void {
    if (this.fresh) this.clearResult();
    this.remember();
    this.line = next;
  }

  private computeForStore(): Decimal | null {
    if (this.fresh && this.result) return this.result.value;
    if (!this.line.text.trim()) return this.ans;
    if (!this.execute(false)) return null;
    return this.result?.value ?? null;
  }

  /** `=`: evaluates, stores Ans, adds to history. */
  execute(approx: boolean): boolean {
    const text = this.line.text;
    if (!text.trim()) return false;
    const r = evaluateLine(text, calcLocale(), this.settings, this.memory, this.ans, { approx });
    this.fresh = true;
    this.form = approx ? "decimal" : "auto";
    if (!r.ok) {
      this.result = null;
      this.error = r.reason;
      return false;
    }
    this.error = null;
    this.result = { value: r.value, inexact: r.inexact, resolved: r.resolved, pair: r.pair };
    this.ans = r.value;
    if (this.history[this.history.length - 1] !== text) this.history.push(text);
    this.historyAt = -1;
    this.save();
    return true;
  }

  private toggleForm(options: ResultForm[]): void {
    if (!this.fresh || !this.result) return;
    const current = options.findIndex((f) => JSON.stringify(f) === JSON.stringify(this.form));
    for (let step = 1; step <= options.length; step++) {
      const next = options[(current + step) % options.length];
      if (
        showResult(this.result.value, this.result.inexact, next, calcLocale(), this.settings) !==
        null
      ) {
        this.form = next;
        return;
      }
    }
  }

  private command(cmd: Command, view: () => EditorView | undefined): void {
    switch (cmd) {
      case "shift":
      case "alpha":
        this.layer = this.layer === cmd ? "base" : cmd;
        return;
      case "exit":
        if (this.panel) this.panel = null;
        else this.setOpen(false);
        return;
      case "setup":
        this.panel = this.panel === "setup" ? null : "setup";
        return;
      case "optn":
        this.panel = this.panel === "optn" ? null : "optn";
        return;
      case "recall":
        this.panel = this.panel === "recall" ? null : "recall";
        return;
      case "insertNote":
        this.insertIntoNote(view());
        return;
      case "insertResult":
        this.insertIntoNote(view(), true);
        return;
      case "left":
      case "right":
        if (this.fresh) {
          // After `=`, the arrows go back to editing the calculation.
          this.clearResult();
          this.line = { text: this.line.text, caret: cmd === "left" ? this.line.text.length : 0 };
          return;
        }
        this.line = cmd === "left" ? moveLeft(this.line) : moveRight(this.line);
        return;
      case "up":
      case "down": {
        // While editing, ▲▼ move within a fraction and never throw the line away for history.
        if (!this.fresh && this.historyAt < 0 && this.line.text) {
          const moved = moveVertical(this.line, cmd === "up");
          if (moved) this.line = moved;
          return;
        }
        if (!this.history.length) return;
        const last = this.history.length - 1;
        let at =
          this.historyAt < 0
            ? cmd === "up"
              ? last
              : -1
            : this.historyAt + (cmd === "up" ? -1 : 1);
        if (at < 0 || at > last) at = cmd === "up" ? 0 : -1;
        this.historyAt = at;
        this.clearResult();
        const text = at < 0 ? "" : this.history[at];
        this.line = { text, caret: text.length };
        return;
      }
      case "del":
        this.edit(backspace(this.line));
        return;
      case "delForward":
        this.edit(deleteForward(this.line));
        return;
      case "undo": {
        const prev = this.undoStack.pop();
        if (prev) {
          this.clearResult();
          this.line = prev;
        }
        return;
      }
      case "ac":
        this.remember();
        this.line = EMPTY_LINE;
        this.clearResult();
        this.storing = false;
        return;
      case "exe":
        // `=` again repeats with the new Ans, like `Ans+1 = = =`.
        this.execute(false);
        return;
      case "approx":
        this.execute(true);
        return;
      case "sd": {
        if (!this.fresh || !this.result) return;
        const next: ResultForm = /\\frac/.test(this.resultLatex ?? "") ? "decimal" : "fraction";
        if (
          showResult(this.result.value, this.result.inexact, next, calcLocale(), this.settings) !==
          null
        )
          this.form = next;
        return;
      }
      case "mixed":
        this.toggleForm(["mixed", "fraction"]);
        return;
      case "eng":
      case "engBack": {
        if (!this.fresh || !this.result) return;
        const step = typeof this.form === "object" ? this.form.eng + (cmd === "eng" ? -1 : 1) : 0;
        this.form = { eng: step };
        return;
      }
      case "fact":
        this.toggleForm(["fact", "auto"]);
        return;
      case "dms": {
        if (this.fresh && this.result) {
          this.toggleForm(["dms", "auto"]);
          return;
        }
        // 2°30′15″: the first press marks degrees, then minutes, then seconds.
        const before = this.line.text.slice(0, this.line.caret);
        if (/\^\\circ ?\d+(?:\{,\}\d+|\.\d+)?$/.test(before)) this.write("'", true);
        else if (/'\d+(?:\{,\}\d+|\.\d+)?$/.test(before)) this.write("''", true);
        else this.write("^\\circ ", true);
        return;
      }
      case "sto":
        this.storing = !this.storing;
        return;
      case "mPlus":
      case "mMinus": {
        const value = this.computeForStore();
        if (value === null) return;
        const m = this.memory.M ?? new D(0);
        this.memory = { ...this.memory, M: cmd === "mPlus" ? m.plus(value) : m.minus(value) };
        this.flash = `M=${showResult(this.memory.M, true, "decimal", calcLocale(), this.settings)}`;
        this.save();
        return;
      }
      case "ran":
        this.write("\\operatorname{Ran\\#}", false);
        return;
      case "ranInt":
        this.write("\\operatorname{RanInt}(@,\\,)", false);
        return;
      case "pol":
        this.write("\\operatorname{Pol}(@,\\,)", false);
        return;
      case "rec":
        this.write("\\operatorname{Rec}(@,\\,)", false);
        return;
      case "rnd":
        if (this.fresh && this.result) {
          const digits = this.settings.fix ?? 9;
          const rounded =
            this.settings.fix !== null
              ? this.result.value.toDecimalPlaces(digits)
              : this.result.value.toSignificantDigits(10);
          this.result = { ...this.result, value: rounded };
          this.ans = rounded;
          this.save();
        }
        return;
      case "reset":
        this.memory = {};
        this.ans = new D(0);
        this.settings = { ...DEFAULT_SETTINGS };
        this.history = [];
        this.line = EMPTY_LINE;
        this.clearResult();
        this.save();
        this.flash = "RESET";
        return;
    }
  }

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings = { ...this.settings, [key]: value };
    this.save();
    if (this.fresh && this.line.text) this.execute(this.form === "decimal");
  }

  /**
   * Writes `$calculation=result$` at the note's caret (after the formula the caret is in).
   * With `onlyResult` (SHIFT+INSERT) it writes just `$result$`.
   */
  insertIntoNote(view: EditorView | undefined, onlyResult = false): boolean {
    if (!view || view.state.readOnly) return false;
    if (!this.fresh || !this.result) {
      if (!this.execute(false)) return false;
    }
    const r = this.result;
    const shown = this.resultLatex;
    if (!r || !shown) return false;
    let formula: string;
    if (r.pair) {
      const [a, b] = r.pair.map((x) => showResult(x, true, "decimal", calcLocale(), this.settings));
      const deg = this.settings.angle === "deg" ? "^\\circ" : "";
      const lead = onlyResult ? "" : `$${r.resolved}$: `;
      formula = /Pol/.test(r.resolved)
        ? `${lead}$r=${a}$, $\\theta=${b}${deg}$`
        : `${lead}$x=${a}$, $y=${b}$`;
    } else {
      // ENG and °′″ are for reading here; the note gets the plain or fraction form.
      const noteResult =
        typeof this.form === "object" || this.form === "dms"
          ? (showResult(r.value, r.inexact, "auto", calcLocale(), this.settings) as string)
          : shown;
      formula = onlyResult
        ? `$${noteResultOnly(r.resolved, noteResult, this.settings)}$`
        : `$${noteFormula(r.resolved, noteResult, calcLocale(), this.settings, this.memory, this.ans)}$`;
    }
    const state = view.state;
    let at = state.selection.main.head;
    const inside = formulaAt(state, at);
    if (inside) at = inside.to;
    const before = state.sliceDoc(Math.max(0, at - 1), at);
    const after = state.sliceDoc(at, at + 1);
    const text =
      (before && !/\s/.test(before) ? " " : "") + formula + (after && !/\s/.test(after) ? " " : "");
    view.dispatch({
      changes: { from: at, insert: text },
      selection: { anchor: at + text.length },
      scrollIntoView: true,
      userEvent: "input.calc",
    });
    this.flash = "inserted";
    return true;
  }
}

export const sciCalc = new SciCalcStore();
