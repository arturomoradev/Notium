import {
  isDelimiterRow,
  isFormula,
  isTableLine,
  shiftFormula,
  tableCellRanges,
  type StructureChange,
} from "./calc/tableCalc.ts";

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
  const text = `${marker}${selected}${marker}`;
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
  "add-row" | "add-column" | "delete-row" | "delete-column" | "delete-table";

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

/**
 * Adds or removes a row/column of the table under `position`, like a word processor:
 * the new row goes below the current one (below the header when on it), the new column to the
 * right of the current one, and the caret lands in a cell of the result. Deleting the header row
 * promotes the first body row. `null` when `position` isn't in a table or nothing can change.
 */
export function editMarkdownTable(
  doc: string,
  position: number,
  operation: MarkdownTableOperation,
): MarkdownEdit | null {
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
  const cells = (line: string) => tableCellRanges(line).map(([a, b]) => line.slice(a, b));
  const join = (values: string[]) => `|${values.join("|")}|`;
  const sep = table.findIndex(isDelimiterLine);
  const width = Math.max(1, ...table.map((line) => tableCellRanges(line).length));
  const local = position - starts[row];
  const ranges = tableCellRanges(lines[row]);
  let col = ranges.findIndex(([, b]) => local <= b);
  if (col < 0) col = Math.max(0, ranges.length - 1);
  // The delimiter row stands for the header in every operation.
  let cursor = row - first;
  if (cursor === sep) cursor = 0;
  const bodyStart = sep >= 0 ? sep + 1 : 1;
  let caretRow = cursor;
  let caretCol = col;

  const gridRow = (line: number) => (sep >= 0 && line > sep ? line - 1 : line);
  if (operation === "add-row") {
    const at = cursor < bodyStart ? bodyStart : cursor + 1;
    shiftTableFormulas(table, sep, { axis: "row", at: gridRow(at), delta: 1 });
    table.splice(at, 0, join(Array.from({ length: width }, () => "  ")));
    caretRow = at;
  } else if (operation === "add-column") {
    shiftTableFormulas(table, sep, { axis: "col", at: col + 1, delta: 1 });
    table.forEach((line, i) => {
      const values = cells(line);
      while (values.length < width) values.push(i === sep ? " --- " : "  ");
      values.splice(col + 1, 0, i === sep ? " --- " : "  ");
      table[i] = join(values);
    });
    caretCol = col + 1;
  } else if (operation === "delete-row") {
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
  } else if (operation === "delete-column") {
    if (width <= 1) return null;
    shiftTableFormulas(table, sep, { axis: "col", at: col, delta: -1 });
    table.forEach((line, i) => {
      const values = cells(line);
      if (col < values.length) values.splice(col, 1);
      table[i] = join(values);
    });
    caretCol = Math.min(col, width - 2);
  } else {
    lines.splice(first, last - first + 1);
    const result = lines.join("\n");
    const at = Math.min(result.length, starts[first]);
    return { doc: result, anchor: at, head: at };
  }

  lines.splice(first, last - first + 1, ...table);
  const result = lines.join("\n");
  let caretLine = starts[first];
  for (let i = 0; i < caretRow; i++) caretLine += table[i].length + 1;
  const target = tableCellRanges(table[caretRow])[caretCol];
  const caret = caretLine + (target ? target[0] + 1 : 1);
  const at = Math.min(result.length, caret);
  return { doc: result, anchor: at, head: at };
}
