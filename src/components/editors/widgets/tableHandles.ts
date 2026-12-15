// Grips on a rendered table: one above the column and one left of the row under the pointer
// (on touch: of the cell being edited). Drag a grip to move that column or row; click it, tap it
// or right click it for a menu with every row/column action (sort, add, move, align, duplicate,
// delete). The toolbar's table buttons stay as they are; this is the same set of edits, reached
// from the table itself. Every edit is a `markdownFormatting` operation, so formulas follow.
import type { EditorView } from "@codemirror/view";
import { t } from "../../../lib/i18n";
import { ICON_VIEWBOX, icons } from "../../../lib/icons";
import {
  editMarkdownTable,
  moveMarkdownTableLine,
  tableColumnAlign,
  type MarkdownEdit,
  type MarkdownTableOperation,
  type TableEditOptions,
} from "../markdownFormatting";
import { showContextMenu, type MenuEntry } from "./contextMenu";

/** What the grips need from the table widget. */
export interface TableHandlesHost {
  /** Saves the cell being edited first, so an action applies to what was typed. */
  commitEdit(): void;
  /** A document position inside cell (`line` of the table, `col`), from the current document. */
  cellPos(line: number, col: number): number | null;
  /** The table's lines as they are now in the document. */
  rows(): string[];
  editOptions(): TableEditOptions;
}

type Axis = "row" | "col";
interface Target {
  /** Line of the table (header 0, delimiter 1, body from 2), as `data-row` of the cells. */
  line: number;
  col: number;
}

const DRAG_SLOP = 5;
const EDGE = 32;

const coarse = () => matchMedia("(pointer: coarse)").matches;

function grip(axis: Axis): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `cm-table-handle cm-table-handle-${axis}`;
  b.tabIndex = -1;
  b.setAttribute("aria-label", t(axis === "col" ? "table.col-handle" : "table.row-handle"));
  b.title = b.getAttribute("aria-label")!;
  b.innerHTML = `<svg viewBox="${ICON_VIEWBOX}" width="16" height="16" fill="currentColor" aria-hidden="true">${icons.drag}</svg>`;
  return b;
}

/** Replaces only what changed, so the rest of the note (and its history) is untouched. */
function applyEdit(view: EditorView, edit: MarkdownEdit | null): void {
  if (!edit) return;
  const old = view.state.doc.toString();
  const next = edit.doc;
  let from = 0;
  while (from < old.length && from < next.length && old[from] === next[from]) from++;
  let oldTo = old.length;
  let newTo = next.length;
  while (oldTo > from && newTo > from && old[oldTo - 1] === next[newTo - 1]) {
    oldTo--;
    newTo--;
  }
  view.dispatch({
    changes: { from, to: oldTo, insert: next.slice(from, newTo) },
    selection: { anchor: edit.anchor, head: edit.head },
    userEvent: "input",
  });
  // On a phone, focusing the note would pop the keyboard up for nothing.
  if (!coarse()) view.focus();
}

