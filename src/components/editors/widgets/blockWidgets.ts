import { redo, undo } from "@codemirror/commands";
import { EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import "katex/dist/katex.min.css";
import { lang, t } from "../../../lib/i18n";
import type { Key } from "../../../lib/i18n/es";
import { tableCellRanges, wrapMarkdownSelection } from "../markdownFormatting";

export { tableCellRanges };
import {
  calcLocale,
  calcMode,
  currencyChoice,
  numberStyle,
  tableNumberOptions,
} from "../calc/calcSetting";
import {
  autoSumFormula,
  evaluateTable,
  parseCellNumber,
  tableGrid,
  type CellResult,
  type ErrorInfo,
} from "../calc/tableCalc";
import { formulaAssist } from "./tableFormulaAssist";
import { attachTableHandles } from "./tableHandles";
import { calloutCollapsedState } from "./caches";
import { codeLanguageLabel, renderHighlightedCode } from "./codeHighlight";
import { addEditButton, addViewerActions, openBlockSource } from "./blockViewer";
import { linkElement } from "./linkActions";
import { findLinks, type FoundLink } from "../../../lib/links/externalLinks";

/**
 * Vertical gap around a block widget, as padding on a wrapper: CodeMirror ignores
 * margins when measuring block heights, so clicks and arrow keys would land on the wrong line.
 */
export function blockGap(el: HTMLElement): HTMLElement {
  const gap = document.createElement("div");
  gap.className = "cm-block-gap";
  gap.appendChild(el);
  return gap;
}

// Same marks and classes as the live preview; built with DOM nodes so cell text is never parsed as HTML.
const INLINE_MD =
  /`([^`]+?)`|\[\[([^\[\]]+)\]\]|\*\*(.+?)\*\*|(?<!\*)\*([^*]+?)\*(?!\*)|~~(.+?)~~|==(.+?)==/g;

/** `text` with its links to the outside drawn; `labels` draws the text of `[label](url)`. */
function appendLinks(
  parent: HTMLElement,
  text: string,
  links: FoundLink[],
  labels: (parent: HTMLElement, text: string) => void,
): void {
  let last = 0;
  for (const link of links) {
    parent.append(text.slice(last, link.from));
    const a = linkElement(link.href);
    if (link.label !== undefined) labels(a, link.label);
    else a.textContent = text.slice(link.from, link.to);
    parent.append(a);
    last = link.to;
  }
  parent.append(text.slice(last));
}

/** `links: false` inside a link's own text, which can't hold another link. */
export function appendInlineMarkdown(parent: HTMLElement, text: string, links = true): void {
  const raw = [...text.matchAll(/`[^`]+?`|\[\[[^\[\]]+\]\]/g)].map((m): [number, number] => [
    m.index,
    m.index + m[0].length,
  ]);
  const found = links ? findLinks(text, raw) : [];
  // Links are hidden from the marks, so a `*` or `==` inside an address never starts one.
  let masked = text;
  for (const l of found)
    masked = masked.slice(0, l.from) + "\uFFFC".repeat(l.to - l.from) + masked.slice(l.to);
  const plain = (from: number, to: number) =>
    appendLinks(
      parent,
      text.slice(from, to),
      found
        .filter((l) => l.from >= from && l.to <= to)
        .map((l) => ({ ...l, from: l.from - from, to: l.to - from })),
      (el, label) => appendInlineMarkdown(el, label, false),
    );
  let last = 0;
  for (const m of masked.matchAll(INLINE_MD)) {
    plain(last, m.index);
    last = m.index + m[0].length;
    const [, code, wiki, bold, italic, strike] = m;
    if (code !== undefined) {
      const el = document.createElement("code");
      el.className = "cm-inline-code";
      el.textContent = code;
      parent.append(el);
    } else if (wiki !== undefined) {
      const el = document.createElement("span");
      el.className = "cm-wiki-link";
      el.textContent = wiki.split("|").pop()!.trim();
      parent.append(el);
    } else {
      const el = document.createElement("span");
      el.className =
        bold !== undefined
          ? "cm-bold"
          : italic !== undefined
            ? "cm-italic"
            : strike !== undefined
              ? "cm-strike"
              : "cm-highlight";
      const marker = italic !== undefined ? 1 : 2;
      appendInlineMarkdown(el, text.slice(m.index + marker, last - marker), links);
      parent.append(el);
    }
  }
  plain(last, text.length);
}

const cellText = (line: string, [a, b]: [number, number]) => line.slice(a, b).trim();

function renderCell(cell: HTMLElement, raw: string, result?: CellResult): void {
  cell.replaceChildren();
  cell.classList.remove("cm-cell-formula", "cm-cell-error");
  cell.removeAttribute("title");
  // Amounts never wrap mid-number (see `.cm-cell-number`); either decimal style counts.
  const numeric =
    (result?.formula && result.display !== null) ||
    (raw.length <= 24 && (parseCellNumber(raw, "es") ?? parseCellNumber(raw, "en")) !== null);
  cell.classList.toggle("cm-cell-number", numeric);
  // An empty cell still gets one line of height (see `.cm-cell-blank`).
  cell.classList.toggle("cm-cell-blank", raw.trim() === "");
  if (result?.formula && result.display !== null) {
    // The file keeps the formula; only the value is shown. Hover shows the formula.
    cell.classList.add("cm-cell-formula");
    const formula = raw.replace(/\\\|/g, "|");
    if (result.value.kind === "error") {
      cell.classList.add("cm-cell-error");
      // Hover says why (and from which cell), then the formula.
      cell.title = `${explainError(result.value.info)}\n${formula}`;
    } else cell.title = formula;
    cell.textContent = result.display;
    return;
  }
  // `=…` that isn't valid formula syntax stays as text; hover says what's wrong.
  if (result?.syntax) cell.title = explainError(result.syntax);
  appendInlineMarkdown(cell, raw.replace(/\\\|/g, "|"));
}

