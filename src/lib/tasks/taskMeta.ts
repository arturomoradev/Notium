// Due dates and reminders of Markdown tasks, stored in the task line itself so they travel with
// the note through sync, other apps and plain text editors:
//
//   - [ ] Pay rent 📅 2026-12-10 14:30 ⏰ 2026-12-10 09:00
//
// `📅 date [time]` is the due date (the Obsidian Tasks signifier, with an optional time) and
// `⏰ date time` the reminder (the obsidian-reminder emoji format). Any other Markdown viewer
// just shows the emoji and the dates as text. Pure module: no DOM, tested in tools/tasks.test.mjs.

export interface TaskMeta {
  /** Due date, `YYYY-MM-DD`. */
  due: string | null;
  /** Optional due time, `HH:mm` (only with a due date). */
  dueTime: string | null;
  /** Reminder, `YYYY-MM-DD HH:mm` in local time. */
  remind: string | null;
}

export interface MetaToken {
  kind: "due" | "remind";
  /** Offsets in the line text; the token starts at its emoji. */
  from: number;
  to: number;
}

export interface ParsedTask {
  indent: string;
  checked: boolean;
  /** Length of `- [ ] ` (with indent): where the task text starts. */
  prefixLen: number;
  /** Offset of the `x`/space inside the brackets. */
  checkOffset: number;
  /** Task text without the date tokens, single spaced. */
  text: string;
  meta: TaskMeta;
  tokens: MetaToken[];
}

export const EMPTY_META: TaskMeta = { due: null, dueTime: null, remind: null };

const TASK_RE = /^(\s*)[-*+] \[([ xX])\][ \t]+/;
const DUE_RE = /📅️?[ \t]*(\d{4}-\d{2}-\d{2})(?:[ \t]+(\d{1,2}:\d{2})(?![\d:]))?/gu;
const REMIND_RE = /⏰️?[ \t]*(\d{4}-\d{2}-\d{2})(?:[ \t]+(\d{1,2}:\d{2})(?![\d:]))?/gu;
/** A reminder written with a date only fires at this time. */
export const DEFAULT_REMIND_TIME = "09:00";

const pad = (n: number): string => String(n).padStart(2, "0");

function validDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function normTime(s: string | undefined): string | null {
  if (!s) return null;
  const [h, m] = s.split(":").map(Number);
  return h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : null;
}

/** True when the line is a Markdown task (`- [ ] …`, also `*` and `+` bullets). */
export function isTaskLine(line: string): boolean {
  return TASK_RE.test(line);
}

export function parseTaskLine(line: string): ParsedTask | null {
  const m = TASK_RE.exec(line);
  if (!m) return null;
  const prefixLen = m[0].length;
  const meta: TaskMeta = { ...EMPTY_META };
  const tokens: MetaToken[] = [];
  const body = line.slice(prefixLen);
  for (const [re, kind] of [
    [DUE_RE, "due"],
    [REMIND_RE, "remind"],
  ] as const) {
    re.lastIndex = 0;
    let t: RegExpExecArray | null;
    while ((t = re.exec(body))) {
      if (!validDate(t[1])) continue;
      // The first valid token of each kind wins; later duplicates still count as tokens so they
      // get hidden and replaced on the next edit.
      if (kind === "due" && meta.due === null) {
        meta.due = t[1];
        meta.dueTime = normTime(t[2]);
      } else if (kind === "remind" && meta.remind === null) {
        meta.remind = `${t[1]} ${normTime(t[2]) ?? DEFAULT_REMIND_TIME}`;
      }
      tokens.push({ kind, from: prefixLen + t.index, to: prefixLen + t.index + t[0].length });
    }
  }
  tokens.sort((a, b) => a.from - b.from);
  let text = "";
  let at = prefixLen;
  for (const tk of tokens) {
    text += line.slice(at, tk.from);
    at = tk.to;
  }
  text += line.slice(at);
  return {
    indent: m[1],
    checked: m[2] !== " ",
    prefixLen,
    checkOffset: m[1].length + 3,
    text: text.replace(/\s+/g, " ").trim(),
    meta,
    tokens,
  };
}

/** The tokens for `meta`, as written at the end of the line (empty when there is nothing). */
export function formatMeta(meta: TaskMeta): string {
  const parts: string[] = [];
  if (meta.due) parts.push(`📅 ${meta.due}${meta.dueTime ? ` ${meta.dueTime}` : ""}`);
  if (meta.remind) parts.push(`⏰ ${meta.remind}`);
  return parts.join(" ");
}