export function attachTableHandles(
  view: EditorView,
  block: HTMLElement,
  wrap: HTMLElement,
  host: TableHandlesHost,
): void {
  const colGrip = grip("col");
  const rowGrip = grip("row");
  const band = document.createElement("div");
  band.className = "cm-table-band";
  const drop = document.createElement("div");
  drop.className = "cm-table-drop";
  wrap.append(colGrip, rowGrip, band, drop);

  /** The cell whose grips are shown, and the row/column a menu or a drag is acting on. */
  let shown: Target | null = null;
  let active: { axis: Axis; at: Target } | null = null;

  const table = () => wrap.querySelector<HTMLTableElement>("table.cm-rendered-table");
  const rowsEls = () => Array.from(table()?.rows ?? []);
  const headerCells = () => Array.from(rowsEls()[0]?.cells ?? []);
  const cellAt = (at: Target) =>
    wrap.querySelector<HTMLElement>(`[data-row="${at.line}"][data-col="${at.col}"]`);
  /** Index among the rendered rows (header 0): what a move counts in. */
  const gridRow = (line: number) =>
    rowsEls().findIndex((tr) => tr.cells[0]?.dataset.row === String(line));

  /** A box in wrap coordinates (wrap scrolls sideways and holds the grips). */
  const local = (r: DOMRect) => {
    const w = wrap.getBoundingClientRect();
    return {
      left: r.left - w.left + wrap.scrollLeft,
      top: r.top - w.top + wrap.scrollTop,
      width: r.width,
      height: r.height,
    };
  };

  function place(at: Target): void {
    const tbl = table();
    const cell = cellAt(at);
    const tr = cell?.parentElement;
    const head = headerCells()[at.col];
    if (!tbl || !cell || !tr || !head) return;
    const t = local(tbl.getBoundingClientRect());
    const h = local(head.getBoundingClientRect());
    const r = local(tr.getBoundingClientRect());
    colGrip.style.left = `${h.left + h.width / 2}px`;
    colGrip.style.top = `${t.top}px`;
    rowGrip.style.left = `${t.left}px`;
    rowGrip.style.top = `${r.top + r.height / 2}px`;
  }

  function show(at: Target | null): void {
    if (active) return;
    shown = at;
    wrap.classList.toggle("has-handles", at !== null);
    if (at) place(at);
  }

  /** The highlighted column or row while its menu is open or it is being dragged. */
  function showBand(axis: Axis, at: Target): void {
    const tbl = table();
    if (!tbl) return;
    const t = local(tbl.getBoundingClientRect());
    let box;
    if (axis === "col") {
      const h = local(headerCells()[at.col].getBoundingClientRect());
      box = { left: h.left, top: t.top, width: h.width, height: t.height };
    } else {
      box = local(cellAt(at)!.parentElement!.getBoundingClientRect());
    }
    Object.assign(band.style, {
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    wrap.classList.add("has-band");
  }

  function settle(): void {
    active = null;
    wrap.classList.remove("has-band", "is-dragging");
    drop.style.display = "none";
    if (shown && !cellAt(shown)) show(null);
    else if (shown) place(shown);
  }

  function run(at: Target, op: MarkdownTableOperation): void {
    host.commitEdit();
    const pos = host.cellPos(at.line, at.col);
    if (pos === null) return;
    applyEdit(view, editMarkdownTable(view.state.doc.toString(), pos, op, host.editOptions()));
  }

  function openMenu(axis: Axis, at: Target, x: number, y: number): void {
    // Save the cell first: on a phone its keyboard goes away and the window resizes.
    host.commitEdit();
    active = { axis, at };
    showBand(axis, at);
    const rows = rowsEls().length;
    const width = headerCells().length;
    const go = (op: MarkdownTableOperation) => () => run(at, op);
    let entries: MenuEntry[];
    if (axis === "col") {
      const sep = host.rows().find((l) => /^\s*\|?\s*:?-{3,}/.test(l));
      const align = sep ? tableColumnAlign(sep, at.col) : null;
      entries = [
        { icon: "sort-lines", label: t("table.sort-asc"), run: go("sort-asc") },
        { icon: "sort-lines-down", label: t("table.sort-desc"), run: go("sort-desc") },
        "-",
        { icon: "table-add-col-left", label: t("table.add-col-left"), run: go("add-column-left") },
        { icon: "table-add-col", label: t("table.add-col-right"), run: go("add-column") },
        "-",
        ...(at.col > 0
          ? [{ icon: "arrow-left", label: t("table.move-col-left"), run: go("move-column-left") }]
          : []),
        ...(at.col < width - 1
          ? [
              {
                icon: "arrow-right",
                label: t("table.move-col-right"),
                run: go("move-column-right"),
              },
            ]
          : []),
        "-",
        ...(sep
          ? (["left", "center", "right"] as const).map((a) => ({
              icon: `align-${a}`,
              label: t(`table.align-${a}`),
              checked: align === a,
              run: go(`align-${a}`),
            }))
          : []),
        "-",
        { icon: "copy", label: t("table.dup-col"), run: go("duplicate-column") },
        ...(width > 1
          ? [{ icon: "trash", label: t("table.del-col"), run: go("delete-column"), danger: true }]
          : []),
      ];
    } else {
      const g = gridRow(at.line);
      entries = [
        ...(g > 0
          ? [
              {
                icon: "table-add-row-above",
                label: t("table.add-row-above"),
                run: go("add-row-above"),
              },
            ]
          : []),
        { icon: "table-add-row", label: t("table.add-row-below"), run: go("add-row") },
        "-",
        ...(g > 0
          ? [{ icon: "arrow-up", label: t("table.move-row-up"), run: go("move-row-up") }]
          : []),
        ...(g < rows - 1
          ? [{ icon: "arrow-down", label: t("table.move-row-down"), run: go("move-row-down") }]
          : []),
        "-",
        { icon: "copy", label: t("table.dup-row"), run: go("duplicate-row") },
        ...(rows > 1
          ? [{ icon: "trash", label: t("table.del-row"), run: go("delete-row"), danger: true }]
          : []),
      ];
    }
    showContextMenu(x, y, entries, {
      label: t(axis === "col" ? "table.col-menu" : "table.row-menu"),
      closeOnResize: false,
      onClose: settle,
    });
  }

  // ---------------------------------------------------------------- dragging

  /** Where a dragged column/row would land: the index of the one under the pointer. */
  function dropIndex(axis: Axis, x: number, y: number): number {
    const boxes = (axis === "col" ? headerCells() : rowsEls()).map((el) =>
      el.getBoundingClientRect(),
    );
    const p = axis === "col" ? x : y;
    for (let i = 0; i < boxes.length; i++) {
      const end = axis === "col" ? boxes[i].right : boxes[i].bottom;
      if (p < end) return i;
    }
    return boxes.length - 1;
  }

  function showDrop(axis: Axis, from: number, to: number): void {
    if (from === to) {
      drop.style.display = "none";
      return;
    }
    const tbl = table()!;
    const t = local(tbl.getBoundingClientRect());
    const el = axis === "col" ? headerCells()[to] : rowsEls()[to];
    const b = local(el.getBoundingClientRect());
    drop.style.display = "block";
    drop.classList.toggle("is-col", axis === "col");
    if (axis === "col") {
      Object.assign(drop.style, {
        left: `${to > from ? b.left + b.width : b.left}px`,
        top: `${t.top}px`,
        width: "",
        height: `${t.height}px`,
      });
    } else {
      Object.assign(drop.style, {
        left: `${t.left}px`,
        top: `${to > from ? b.top + b.height : b.top}px`,
        width: `${t.width}px`,
        height: "",
      });
    }
  }

  /** Near an edge, the table (sideways) or the note (up and down) scrolls on its own. */
  function edgeScroll(axis: Axis, x: number, y: number): void {
    if (axis === "col") {
      const w = wrap.getBoundingClientRect();
      if (x < w.left + EDGE) wrap.scrollLeft -= 12;
      else if (x > w.right - EDGE) wrap.scrollLeft += 12;
    } else {
      const s = view.scrollDOM.getBoundingClientRect();
      if (y < s.top + EDGE) view.scrollDOM.scrollTop -= 12;
      else if (y > s.bottom - EDGE) view.scrollDOM.scrollTop += 12;
    }
  }

  function bindGrip(el: HTMLButtonElement, axis: Axis): void {
    let press: { id: number; x: number; y: number; at: Target } | null = null;
    let dragging = false;
    let target = -1;
    const from = () => (axis === "col" ? active!.at.col : gridRow(active!.at.line));
    // Keep the caret (and a cell being edited) where they are.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !shown) return;
      e.preventDefault();
      e.stopPropagation();
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, at: { ...shown } };
      dragging = false;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!press || e.pointerId !== press.id) return;
      if (!dragging) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_SLOP) return;
        host.commitEdit();
        dragging = true;
        active = { axis, at: press.at };
        wrap.classList.add("is-dragging");
        showBand(axis, press.at);
      }
      edgeScroll(axis, e.clientX, e.clientY);
      target = dropIndex(axis, e.clientX, e.clientY);
      showDrop(axis, from(), target);
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      if (!press || e.pointerId !== press.id) return;
      const at = press.at;
      press = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!dragging) {
        if (cancelled) return;
        const r = el.getBoundingClientRect();
        openMenu(
          axis,
          at,
          axis === "col" ? r.left : r.right + 4,
          axis === "col" ? r.bottom + 4 : r.top,
        );
        return;
      }
      dragging = false;
      const source = from();
      settle();
      if (cancelled || target < 0 || target === source) return;
      const pos = host.cellPos(at.line, at.col);
      if (pos === null) return;
      applyEdit(view, moveMarkdownTableLine(view.state.doc.toString(), pos, axis, target));
    };
    el.addEventListener("pointerup", (e) => end(e, false));
    el.addEventListener("pointercancel", (e) => end(e, true));
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // A long press on a phone: its tap opens the same menu.
      if (active || !shown) return;
      openMenu(axis, { ...shown }, e.clientX, e.clientY);
    });
  }
  bindGrip(colGrip, "col");
  bindGrip(rowGrip, "row");

  // ---------------------------------------------------------------- which cell shows its grips

  const cellOf = (target: EventTarget | null): Target | null => {
    const cell = (target as Element | null)?.closest?.<HTMLElement>("th, td");
    if (!cell || !wrap.contains(cell)) return null;
    return { line: Number(cell.dataset.row), col: Number(cell.dataset.col) };
  };
  wrap.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const at = cellOf(e.target);
    if (at) show(at);
  });
  block.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") show(null);
  });
  // Touch: the grips belong to the cell being edited, and go away with it.
  wrap.addEventListener("focusin", (e) => {
    if (!coarse()) return;
    const at = cellOf(e.target);
    if (at) show(at);
  });
  wrap.addEventListener("focusout", () => {
    if (!coarse()) return;
    setTimeout(() => {
      if (!active && !wrap.contains(document.activeElement)) show(null);
    });
  });
}