/** Why a formula failed, in the app language (`calc.why.*`). */
function explainError(info: ErrorInfo | undefined): string {
  const params = info?.params ?? {};
  const key = `calc.why.${info?.code ?? "error"}` as Key;
  const text = t(key, params);
  const why = text === key ? t("calc.why.error") : text;
  return info?.at ? t("calc.why.from", { cell: info.at, why }) : why;
}

const isDelimiterRow = (raw: string) => /^\s*\|?\s*:?-{3,}/.test(raw);

/** Column alignments from the `| :--- | :---: | ---: |` row. */
function columnAligns(rows: string[]): (string | null)[] {
  const delimiter = rows.find(isDelimiterRow);
  if (!delimiter) return [];
  return tableCellRanges(delimiter).map(([a, b]) => {
    const d = delimiter.slice(a, b).trim();
    const left = d.startsWith(":");
    const right = d.endsWith(":");
    return left && right ? "center" : right ? "right" : left ? "left" : null;
  });
}

/**
 * Spreadsheet values for a table, keyed by the row index in `rows` (delimiter row included).
 * The header is row 1 in A1 notation, the first body row is row 2, as the table is shown.
 */
/** What a table's formulas can see beyond its own cells. */
export interface TableWidgetContext {
  /** Its own name (`^ventas` under it). */
  name?: string;
  /** The note's named tables, when a formula refers to one (`ventas!B2`). */
  tables?: ReadonlyMap<string, string[][]>;
  /** Those tables as text, so the widget redraws when one of them changes. */
  deps: string;
}

// The latest context of each rendered table, for the cell editor (its handlers outlive widgets).
const wrapContext = new WeakMap<HTMLElement, TableWidgetContext>();

function tableResults(
  rows: string[],
  ctx: TableWidgetContext = { deps: "" },
): Map<number, CellResult[]> | null {
  if (calcMode() === "off") return null;
  const kept = rows.map((raw, i) => [raw, i] as const).filter(([raw]) => !isDelimiterRow(raw));
  const grid = kept.map(([raw]) => tableCellRanges(raw).map((r) => cellText(raw, r)));
  if (!grid.some((cells) => cells.some((c) => /^=(?!=)/.test(c)))) return null;
  const results = evaluateTable(grid, calcLocale(), {
    name: ctx.name,
    tables: ctx.tables,
    ...tableNumberOptions(),
  });
  return new Map(kept.map(([, i], k) => [i, results[k]]));
}

/**
 * Stays rendered while the cursor passes over it; cells are edited in place (raw markdown while
 * focused), and the edit button opens the whole table as markdown for structural changes.
 */
export class MarkdownTableWidget extends WidgetType {
  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly rows: string[],
    private readonly editable: boolean,
    private readonly ctx: TableWidgetContext = { deps: "" },
  ) {
    super();
  }
  private readonly calc = calcMode() !== "off";
  // A new number style or currency in Ajustes redraws the table.
  private readonly numbers = `${numberStyle()}:${currencyChoice()}`;
  eq(other: MarkdownTableWidget): boolean {
    return (
      other.editable === this.editable &&
      other.calc === this.calc &&
      other.numbers === this.numbers &&
      other.ctx.name === this.ctx.name &&
      other.ctx.deps === this.ctx.deps &&
      other.rows.join("\n") === this.rows.join("\n")
    );
  }
  private shape(): string {
    // Alignments too: they are set when the cells are built, not when they are refreshed.
    const counts = this.rows.map((r) => tableCellRanges(r).length).join(",");
    return `${this.editable}:${counts}:${columnAligns(this.rows).join(",")}`;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-table-wrap";
    wrap.dataset.shape = this.shape();
    const table = document.createElement("table");
    table.className = "cm-rendered-table";
    wrapContext.set(wrap, this.ctx);
    wrap.dataset.sep = String(this.rows.findIndex(isDelimiterRow));
    const results = tableResults(this.rows, this.ctx);
    const aligns = columnAligns(this.rows);
    this.rows.forEach((raw, rowIndex) => {
      if (isDelimiterRow(raw)) return;
      const tr = document.createElement("tr");
      tableCellRanges(raw).forEach((range, col) => {
        const cell = document.createElement(rowIndex === 0 ? "th" : "td");
        cell.dataset.row = String(rowIndex);
        cell.dataset.col = String(col);
        if (aligns[col]) cell.dataset.align = aligns[col]!;
        renderCell(cell, cellText(raw, range), results?.get(rowIndex)?.[col]);
        if (this.editable) makeCellEditable(view, wrap, cell);
        tr.appendChild(cell);
      });
      table.appendChild(tr);
    });
    wrap.appendChild(table);
    wrap.addEventListener("wheel", (e) => wheelScrollsTable(wrap, e), { passive: false });
    const block = blockGap(wrap);
    const nameBox = tableNameBox(view, wrap, this.ctx.name ?? "", this.editable);
    if (nameBox) block.insertBefore(nameBox, wrap);
    if (this.editable) {
      block.classList.add("cm-table-block");
      addEditButton(block, () => openBlockSource(view, wrap, this.to - this.from));
      attachTableHandles(view, block, wrap, {
        commitEdit: () => finishCellEdit?.(true),
        cellPos: (line, col) => tableCellPos(view, wrap, line, col),
        rows: () => currentTableRows(view, wrap),
        editOptions: () => ({
          locale: calcLocale(),
          ctx: { ...wrapContext.get(wrap), ...tableNumberOptions() },
        }),
      });
    }
    return block;
  }
  /** Same shape: refresh cells in place so the one being edited keeps its focus and caret. */
  updateDOM(dom: HTMLElement): boolean {
    const wrap = dom.querySelector<HTMLElement>(".cm-table-wrap");
    if (!wrap || wrap.dataset.shape !== this.shape()) return false;
    // Every non-focused cell is redrawn: a formula elsewhere may depend on the edited one.
    wrapContext.set(wrap, this.ctx);
    const nameInput = dom.querySelector<HTMLInputElement>(".cm-table-name-input");
    if (nameInput && document.activeElement !== nameInput) {
      setNameValue(nameInput, this.ctx.name ?? "");
    }
    const results = tableResults(this.rows, this.ctx);
    for (const cell of Array.from(wrap.querySelectorAll<HTMLElement>("th, td"))) {
      if (cell.contains(document.activeElement)) continue;
      const row = Number(cell.dataset.row);
      const col = Number(cell.dataset.col);
      const raw = this.rows[row];
      renderCell(cell, cellText(raw, tableCellRanges(raw)[col]), results?.get(row)?.[col]);
    }
    return true;
  }
  ignoreEvent(event: Event): boolean {
    // Typing and clicks inside a cell belong to the cell, not to CodeMirror.
    return (
      (event.target as Element | null)?.closest?.(
        "th, td, .cm-block-action, .cm-table-name-box, .cm-table-handle",
      ) != null
    );
  }
}