/** Replaces the line's due date and reminder; other text stays as written. */
export function setTaskMeta(line: string, meta: TaskMeta): string {
  const p = parseTaskLine(line);
  if (!p) return line;
  let out = "";
  let at = 0;
  for (const tk of p.tokens) {
    // Drop the spaces before each token together with it.
    out += line.slice(at, tk.from).replace(/[ \t]+$/, "");
    at = tk.to;
  }
  out += line.slice(at);
  out = out.replace(/[ \t]+$/, "");
  const tail = formatMeta(meta);
  return tail ? `${out} ${tail}` : out;
}

/** Ticks or unticks the line's checkbox. */
export function setTaskChecked(line: string, checked: boolean): string {
  const p = parseTaskLine(line);
  if (!p) return line;
  const at = p.checkOffset;
  return line.slice(0, at) + (checked ? "x" : " ") + line.slice(at + 1);
}

export interface ExtractedTask extends ParsedTask {
  /** 0-based line index in the note content. */
  line: number;
  raw: string;
}

/** Every task of a note, skipping the YAML frontmatter and fenced code blocks. */
export function extractTasks(content: string): ExtractedTask[] {
  const lines = content.split(/\r?\n/);
  const out: ExtractedTask[] = [];
  let i = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) i = end + 1;
  }
  let fence: string | null = null;
  for (; i < lines.length; i++) {
    const raw = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const p = parseTaskLine(raw);
    if (p) out.push({ ...p, line: i, raw });
  }
  return out;
}

/**
 * Where a task line is now: at `index` when unchanged there, otherwise the nearest line with the
 * same text (lines above it were added or removed). -1 when the line was edited or deleted.
 */
export function locateLine(lines: string[], index: number, raw: string): number {
  if (lines[index] === raw) return index;
  let best = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === raw && (best < 0 || Math.abs(i - index) < Math.abs(best - index))) best = i;
  }
  return best;
}

// ---------- Dates ----------

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toTimeStr(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local `Date` for `YYYY-MM-DD` and optional `HH:mm`. */
export function localDate(date: string, time?: string | null): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time ?? "00:00").split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

/** When the reminder fires, or null. */
export function remindAt(meta: TaskMeta): Date | null {
  if (!meta.remind) return null;
  const [d, t] = meta.remind.split(" ");
  return localDate(d, t);
}

/** Moment the task becomes overdue: its time, or the end of its day when it has none. */
export function dueAt(meta: TaskMeta): Date | null {
  if (!meta.due) return null;
  if (meta.dueTime) return localDate(meta.due, meta.dueTime);
  const end = localDate(meta.due);
  end.setDate(end.getDate() + 1);
  return end;
}

export function isOverdue(meta: TaskMeta, now: Date = new Date()): boolean {
  const at = dueAt(meta);
  return at !== null && at.getTime() <= now.getTime();
}

/** Whole days from today to `date` (0 today, 1 tomorrow, -1 yesterday). */
export function daysFromToday(date: string, now: Date = new Date()): number {
  const today = localDate(toDateStr(now));
  return Math.round((localDate(date).getTime() - today.getTime()) / 86_400_000);
}

/**
 * Short date for chips and lists: "Hoy", "Mañana", "Ayer", a weekday within the week,
 * otherwise "10 dic" (with the year when it is not this year).
 */
export function formatShortDate(
  date: string,
  lang: string,
  words: { today: string; tomorrow: string; yesterday: string },
  now: Date = new Date(),
): string {
  const days = daysFromToday(date, now);
  if (days === 0) return words.today;
  if (days === 1) return words.tomorrow;
  if (days === -1) return words.yesterday;
  const d = localDate(date);
  if (days > 1 && days < 7) return d.toLocaleDateString(lang, { weekday: "long" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(lang, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

// ---------- Moving tasks ----------

const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;

/** End (exclusive) of the block that starts at `i`: the line and its more-indented children. */
export function taskBlockEnd(lines: string[], i: number): number {
  const ind = indentOf(lines[i] ?? "");
  let j = i + 1;
  while (j < lines.length && lines[j].trim() !== "" && indentOf(lines[j]) > ind) j++;
  return j;
}

/**
 * Moves the task at `from` (with its subtasks) before line `to`, or after it (and its own
 * subtasks) when `after`. Never moves into the YAML frontmatter. Null when nothing would change.
 */
export function moveTaskBlock(
  lines: string[],
  from: number,
  to: number,
  after: boolean,
): string[] | null {
  if (from < 0 || from >= lines.length || to < 0 || to >= lines.length) return null;
  const end = taskBlockEnd(lines, from);
  let dest = after ? taskBlockEnd(lines, to) : to;
  if (lines[0] === "---") {
    const fm = lines.indexOf("---", 1);
    if (fm > 0) dest = Math.max(dest, fm + 1);
  }
  if (dest >= from && dest <= end) return null;
  const block = lines.slice(from, end);
  const rest = [...lines.slice(0, from), ...lines.slice(end)];
  if (dest > from) dest -= end - from;
  rest.splice(dest, 0, ...block);
  return rest;
}
