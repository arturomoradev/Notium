import {
  compareCellValues,
  evaluateTable,
  isDelimiterRow,
  isFormula,
  isTableLine,
  offsetFormula,
  remapFormula,
  shiftFormula,
  tableCellRanges,
  tableGrid,
  type StructureChange,
  type TableContext,
} from "./calc/tableCalc.ts";
import type { CalcLocale } from "./calc/latexCalc.ts";

export interface MarkdownEdit {
  doc: string;
  anchor: number;
  head: number;
}

export function insertMarkdown(
  doc: string,
  from: number,
  to: number,
  insert: string,
  cursorOffset: number,
): MarkdownEdit {
  return {
    doc: doc.slice(0, from) + insert + doc.slice(to),
    anchor: from + cursorOffset,
    head: from + cursorOffset,
  };
}

export function wrapMarkdownSelection(
  doc: string,
  from: number,
  to: number,
  marker: string,
): MarkdownEdit {
  const selected = doc.slice(from, to);
  const size = marker.length;
  if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= size * 2) {
    const inner = selected.slice(size, -size);
    return {
      doc: doc.slice(0, from) + inner + doc.slice(to),
      anchor: from,
      head: from + inner.length,
    };
  }
  if (!selected) return insertMarkdown(doc, from, to, marker + marker, size);
  // Spaces at the edges of the selection stay outside the markers: `**texto **` is not bold.
  const core = selected.trim();
  if (!core)
    return insertMarkdown(doc, from, to, selected + marker + marker, selected.length + size);
  const lead = selected.slice(0, selected.length - selected.trimStart().length);
  const trail = selected.slice(selected.trimEnd().length);
  const text = `${lead}${marker}${core}${marker}${trail}`;
  return { doc: doc.slice(0, from) + text + doc.slice(to), anchor: from, head: from + text.length };
}