const NAME_LINE_RE = /^\s*\^[\p{L}_][\p{L}\p{N}_]*\s*$/u;

/** Letters, digits and `_`, not starting with a digit: what `name!B2` can refer to. */
function cleanTableName(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_]/gu, "")
    .replace(/^\p{N}+/u, "");
}

function setNameValue(input: HTMLInputElement, name: string): void {
  input.value = name;
  sizeNameInput(input);
}

/** Small and quiet while the table has no name; a little bigger once it has one. */
function sizeNameInput(input: HTMLInputElement): void {
  const empty = input.value === "";
  input.classList.toggle("is-empty", empty);
  input.size = Math.max(1, (empty ? input.placeholder : input.value).length);
}

/**
 * The box above the table where it gets its name. The name is stored, as Obsidian does, as a
 * block id (`^ventas`) on the line under the table; that line is hidden in the live preview.
 */
function tableNameBox(
  view: EditorView,
  wrap: HTMLElement,
  name: string,
  editable: boolean,
): HTMLElement | null {
  if (!editable && !name) return null;
  const box = document.createElement("div");
  box.className = "cm-table-name-box";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "cm-table-name-input";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = t("table.name-placeholder");
  input.title = t("table.name-title");
  input.setAttribute("aria-label", t("table.name-placeholder"));
  input.readOnly = !editable;
  setNameValue(input, name);
  let saved = name;
  input.addEventListener("focus", () => {
    saved = wrapContext.get(wrap)?.name ?? "";
  });
  input.addEventListener("input", () => {
    const clean =
      cleanTableName(input.value.replace(/^\s+/, "")) + (/\s$/.test(input.value) ? "_" : "");
    if (clean !== input.value) input.value = clean;
    sizeNameInput(input);
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      input.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setNameValue(input, saved);
      input.blur();
    }
  });
  input.addEventListener("blur", () => {
    // Leaving the window keeps the text as it is; it is saved when the box really loses focus.
    if (!document.hasFocus() && document.activeElement === input) return;
    const next = cleanTableName(input.value).toLowerCase();
    setNameValue(input, next);
    if (next !== saved) renameTable(view, wrap, saved, next);
  });
  box.appendChild(input);
  return box;
}

/** Writes, changes or removes the `^name` line under the table, and moves `old!B2` refs along. */
function renameTable(view: EditorView, wrap: HTMLElement, from: string, to: string): void {
  const doc = view.state.doc;
  let last = doc.lineAt(view.posAtDOM(wrap)).number;
  while (
    last < doc.lines &&
    doc
      .line(last + 1)
      .text.trimStart()
      .startsWith("|")
  )
    last++;
  const end = doc.line(last).to;
  let nameLine: { from: number; to: number } | null = null;
  for (const n of [last + 1, last + 2]) {
    if (n > doc.lines) break;
    const line = doc.line(n);
    if (NAME_LINE_RE.test(line.text)) {
      nameLine = line;
      break;
    }
    if (line.text.trim() !== "") break;
  }
  const changes: { from: number; to: number; insert: string }[] = [];
  if (nameLine) {
    changes.push(
      to
        ? { from: nameLine.from, to: nameLine.to, insert: `^${to}` }
        : { from: end, to: nameLine.to, insert: "" },
    );
  } else if (to) {
    changes.push({ from: end, to: end, insert: `\n^${to}` });
  }
  if (from && to) {
    // References in tables and in LaTeX (`\text{old!B2}`) follow the new name.
    const ref = new RegExp(`(^|[^\\p{L}\\p{N}_])${from}!`, "giu");
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      if (!line.text.includes("!")) continue;
      if (!line.text.trimStart().startsWith("|") && !line.text.includes("\\text{")) continue;
      const text = line.text.replace(ref, (_m, pre: string) => `${pre}${to}!`);
      if (text !== line.text) changes.push({ from: line.from, to: line.to, insert: text });
    }
  }
  if (changes.length) view.dispatch({ changes, userEvent: "input" });
}

/**
 * On PC the mouse wheel over a table wider than the note scrolls it sideways until its edge,
 * then the note scrolls on as usual, so a long note is never stuck on a table.
 */
function wheelScrollsTable(wrap: HTMLElement, e: WheelEvent): void {
  const max = wrap.scrollWidth - wrap.clientWidth;
  if (max <= 1 || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  const canMove = e.deltaY > 0 ? wrap.scrollLeft < max - 1 : wrap.scrollLeft > 0;
  if (!canMove) return;
  e.preventDefault();
  // Lines (Firefox) to pixels, like the browser does for vertical scrolling.
  wrap.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
}

/** Reads the cell's line from the current document, so the handlers survive widget updates. */
function locateCell(view: EditorView, wrap: HTMLElement, cell: HTMLElement) {
  const tableLine = view.state.doc.lineAt(view.posAtDOM(wrap)).number;
  const lineNo = tableLine + Number(cell.dataset.row);
  if (lineNo > view.state.doc.lines) return null;
  const line = view.state.doc.line(lineNo);
  const range = tableCellRanges(line.text)[Number(cell.dataset.col)];
  return range ? { line, range } : null;
}

/** A position inside cell (`line` of the table, `col`), for the row/column actions. */
function tableCellPos(
  view: EditorView,
  wrap: HTMLElement,
  line: number,
  col: number,
): number | null {
  const doc = view.state.doc;
  const n = doc.lineAt(view.posAtDOM(wrap)).number + line;
  if (n > doc.lines) return null;
  const at = doc.line(n);
  const ranges = tableCellRanges(at.text);
  const range = ranges[Math.min(col, ranges.length - 1)];
  return range ? Math.min(at.from + range[0] + 1, at.to) : null;
}

/** The table's lines as they are now in the document. */
function currentTableRows(view: EditorView, wrap: HTMLElement): string[] {
  const doc = view.state.doc;
  const first = doc.lineAt(view.posAtDOM(wrap)).number;
  const rows: string[] = [];
  for (let n = first; n <= doc.lines && doc.line(n).text.trimStart().startsWith("|"); n++) {
    rows.push(doc.line(n).text);
  }
  return rows;
}

/** The formula result of a cell from the current document, for a cell left unchanged. */
function currentCellResult(view: EditorView, wrap: HTMLElement, cell: HTMLElement) {
  const rows = currentTableRows(view, wrap);
  const ctx = wrapContext.get(wrap);
  return tableResults(rows, ctx)?.get(Number(cell.dataset.row))?.[Number(cell.dataset.col)];
}

// A <textarea> rather than contenteditable: nested editing hosts never get focus inside CodeMirror.
function makeCellEditable(view: EditorView, wrap: HTMLElement, cell: HTMLElement): void {
  cell.classList.add("cm-cell-editable");
  cell.addEventListener("mousedown", (e) => {
    if (cell.querySelector("textarea")) return;
    e.preventDefault();
    editCell(view, wrap, cell);
  });
}

/** Edits one cell's raw markdown; Enter/blur saves, Escape cancels, Tab/Shift+Tab move between cells. */
let finishCellEdit: ((commit: boolean) => void) | null = null;

/**
 * The cell being edited, so the toolbar and the shortcuts act on it instead of on the
 * editor's caret, which is elsewhere: the textarea keeps the focus while a toolbar button is tapped.
 */
export interface ActiveTableCell {
  /** Toggles `**`, `*`, `~~`… around the cell's selection, like the editor does. */
  wrap(marker: string): void;
  /** Undo/redo the typing in the cell first, then the note's history. */
  history(direction: "undo" | "redo"): void;
  /** Saves the cell and returns a document position inside it, for table operations. */
  commit(): number | null;
  /** Σ: writes `=SUM(…)` of the numbers above (or to the left) into the cell. */
  autoSum(): void;
}

let activeCell: { view: EditorView; input: HTMLTextAreaElement; api: ActiveTableCell } | null =
  null;

export function activeTableCell(view: EditorView): ActiveTableCell | null {
  if (!activeCell || activeCell.view !== view || !activeCell.input.isConnected) return null;
  return activeCell.api;
}

/** Replaces the textarea's text through the browser, so its own Ctrl+Z still undoes it. */
function replaceInputText(input: HTMLTextAreaElement, text: string, from: number, to: number) {
  input.focus();
  input.setSelectionRange(0, input.value.length);
  // execCommand keeps the native undo stack; setRangeText is the fallback where it's missing.
  if (!document.execCommand?.("insertText", false, text)) {
    input.setRangeText(text, 0, input.value.length, "end");
  }
  input.setSelectionRange(from, to);
  input.dispatchEvent(new Event("input"));
}

/** Word's bold/italic keys for the UI language, the same as the editor's keymap. */
function shortcutMarker(e: KeyboardEvent): string | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return null;
  const key = e.key.toLowerCase();
  if (key === (lang === "es" ? "n" : "b")) return "**";
  if (key === (lang === "es" ? "k" : "i")) return "*";
  return null;
}

function historyKey(e: KeyboardEvent): "undo" | "redo" | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y" && !e.shiftKey) return "redo";
  return null;
}

/**
 * Scrolls just enough to show the cell being edited: the table sideways inside its own box, the
 * note clear of the top bar and the floating toolbar (as the editor's scroll margins do). Only
 * these two boxes move, never the window or the app's layout around the note.
 */
function revealCell(view: EditorView, cell: HTMLElement): void {
  const wrap = cell.closest<HTMLElement>(".cm-table-wrap");
  const box = cell.getBoundingClientRect();
  if (wrap) {
    const area = wrap.getBoundingClientRect();
    if (box.left < area.left) wrap.scrollLeft -= area.left - box.left;
    else if (box.right > area.right) {
      wrap.scrollLeft += Math.min(box.right - area.right, box.left - area.left);
    }
  }
  const scroller = view.scrollDOM.getBoundingClientRect();
  const bar = document.querySelector(".top-controls")?.getBoundingClientRect();
  const pill = document.querySelector(".toolbar-anchor .format-pill")?.getBoundingClientRect();
  const top = Math.max(scroller.top, bar ? bar.bottom : scroller.top);
  const bottom = Math.min(scroller.bottom, pill ? pill.top - 12 : scroller.bottom);
  if (box.top < top) view.scrollDOM.scrollTop -= top - box.top;
  else if (box.bottom > bottom) {
    view.scrollDOM.scrollTop += Math.min(box.bottom - bottom, box.top - top);
  }
}