export function toggleMarkdownPrefix(
  doc: string,
  from: number,
  to: number,
  prefix: string,
): MarkdownEdit {
  const start = doc.lastIndexOf("\n", Math.max(0, from - 1)) + 1;
  const newline = doc.indexOf("\n", to);
  const end = newline < 0 ? doc.length : newline;
  const lines = doc.slice(start, end).split("\n");
  const strip = /^(?:#{1,6}\s+|-\s\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)+/;
  const remove = lines.every((line) => line.startsWith(prefix));
  const prefixes = lines.map((line) =>
    remove ? prefix.length : (strip.exec(line)?.[0].length ?? 0),
  );
  const changed = lines.map((line) =>
    remove
      ? line.slice(prefix.length)
      : strip.test(line)
        ? line.replace(strip, prefix)
        : prefix + line,
  );
  const text = changed.join("\n");
  const next = doc.slice(0, start) + text + doc.slice(end);
  const map = (position: number) => {
    let adjusted = position;
    let lineStart = start;
    for (let i = 0; i < prefixes.length; i += 1) {
      const oldPrefix = prefixes[i];
      const newPrefix = remove ? 0 : prefix.length;
      const lineEnd = lineStart + lines[i].length;
      if (position >= lineStart + oldPrefix) adjusted += newPrefix - oldPrefix;
      else if (position >= lineStart && position < lineStart + oldPrefix)
        adjusted = lineStart + Math.min(position - lineStart, newPrefix);
      if (position <= lineEnd) break;
      lineStart = lineEnd + 1;
    }
    return Math.max(0, Math.min(next.length, adjusted));
  };
  return { doc: next, anchor: map(from), head: map(to) };
}

export function isolateMarkdownFrontmatter(text: string): { envelope: string; body: string } {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  if (!text.startsWith(`---${newline}`)) return { envelope: "", body: text };
  const start = 3 + newline.length;
  let index = start;
  while (index < text.length) {
    const next = text.indexOf("\n", index);
    if (next < 0) break;
    const line = text.slice(index, next).replace(/\r$/, "");
    if (line === "---" || line === "...")
      return { envelope: text.slice(0, next + 1), body: text.slice(next + 1) };
    index = next + 1;
  }
  return { envelope: "", body: text };
}

export function stitchMarkdownFrontmatter(existing: string, body: string, id: string): string {
  const split = isolateMarkdownFrontmatter(existing);
  if (split.envelope) return split.envelope + body;
  const newline = body.includes("\r\n") ? "\r\n" : "\n";
  return `---${newline}notium_id: ${id}${newline}---${newline}${body}`;
}

export type MarkdownTableOperation =
  | "add-row"
  | "add-row-above"
  | "add-column"
  | "add-column-left"
  | "delete-row"
  | "delete-column"
  | "delete-table"
  | "move-row-up"
  | "move-row-down"
  | "move-column-left"
  | "move-column-right"
  | "duplicate-row"
  | "duplicate-column"
  | "sort-asc"
  | "sort-desc"
  | "align-left"
  | "align-center"
  | "align-right";

/** What sorting needs to read formula results the way the table shows them. */
export interface TableEditOptions {
  locale?: CalcLocale;
  ctx?: TableContext;
}

export { tableCellRanges };

/** The table under `position`: its lines, the cell (line, column) and that cell's text span. */
export function tableAt(
  doc: string,
  position: number,
): {
  lines: string[];
  rows: string[];
  first: number;
  last: number;
  row: number;
  col: number;
  cellFrom: number;
  cellTo: number;
} | null {
  const lines = doc.split("\n");
  let start = 0;
  let row = -1;
  for (let i = 0; i < lines.length; i++) {
    if (position >= start && position <= start + lines[i].length) {
      row = i;
      break;
    }
    start += lines[i].length + 1;
  }
  if (row < 0 || !isTableLine(lines[row])) return null;
  let first = row;
  let last = row;
  while (first > 0 && isTableLine(lines[first - 1])) first--;
  while (last + 1 < lines.length && isTableLine(lines[last + 1])) last++;
  const ranges = tableCellRanges(lines[row]);
  const local = position - start;
  let col = ranges.findIndex(([, b]) => local <= b);
  if (col < 0) col = Math.max(0, ranges.length - 1);
  const [a, b] = ranges[col] ?? [0, 0];
  return {
    lines,
    rows: lines.slice(first, last + 1),
    first,
    last,
    row,
    col,
    cellFrom: start + a,
    cellTo: start + b,
  };
}

const isDelimiterLine = isDelimiterRow;

/**
 * Rewrites the formulas of a table's lines for a row/column that is about to be inserted or
 * deleted (see `shiftFormula`), so they keep pointing at the same cells.
 */
function shiftTableFormulas(table: string[], sep: number, change: StructureChange): void {
  table.forEach((line, i) => {
    if (i === sep || !line.includes("=")) return;
    const row = sep >= 0 && i > sep ? i - 1 : i;
    const ranges = tableCellRanges(line);
    let out = line;
    for (let col = ranges.length - 1; col >= 0; col--) {
      const [a, b] = ranges[col];
      const cell = line.slice(a, b);
      if (!isFormula(cell)) continue;
      const shifted = shiftFormula(cell.trim(), change, { row, col });
      if (shifted !== cell.trim()) out = out.slice(0, a) + ` ${shifted} ` + out.slice(b);
    }
    table[i] = out;
  });
}

/** The table under `position` with the cell the caret is in; `null` outside a table. */
function locateTable(doc: string, position: number) {
  const lines = doc.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const row = starts.findIndex(
    (start, i) => position >= start && position <= start + lines[i].length,
  );
  if (row < 0 || !isTableLine(lines[row])) return null;
  let first = row;
  let last = row;
  while (first > 0 && isTableLine(lines[first - 1])) first--;
  while (last + 1 < lines.length && isTableLine(lines[last + 1])) last++;
  const table = lines.slice(first, last + 1);
  const sep = table.findIndex(isDelimiterLine);
  const width = Math.max(1, ...table.map((line) => tableCellRanges(line).length));
  const local = position - starts[row];
  const ranges = tableCellRanges(lines[row]);
  let col = ranges.findIndex(([, b]) => local <= b);
  if (col < 0) col = Math.max(0, ranges.length - 1);
  // The delimiter row stands for the header in every operation.
  let cursor = row - first;
  if (cursor === sep) cursor = 0;
  return { lines, starts, first, last, table, sep, width, cursor, col };
}

const cellValues = (line: string) => tableCellRanges(line).map(([a, b]) => line.slice(a, b));
const joinCells = (values: string[]) => `|${values.join("|")}|`;

/** The new note and caret once the table's lines are replaced, the caret in (row, col). */
function finishTableEdit(
  at: NonNullable<ReturnType<typeof locateTable>>,
  table: string[],
  caretRow: number,
  caretCol: number,
): MarkdownEdit {
  const { lines, starts, first, last } = at;
  const out = lines.slice();
  out.splice(first, last - first + 1, ...table);
  const result = out.join("\n");
  let caretLine = starts[first];
  for (let i = 0; i < caretRow; i++) caretLine += table[i].length + 1;
  const target = tableCellRanges(table[caretRow])[caretCol];
  const caret = Math.min(result.length, caretLine + (target ? target[0] + 1 : 1));
  return { doc: result, anchor: caret, head: caret };
}

/**
 * Puts the table's rows (`axis` "row", header included, delimiter excluded) or columns in a new
 * order: `newIndex[old]` is where each one goes. Formulas follow the cells they point at.
 */
function reorderTable(
  table: string[],
  sep: number,
  width: number,
  axis: "row" | "col",
  newIndex: number[],
): string[] {
  const remap = (line: string) => {
    if (!line.includes("=")) return line;
    const values = cellValues(line).map((v) =>
      isFormula(v) ? ` ${remapFormula(v.trim(), axis, newIndex)} ` : v,
    );
    return joinCells(values);
  };
  if (axis === "row") {
    const data = table.filter((_, i) => i !== sep).map(remap);
    const sorted: string[] = new Array(data.length);
    data.forEach((line, old) => (sorted[newIndex[old]] = line));
    if (sep >= 0) sorted.splice(sep, 0, table[sep]);
    return sorted;
  }
  return table.map((line, i) => {
    const values = cellValues(i === sep ? line : remap(line));
    while (values.length < width) values.push(i === sep ? " --- " : "  ");
    const moved: string[] = new Array(values.length);
    values.forEach((v, old) => (moved[newIndex[old] ?? old] = v));
    return joinCells(moved);
  });
}

/** `newIndex` for taking item `from` out of `count` and putting it back at index `to`. */
function moveOrder(count: number, from: number, to: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const newIndex: number[] = new Array(count);
  order.forEach((old, i) => (newIndex[old] = i));
  return newIndex;
}

/**
 * Drags a row or a column of the table under `position` (the one the position is in) to index
 * `to` of the table: rows count from the header (0), columns from the first one (0).
 * Formulas keep pointing at the same cells. `null` when nothing would move.
 */
export function moveMarkdownTableLine(
  doc: string,
  position: number,
  axis: "row" | "col",
  to: number,
): MarkdownEdit | null {
  const at = locateTable(doc, position);
  if (!at) return null;
  const { table, sep, width, cursor, col } = at;
  const gridRow = (line: number) => (sep >= 0 && line > sep ? line - 1 : line);
  const tableLine = (row: number) => (sep >= 0 && row >= sep ? row + 1 : row);
  if (axis === "row") {
    const rows = table.length - (sep >= 0 ? 1 : 0);
    const from = gridRow(cursor);
    const target = Math.max(0, Math.min(rows - 1, to));
    if (target === from) return null;
    const next = reorderTable(table, sep, width, "row", moveOrder(rows, from, target));
    return finishTableEdit(at, next, tableLine(target), col);
  }
  const target = Math.max(0, Math.min(width - 1, to));
  if (target === col) return null;
  const next = reorderTable(table, sep, width, "col", moveOrder(width, col, target));
  return finishTableEdit(at, next, cursor, target);
}

/**
 * Adds, removes, moves, duplicates, sorts or aligns a row/column of the table under `position`,
 * like a word processor: "add-row" goes below the current row (below the header when on it),
 * "add-column" to the right of the current column, and the caret lands in a cell of the result.
 * Deleting the header row promotes the first body row. Sorting orders the body rows by the
 * current column, formula results included, and keeps the header on top. Formulas keep
 * pointing at the same cells. `null` when `position` isn't in a table or nothing can change.
 */
export function editMarkdownTable(
  doc: string,
  position: number,
  operation: MarkdownTableOperation,
  options: TableEditOptions = {},
): MarkdownEdit | null {
  const at = locateTable(doc, position);
  if (!at) return null;
  const { lines, starts, first, last, sep, width, cursor, col } = at;
  const table = at.table.slice();
  const bodyStart = sep >= 0 ? sep + 1 : 1;
  const rows = table.length - (sep >= 0 ? 1 : 0);
  let caretRow = cursor;
  let caretCol = col;
  const blankRow = () => joinCells(Array.from({ length: width }, () => "  "));

  const gridRow = (line: number) => (sep >= 0 && line > sep ? line - 1 : line);
  switch (operation) {
    case "add-row":
    case "add-row-above": {
      const above = operation === "add-row-above";
      if (above && cursor === 0) return null; // nothing goes above the header
      const at = above ? cursor : cursor < bodyStart ? bodyStart : cursor + 1;
      shiftTableFormulas(table, sep, { axis: "row", at: gridRow(at), delta: 1 });
      table.splice(at, 0, blankRow());
      caretRow = at;
      break;
    }
    case "add-column":
    case "add-column-left": {
      const at = operation === "add-column" ? col + 1 : col;
      shiftTableFormulas(table, sep, { axis: "col", at, delta: 1 });
      table.forEach((line, i) => {
        const values = cellValues(line);
        while (values.length < width) values.push(i === sep ? " --- " : "  ");
        values.splice(at, 0, i === sep ? " --- " : "  ");
        table[i] = joinCells(values);
      });
      caretCol = at;
      break;
    }
    case "delete-row": {
      if (table.length <= bodyStart) return null; // only the header is left
      shiftTableFormulas(table, sep, { axis: "row", at: gridRow(cursor), delta: -1 });
      if (cursor === 0) {
        // Deleting the header: the first body row takes its place.
        table[0] = table[bodyStart];
        table.splice(bodyStart, 1);
      } else {
        table.splice(cursor, 1);
        caretRow = cursor < table.length ? cursor : table.length - 1;
        if (caretRow === sep) caretRow = 0;
      }
      break;
    }
    case "delete-column": {
      if (width <= 1) return null;
      shiftTableFormulas(table, sep, { axis: "col", at: col, delta: -1 });
      table.forEach((line, i) => {
        const values = cellValues(line);
        if (col < values.length) values.splice(col, 1);
        table[i] = joinCells(values);
      });
      caretCol = Math.min(col, width - 2);
      break;
    }
    case "delete-table": {
      const out = lines.slice();
      out.splice(first, last - first + 1);
      const result = out.join("\n");
      const caret = Math.min(result.length, starts[first]);
      return { doc: result, anchor: caret, head: caret };
    }
    case "move-row-up":
    case "move-row-down": {
      const to = gridRow(cursor) + (operation === "move-row-up" ? -1 : 1);
      if (to < 0 || to >= rows) return null;
      return moveMarkdownTableLine(doc, position, "row", to);
    }
    case "move-column-left":
    case "move-column-right": {
      const to = col + (operation === "move-column-left" ? -1 : 1);
      if (to < 0 || to >= width) return null;
      return moveMarkdownTableLine(doc, position, "col", to);
    }
    case "duplicate-row": {
      const at = cursor < bodyStart ? bodyStart : cursor + 1;
      shiftTableFormulas(table, sep, { axis: "row", at: gridRow(at), delta: 1 });
      // The copy's formulas point at its own row, as a spreadsheet pastes them.
      const by = gridRow(at) - gridRow(cursor);
      const copy = cellValues(table[cursor]).map((v) =>
        isFormula(v) ? ` ${offsetFormula(v.trim(), "row", by)} ` : v,
      );
      while (copy.length < width) copy.push("  ");
      table.splice(at, 0, joinCells(copy));
      caretRow = at;
      break;
    }
    case "duplicate-column": {
      shiftTableFormulas(table, sep, { axis: "col", at: col + 1, delta: 1 });
      table.forEach((line, i) => {
        const values = cellValues(line);
        while (values.length < width) values.push(i === sep ? " --- " : "  ");
        const v = values[col];
        values.splice(
          col + 1,
          0,
          isFormula(v) && i !== sep ? ` ${offsetFormula(v.trim(), "col", 1)} ` : v,
        );
        table[i] = joinCells(values);
      });
      caretCol = col + 1;
      break;
    }
    case "sort-asc":
    case "sort-desc": {
      if (rows < 3) return null; // header and one row: nothing to order
      const grid = tableGrid(table);
      const locale = options.locale ?? "es";
      const results = evaluateTable(grid, locale, options.ctx);
      const body = Array.from({ length: rows - 1 }, (_, i) => i + 1);
      const desc = operation === "sort-desc";
      const sorted = body
        .slice()
        .sort(
          (a, b) =>
            compareCellValues(
              results[a]?.[col]?.value ?? { kind: "empty" },
              results[b]?.[col]?.value ?? { kind: "empty" },
              desc,
              locale,
            ) || a - b,
        );
      if (sorted.every((old, i) => old === body[i])) return null;
      const newIndex = [0];
      sorted.forEach((old, i) => (newIndex[old] = i + 1));
      const next = reorderTable(table, sep, width, "row", newIndex);
      const caretGrid = newIndex[gridRow(cursor)];
      return finishTableEdit(
        at,
        next,
        sep >= 0 && caretGrid >= sep ? caretGrid + 1 : caretGrid,
        col,
      );
    }
    case "align-left":
    case "align-center":
    case "align-right": {
      if (sep < 0) return null;
      const values = cellValues(table[sep]);
      while (values.length < width) values.push(" --- ");
      const want = operation.slice("align-".length);
      // Choosing the alignment a column already has takes it off again.
      const next =
        tableColumnAlign(table[sep], col) === want
          ? " --- "
          : want === "left"
            ? " :--- "
            : want === "center"
              ? " :---: "
              : " ---: ";
      values[col] = next;
      table[sep] = joinCells(values);
      break;
    }
  }
  return finishTableEdit(at, table, caretRow, caretCol);
}

/** "left", "center", "right" or null for column `col`, from the `| :--- | ---: |` row. */
export function tableColumnAlign(
  delimiter: string,
  col: number,
): "left" | "center" | "right" | null {
  const range = tableCellRanges(delimiter)[col];
  if (!range) return null;
  const d = delimiter.slice(range[0], range[1]).trim();
  const left = d.startsWith(":");
  const right = d.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

/**
 * The text without its Markdown marks, line by line ("Paste as plain text"). Numbered lists,
 * tables and `_` stay: outside Markdown they are ordinary text (`snake_case`, `1. `).
 */
export function stripMarkdown(md: string): string {
  let fenced = false;
  const out: string[] = [];
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      out.push(line);
      continue;
    }
    out.push(
      line
        .replace(/^(\s*)(?:>\s?)+(?:\[![^\]]+\][+-]?\s*)?/, "$1")
        .replace(/^(\s*)(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?)/, "$1")
        .replace(/!?\[\[(?:[^\]|]*\|)?([^\]|]+)\]\]/g, "$1")
        .replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, "$1")
        .replace(/(\*\*|~~|==)(?=\S)(.+?)(?<=\S)\1/g, "$2")
        .replace(/(?<![*\w])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![*\w])/g, "$1")
        .replace(/`([^`]+)`/g, "$1"),
    );
  }
  return out.join("\n");
}