/** The cell `rowStep` rows and `colStep` columns away in the rendered table, if any. */
function neighbourCell(
  wrap: HTMLElement,
  cell: HTMLElement,
  rowStep: number,
  colStep: number,
): HTMLElement | null {
  if (colStep) {
    const cells = Array.from(wrap.querySelectorAll<HTMLElement>("th, td"));
    return cells[cells.indexOf(cell) + colStep] ?? null;
  }
  const tr = cell.parentElement as HTMLTableRowElement | null;
  const rows = Array.from(wrap.querySelectorAll<HTMLTableRowElement>("tr"));
  const row = tr ? rows[rows.indexOf(tr) + rowStep] : undefined;
  if (!row) return null;
  // A shorter row: its last cell, like a spreadsheet would keep you in the table.
  const cells = Array.from(row.cells) as HTMLElement[];
  return cells[Math.min(Number(cell.dataset.col), cells.length - 1)] ?? null;
}

/** The table's first and last line numbers; the hidden `^name` line under it counts as part of it. */
function tableLines(view: EditorView, wrap: HTMLElement): { first: number; last: number } {
  const doc = view.state.doc;
  const first = doc.lineAt(view.posAtDOM(wrap)).number;
  let last = first + currentTableRows(view, wrap).length - 1;
  if (last < doc.lines && NAME_LINE_RE.test(doc.line(last + 1).text)) last++;
  return { first, last };
}

/** Puts the editor's caret on the line just above (`-1`) or below (`1`) the table. */
function leaveTable(view: EditorView, wrap: HTMLElement, side: -1 | 1): void {
  const doc = view.state.doc;
  const { first, last } = tableLines(view, wrap);
  let anchor: number;
  if (side < 0) {
    anchor = first > 1 ? doc.line(first - 1).to : doc.line(first).from;
  } else if (last < doc.lines) {
    anchor = doc.line(last + 1).from;
  } else {
    // Nothing below the table: add an empty line to land on, as Obsidian does.
    const end = doc.line(last).to;
    view.dispatch({ changes: { from: end, insert: "\n" }, userEvent: "input" });
    anchor = end + 1;
  }
  view.dispatch({ selection: { anchor }, scrollIntoView: true });
  view.focus();
}

/**
 * Whether the caret is on the textarea's first (`-1`) or last (`1`) wrapped line, where Up/Down
 * leave the cell. Measured with a hidden copy of the textarea holding the text before the caret.
 */
function caretOnEdgeLine(input: HTMLTextAreaElement, side: -1 | 1): boolean {
  const caret = input.selectionStart;
  if (side < 0 ? caret === 0 : caret === input.value.length) return true;
  const probe = input.cloneNode() as HTMLTextAreaElement;
  probe.style.cssText = `position:absolute;visibility:hidden;height:auto;width:${input.clientWidth}px`;
  input.parentElement!.append(probe);
  probe.value = "";
  const oneLine = probe.scrollHeight;
  probe.value = input.value.slice(0, caret);
  const before = probe.scrollHeight;
  probe.value = input.value;
  const all = probe.scrollHeight;
  probe.remove();
  return side < 0 ? before <= oneLine : before >= all;
}

/**
 * Arrow keys move between cells like a spreadsheet once the caret is at the edge of the cell's
 * text: Left at the start, Right at the end, Up on the first line, Down on the last one.
 * Returns the cell to open (and where its caret goes) or which side of the table to leave by.
 */
function arrowTarget(
  e: KeyboardEvent,
  input: HTMLTextAreaElement,
  wrap: HTMLElement,
  cell: HTMLElement,
): { cell: HTMLElement; caret: "start" | "end" } | { leave: -1 | 1 } | null {
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return null;
  if (input.selectionStart !== input.selectionEnd) return null;
  const caret = input.selectionStart;
  if (e.key === "ArrowLeft" && caret === 0) {
    const next = neighbourCell(wrap, cell, 0, -1);
    return next ? { cell: next, caret: "end" } : null;
  }
  if (e.key === "ArrowRight" && caret === input.value.length) {
    const next = neighbourCell(wrap, cell, 0, 1);
    return next ? { cell: next, caret: "start" } : null;
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const side = e.key === "ArrowUp" ? -1 : 1;
    if (!caretOnEdgeLine(input, side)) return null;
    const next = neighbourCell(wrap, cell, side, 0);
    return next ? { cell: next, caret: "end" } : { leave: side };
  }
  return null;
}

/**
 * Up/Down from the editor into a table: the line just above or below a rendered table opens its
 * nearest row's first cell, so the arrows go through tables instead of jumping over them.
 */
export function enterTableVertically(view: EditorView, side: -1 | 1): boolean {
  const range = view.state.selection.main;
  if (!range.empty) return false;
  const line = view.state.doc.lineAt(range.head);
  const target = line.number + side;
  if (target < 1 || target > view.state.doc.lines) return false;
  // Only from the line's last (or first) wrapped line, like a normal Down/Up would leave it.
  const moved = view.moveVertically(range, side > 0);
  if (view.state.doc.lineAt(moved.head).number === line.number && moved.head !== range.head) {
    return false;
  }
  for (const wrap of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-wrap"))) {
    const { first, last } = tableLines(view, wrap);
    if (side > 0 ? first !== target : last !== target) continue;
    const rows = wrap.querySelectorAll<HTMLTableRowElement>("tr");
    const row = side > 0 ? rows[0] : rows[rows.length - 1];
    const cell = row?.cells[0] as HTMLElement | undefined;
    if (!cell?.classList.contains("cm-cell-editable")) return false;
    editCell(view, wrap, cell);
    return true;
  }
  return false;
}

function editCell(
  view: EditorView,
  wrap: HTMLElement,
  cell: HTMLElement,
  caret: "start" | "end" = "end",
): void {
  // Save the cell being edited first; blur alone doesn't fire when the page lacks focus.
  finishCellEdit?.(true);
  const at = locateCell(view, wrap, cell);
  if (!at) return;
  const original = cellText(at.line.text, at.range);
  // The editor's caret follows the cell being edited, so the table buttons always know which
  // cell (row, column) they act on, also after the cell is closed.
  view.dispatch({
    selection: { anchor: Math.min(at.line.from + at.range[0] + 1, view.state.doc.length) },
  });
  // Wraps like the rendered cell and grows with its text, so long cells stay fully visible.
  const input = document.createElement("textarea");
  input.className = "cm-cell-input";
  input.rows = 1;
  input.value = original;
  // Keep the column as wide as it was rendered: a textarea barely counts in table auto-layout.
  cell.style.width = `${cell.getBoundingClientRect().width}px`;
  cell.replaceChildren(input);
  const grow = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  };
  grow();
  requestAnimationFrame(grow);
  input.addEventListener("input", grow);
  // No scroll here: the browser would scroll every ancestor to show the textarea, and the
  // table is already on screen; a cell under the window's edge is brought in below.
  input.focus({ preventScroll: true });
  const at0 = caret === "start" ? 0 : original.length;
  input.setSelectionRange(at0, at0);
  revealCell(view, cell);
  let done = false;
  const assist = formulaAssist(wrap, input);
  /** The cell's text in the note: the original, or what was saved while the window was away. */
  let saved = original;
  /** `moveCaret`: put the editor's caret in this cell, so table commands act on it afterwards. */
  const finish = (commit: boolean, moveCaret = false): number | null => {
    if (done) return null;
    done = true;
    assist.destroy();
    if (finishCellEdit === finishThis) finishCellEdit = null;
    if (activeCell?.input === input) activeCell = null;
    // A table row is one line: pasted line breaks become spaces.
    const text = input.value.replace(/\s*\n\s*/g, " ").trim();
    cell.style.width = "";
    // Removes the input; the update below re-renders the new text (and every formula that uses it).
    renderCell(cell, saved, currentCellResult(view, wrap, cell));
    const now = locateCell(view, wrap, cell);
    if (!now) return null;
    const from = now.line.from + now.range[0];
    if (commit && text !== saved) {
      view.dispatch({
        changes: {
          from,
          to: now.line.from + now.range[1],
          insert: ` ${text.replace(/(?<!\\)\|/g, "\\|")} `,
        },
        userEvent: "input",
      });
    }
    const pos = Math.min(from + 1, view.state.doc.length);
    // Not on blur: a click elsewhere in the note places the caret itself.
    if (moveCaret) view.dispatch({ selection: { anchor: pos } });
    return pos;
  };
  const saveInPlace = () => {
    const text = input.value.replace(/\s*\n\s*/g, " ").trim();
    const now = locateCell(view, wrap, cell);
    if (!now || text === saved) return;
    saved = text;
    // The table redraws every cell but this one, which holds the focus (see updateDOM).
    view.dispatch({
      changes: {
        from: now.line.from + now.range[0],
        to: now.line.from + now.range[1],
        insert: ` ${text.replace(/(?<!\\)\|/g, "\\|")} `,
      },
      userEvent: "input",
    });
  };
  const finishThis = (commit: boolean) => void finish(commit);
  finishCellEdit = finishThis;
  // Typing in the cell is undone by the textarea itself; once there is nothing left to undo
  // there, Ctrl+Z goes on through the note's history (earlier cells, the rest of the note).
  const history = (direction: "undo" | "redo") => {
    const before = input.value;
    if (direction === "redo" || before !== original) document.execCommand?.(direction);
    if (input.value !== before) return;
    finish(true, true);
    view.focus();
    (direction === "undo" ? undo : redo)(view);
  };
  activeCell = {
    view,
    input,
    api: {
      wrap(marker) {
        const edit = wrapMarkdownSelection(
          input.value,
          input.selectionStart,
          input.selectionEnd,
          marker,
        );
        replaceInputText(input, edit.doc, edit.anchor, edit.head);
      },
      history,
      commit: () => finish(true, true),
      autoSum() {
        const rows = currentTableRows(view, wrap);
        const sep = rows.findIndex(isDelimiterRow);
        const row = Number(cell.dataset.row);
        const gridRow = sep >= 0 && row > sep ? row - 1 : row;
        const formula = autoSumFormula(tableGrid(rows), gridRow, Number(cell.dataset.col), lang);
        replaceInputText(input, formula, formula.length, formula.length);
      },
    },
  };
  input.addEventListener("blur", () => {
    // Alt+Tab or another app: the window loses focus but the cell keeps it (activeElement stays
    // here) and the browser gives it back with the caret on return. Save the text without
    // closing the cell, so nothing is lost if the app is closed meanwhile.
    if (!document.hasFocus() && document.activeElement === input) {
      saveInPlace();
      return;
    }
    finish(true);
  });
  input.addEventListener("keydown", (e) => {
    if (assist.key(e)) return;
    const marker = shortcutMarker(e);
    const hist = historyKey(e);
    if (marker) {
      e.preventDefault();
      activeCell?.api.wrap(marker);
    } else if (hist) {
      e.preventDefault();
      history(hist);
    } else if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      finish(e.key === "Enter", true);
      view.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const next = neighbourCell(wrap, cell, 0, e.shiftKey ? -1 : 1);
      finish(true, !next);
      if (next) editCell(view, wrap, next);
      else view.focus();
    } else if (e.key.startsWith("Arrow")) {
      const target = arrowTarget(e, input, wrap, cell);
      if (!target) return;
      e.preventDefault();
      if ("leave" in target) {
        finish(true);
        leaveTable(view, wrap, target.leave);
      } else {
        finish(true);
        editCell(view, wrap, target.cell, target.caret);
      }
    }
  });
}

/** KaTeX HTML for a formula; invalid TeX shows the source in red instead of throwing. */
export function renderLatexToHtml(src: string, displayMode = false): string {
  return katex.renderToString(src.trim(), { displayMode, throwOnError: false });
}

export class MathWidget extends WidgetType {
  constructor(
    private readonly from: number,
    private readonly expr: string,
    private readonly displayMode: boolean,
    private readonly to = from,
    private readonly editable = false,
  ) {
    super();
  }
  eq(other: MathWidget): boolean {
    return (
      other.expr === this.expr &&
      other.displayMode === this.displayMode &&
      other.editable === this.editable
    );
  }
  toDOM(view: EditorView): HTMLElement {
    if (!this.displayMode) {
      const el = document.createElement("span");
      el.className = "cm-math-inline";
      el.innerHTML = renderLatexToHtml(this.expr);
      el.title = this.expr;
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
        view.focus();
      });
      return el;
    }
    const el = document.createElement("div");
    el.className = "cm-math-block";
    const content = document.createElement("span");
    content.className = "cm-math-content";
    content.innerHTML = renderLatexToHtml(this.expr, true);
    el.append(content);
    addViewerActions(el, {
      code: this.expr,
      name: "formula",
      image: () => content,
      onEdit: this.editable ? () => openBlockSource(view, el, this.to - this.from) : undefined,
    });
    return blockGap(el);
  }
  ignoreEvent(): boolean {
    return false;
  }
}

/**
 * The rendered formula under its raw source while it's being edited: it follows every keystroke,
 * so the code is on top and the result below, like the screenshot Arturo asked for.
 */
export class MathPreviewWidget extends WidgetType {
  constructor(private readonly expr: string) {
    super();
  }
  eq(other: MathPreviewWidget): boolean {
    return other.expr === this.expr;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-math-block cm-math-preview";
    el.setAttribute("aria-live", "polite");
    fillMathPreview(el, this.expr, true);
    // A tap on the preview keeps the caret in the source instead of closing the edit.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    return blockGap(el);
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/** Renders `expr` into a live preview box; an empty formula shows a hint instead of nothing. */
export function fillMathPreview(el: HTMLElement, expr: string, displayMode: boolean): void {
  if (!expr.trim()) {
    el.classList.add("cm-math-preview-empty");
    el.textContent = t("block.formulaPreviewEmpty");
    return;
  }
  el.classList.remove("cm-math-preview-empty");
  const content = document.createElement("span");
  content.className = "cm-math-content";
  content.innerHTML = renderLatexToHtml(expr, displayMode);
  el.replaceChildren(content);
}

export const CALLOUT_META: Record<string, { icon: string; label: string; kind: string }> = {
  note: { icon: "📝", label: t("callout.note"), kind: "note" },
  info: { icon: "ℹ️", label: t("callout.info"), kind: "info" },
  tip: { icon: "💡", label: t("callout.tip"), kind: "tip" },
  hint: { icon: "💡", label: t("callout.hint"), kind: "tip" },
  important: { icon: "📌", label: t("callout.important"), kind: "important" },
  success: { icon: "✅", label: t("callout.success"), kind: "success" },
  check: { icon: "✅", label: t("callout.check"), kind: "success" },
  warning: { icon: "⚠️", label: t("callout.warning"), kind: "warning" },
  caution: { icon: "⚠️", label: t("callout.caution"), kind: "warning" },
  danger: { icon: "🚨", label: t("callout.danger"), kind: "danger" },
  error: { icon: "❌", label: t("callout.error"), kind: "danger" },
  bug: { icon: "🐛", label: t("callout.bug"), kind: "danger" },
  question: { icon: "❓", label: t("callout.question"), kind: "info" },
  quote: { icon: "💬", label: t("callout.quote"), kind: "quote" },
};

export class CalloutWidget extends WidgetType {
  constructor(
    private readonly from: number,
    private readonly rawType: string,
    private readonly foldSign: "" | "+" | "-",
    private readonly titleText: string,
    private readonly bodyLines: string[],
  ) {
    super();
  }
  eq(other: CalloutWidget): boolean {
    return (
      other.from === this.from &&
      other.rawType === this.rawType &&
      other.foldSign === this.foldSign &&
      other.titleText === this.titleText &&
      other.bodyLines.join("\n") === this.bodyLines.join("\n")
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const key = this.rawType.toLowerCase();
    const meta = CALLOUT_META[key] ?? { icon: "📝", label: this.rawType, kind: "note" };
    const isFoldable = this.foldSign === "+" || this.foldSign === "-";
    const stateKey = `${this.from}:${this.rawType}:${this.titleText}`;
    let collapsed = isFoldable
      ? (calloutCollapsedState.get(stateKey) ?? this.foldSign === "-")
      : false;

    const wrap = document.createElement("div");
    wrap.className = `cm-callout cm-callout-${meta.kind}` + (collapsed ? " is-collapsed" : "");

    const head = document.createElement("div");
    head.className = "cm-callout-title" + (isFoldable ? " is-foldable" : "");
    const iconSpan = document.createElement("span");
    iconSpan.className = "cm-callout-icon";
    iconSpan.textContent = meta.icon;
    const titleSpan = document.createElement("span");
    titleSpan.className = "cm-callout-title-text";
    titleSpan.textContent = this.titleText.trim() || meta.label;
    head.append(iconSpan, titleSpan);

    let foldChevron: HTMLSpanElement | undefined;
    if (isFoldable) {
      foldChevron = document.createElement("span");
      foldChevron.className = "cm-callout-fold";
      foldChevron.textContent = collapsed ? "▸" : "▾";
      foldChevron.title = collapsed ? t("callout.expand") : t("callout.collapse");
      head.appendChild(foldChevron);
    }

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-callout-edit";
    editBtn.textContent = "✎";
    editBtn.title = t("callout.edit");
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    head.appendChild(editBtn);
    wrap.appendChild(head);

    let body: HTMLDivElement | undefined;
    if (this.bodyLines.length > 0) {
      body = document.createElement("div");
      body.className = "cm-callout-body";
      const text = this.bodyLines.join("\n");
      appendLinks(body, text, findLinks(text), (el, label) => el.append(label));
      if (collapsed) body.style.display = "none";
      wrap.appendChild(body);
    }

    if (isFoldable) {
      head.addEventListener("mousedown", (e) => {
        if ((e.target as Element | null)?.closest(".cm-callout-edit")) return;
        e.preventDefault();
        e.stopPropagation();
        collapsed = !collapsed;
        calloutCollapsedState.set(stateKey, collapsed);
        wrap.classList.toggle("is-collapsed", collapsed);
        if (foldChevron) {
          foldChevron.textContent = collapsed ? "▸" : "▾";
          foldChevron.title = collapsed ? t("callout.expand") : t("callout.collapse");
        }
        if (body) {
          body.style.display = collapsed ? "none" : "";
        }
        view.requestMeasure();
      });
      if (body) {
        body.addEventListener("mousedown", (e) => {
          e.preventDefault();
          view.dispatch({ selection: { anchor: this.from } });
          view.focus();
        });
      }
    } else {
      wrap.addEventListener("mousedown", (e) => {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.from } });
        view.focus();
      });
    }
    return blockGap(wrap);
  }
  ignoreEvent(): boolean {
    return false;
  }
}

type Mermaid = typeof import("mermaid").default;
let mermaidModule: Promise<Mermaid> | undefined;
let mermaidTheme = "";
let mermaidSeq = 0;
let mermaidQueue: Promise<unknown> = Promise.resolve();

/**
 * Render Mermaid source to SVG, one diagram at a time: overlapping `mermaid.render` calls share
 * its internal state and produce broken or empty diagrams.
 */
function renderMermaid(code: string): Promise<string> {
  const next = mermaidQueue.then(() => renderMermaidNow(code));
  mermaidQueue = next.catch(() => {});
  return next.then((svg) => {
    if (mermaidSvgCache.size > 100) mermaidSvgCache.clear();
    mermaidSvgCache.set(mermaidKey(code), svg);
    return svg;
  });
}

/** Finished SVGs, so a diagram rebuilt by the editor shows at once instead of flashing its code. */
const mermaidSvgCache = new Map<string, string>();
const mermaidKey = (code: string) => `${document.documentElement.dataset.theme ?? ""}\n${code}`;

/** Mermaid is loaded on first use, so notes without diagrams never pay for it. */
async function renderMermaidNow(code: string): Promise<string> {
  const mermaid = await (mermaidModule ??= import("mermaid").then((m) => m.default));
  const theme = document.documentElement.dataset.theme === "light" ? "default" : "dark";
  if (theme !== mermaidTheme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme,
      fontFamily: "inherit",
      // Errors are shown by the widget; don't let Mermaid append its error SVG to <body>.
      suppressErrorRendering: true,
    });
    mermaidTheme = theme;
  }
  const { svg } = await mermaid.render(`notium-mermaid-${++mermaidSeq}`, code);
  return svg;
}

export class MermaidDiagramWidget extends WidgetType {
  constructor(
    private readonly from: number,
    private readonly code: string,
    private readonly to: number,
    private readonly editable: boolean,
  ) {
    super();
  }
  eq(other: MermaidDiagramWidget): boolean {
    return other.code === this.code && other.editable === this.editable;
  }
  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement("div");
    container.className = "cm-mermaid-widget";

    const badge = document.createElement("div");
    badge.className = "cm-block-badge";
    badge.textContent = t("block.mermaid");
    container.appendChild(badge);

    const showDiagram = (svg: string) => {
      const diagram = document.createElement("div");
      diagram.className = "cm-mermaid-diagram";
      // Sanitized by Mermaid itself (securityLevel "strict" runs DOMPurify).
      diagram.innerHTML = svg;
      return diagram;
    };
    const cached = mermaidSvgCache.get(mermaidKey(this.code));
    if (cached !== undefined) {
      container.appendChild(showDiagram(cached));
    } else {
      // Raw code until Mermaid has loaded and rendered (and if the text is invalid).
      const holder = document.createElement("pre");
      holder.className = "cm-mermaid-fallback";
      holder.textContent = this.code;
      container.appendChild(holder);

      // No "destroyed" guard: CodeMirror can rebuild the DOM from the same widget instance, so a
      // per-instance flag set by the old DOM left the new one stuck on the raw code.
      void renderMermaid(this.code)
        .then((svg) => {
          holder.replaceWith(showDiagram(svg));
          view.requestMeasure();
        })
        .catch((e: unknown) => {
          const error = document.createElement("div");
          error.className = "cm-mermaid-error";
          error.textContent = e instanceof Error ? e.message : String(e);
          container.appendChild(error);
          view.requestMeasure();
        });
    }

    addViewerActions(container, {
      code: this.code,
      name: "diagrama",
      image: () => container.querySelector(".cm-mermaid-diagram svg"),
      onEdit: this.editable
        ? () => openBlockSource(view, container, this.to - this.from)
        : undefined,
    });
    return blockGap(container);
  }
  ignoreEvent(): boolean {
    return false;
  }
}

export class CodeBlockWidget extends WidgetType {
  constructor(
    private readonly from: number,
    private readonly lang: string,
    private readonly code: string,
  ) {
    super();
  }
  eq(other: CodeBlockWidget): boolean {
    return other.from === this.from && other.lang === this.lang && other.code === this.code;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-codeblock-widget";
    if (this.lang) {
      const badge = document.createElement("div");
      badge.className = "cm-block-badge cm-code-lang";
      badge.textContent = codeLanguageLabel(this.lang);
      wrap.appendChild(badge);
    }
    const pre = document.createElement("pre");
    const codeEl = document.createElement("code");
    renderHighlightedCode(codeEl, this.lang, this.code);
    pre.appendChild(codeEl);
    wrap.appendChild(pre);
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    return blockGap(wrap);
  }
  ignoreEvent(): boolean {
    return false;
  }
}
