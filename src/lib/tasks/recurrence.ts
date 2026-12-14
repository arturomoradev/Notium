// Recurring tasks: the `🔁 every …` rule of a task line, in the Obsidian Tasks wording so notes
// stay compatible with it:
//
//   - [ ] Pay rent 🔁 every month on the 1st 📅 2027-01-01 ⏰ 2027-01-01 09:00
//
// Supported: every [N] day(s) / week(s) / month(s) / year(s), every weekday, every week on
// Monday, Thursday, every Monday and Thursday, every month on the 15th / on the last, and the
// `when done` suffix (count from the day the task is completed instead of its due date).
// Pure module: no DOM, tested in tools/tasks.test.mjs.

export type RecurUnit = "day" | "week" | "month" | "year";

export interface Recurrence {
  /** Every `every` units (1 or more). */
  every: number;
  unit: RecurUnit;
  /** Weeks only: days it falls on, 0 = Sunday … 6 = Saturday, sorted. Empty = the same weekday. */
  weekdays: number[];
  /** Months only: day of the month (1-31), -1 for the last day, null = the same day. */
  monthDay: number | null;
  /** Count from the completion day instead of the due date. */
  whenDone: boolean;
}

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WORKDAYS = [1, 2, 3, 4, 5];
const MAX_EVERY = 999;

function dayIndex(word: string): number {
  const w = word.toLowerCase();
  return w.length < 3 ? -1 : DAY_NAMES.findIndex((d) => d.startsWith(w));
}

const sorted = (xs: number[]): number[] => [...new Set(xs)].sort((a, b) => a - b);

/** Parses an Obsidian Tasks rule (`every 2 weeks on Monday when done`); null when unknown. */
export function parseRecurrence(input: string): Recurrence | null {
  let s = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ");
  let whenDone = false;
  if (s.endsWith(" when done")) {
    whenDone = true;
    s = s.slice(0, -" when done".length).trim();
  }
  const m = /^every (.+)$/.exec(s);
  if (!m) return null;
  let rest = m[1];
  const base = { weekdays: [] as number[], monthDay: null as number | null, whenDone };

  if (rest === "weekday" || rest === "weekdays") {
    return { ...base, every: 1, unit: "week", weekdays: [...WORKDAYS] };
  }

  let every = 1;
  const n = /^(\d+|other) (.+)$/.exec(rest);
  if (n) {
    every = n[1] === "other" ? 2 : Number(n[1]);
    rest = n[2];
    if (!Number.isInteger(every) || every < 1 || every > MAX_EVERY) return null;
  }

  const u = /^(day|week|month|year)s?(?: on (.+))?$/.exec(rest);
  if (u) {
    const unit = u[1] as RecurUnit;
    const on = u[2];
    if (!on) return { ...base, every, unit };
    if (unit === "week") {
      const days = parseDays(on);
      return days ? { ...base, every, unit, weekdays: days } : null;
    }
    if (unit === "month") {
      const d = parseMonthDay(on);
      return d === null ? null : { ...base, every, unit, monthDay: d };
    }
    return null;
  }

  // "every monday", "every monday and thursday", "every 2 mondays" is not a thing.
  if (every === 1) {
    const days = parseDays(rest);
    if (days) return { ...base, every: 1, unit: "week", weekdays: days };
  }
  return null;
}

function parseDays(s: string): number[] | null {
  const words = s.split(/, (?:and )?|,| and /).map((w) => w.trim().replace(/s$/, ""));
  if (!words.length) return null;
  const out: number[] = [];
  for (const w of words) {
    const i = dayIndex(w);
    if (i < 0) return null;
    out.push(i);
  }
  return sorted(out);
}

function parseMonthDay(s: string): number | null {
  const t = s.replace(/^the /, "");
  if (t === "last" || t === "last day") return -1;
  const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(t);
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 1 && d <= 31 ? d : null;
}

function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** The rule as written in the file, in Obsidian Tasks' canonical English. */
export function formatRecurrence(r: Recurrence): string {
  let out: string;
  if (r.unit === "week" && r.every === 1 && r.weekdays.join() === WORKDAYS.join()) {
    out = "every weekday";
  } else {
    out = r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`;
    if (r.unit === "week" && r.weekdays.length) {
      out += ` on ${r.weekdays.map((d) => cap(DAY_NAMES[d])).join(", ")}`;
    } else if (r.unit === "month" && r.monthDay !== null) {
      out += r.monthDay === -1 ? " on the last" : ` on the ${ordinal(r.monthDay)}`;
    }
  }
  return r.whenDone ? `${out} when done` : out;
}

// ---------- Human readable ----------

const WORDS = {
  es: {
    every: { day: "Cada día", week: "Cada semana", month: "Cada mes", year: "Cada año" },
    everyN: {
      day: "Cada {n} días",
      week: "Cada {n} semanas",
      month: "Cada {n} meses",
      year: "Cada {n} años",
    },
    weekday: "Días laborables",
    on: "los",
    and: "y",
    monthDay: "el día {n}",
    lastDay: "el último día",
    whenDone: "tras completarla",
  },
  en: {
    every: { day: "Every day", week: "Every week", month: "Every month", year: "Every year" },
    everyN: {
      day: "Every {n} days",
      week: "Every {n} weeks",
      month: "Every {n} months",
      year: "Every {n} years",
    },
    weekday: "Every weekday",
    on: "on",
    and: "and",
    monthDay: "on the {n}",
    lastDay: "on the last day",
    whenDone: "when done",
  },
} as const;

/** Weekday names, Sunday first, in `lang`. */
export function weekdayNames(lang: string, style: "long" | "short" = "long"): string[] {
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) =>
    new Date(2023, 0, 1 + i).toLocaleDateString(lang, { weekday: style }),
  );
}

function list(items: string[], and: string): string {
  return items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`;
}

/** "Cada semana, los lunes y jueves", "Every 2 months, on the 15th when done". */
export function describeRecurrence(r: Recurrence, lang: string): string {
  const w = lang.startsWith("es") ? WORDS.es : WORDS.en;
  let out: string;
  if (r.unit === "week" && r.every === 1 && r.weekdays.join() === WORKDAYS.join()) {
    out = w.weekday;
  } else {
    out = r.every === 1 ? w.every[r.unit] : w.everyN[r.unit].replace("{n}", String(r.every));
    if (r.unit === "week" && r.weekdays.length) {
      const names = weekdayNames(lang);
      // Monday first, as calendars here show them.
      const days = [...r.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const shown = days.map((d) =>
        lang.startsWith("es") ? `${names[d]}${names[d].endsWith("s") ? "" : "s"}` : names[d],
      );
      out += `, ${w.on} ${list(shown, w.and)}`;
    } else if (r.unit === "month" && r.monthDay !== null) {
      out +=
        r.monthDay === -1
          ? `, ${w.lastDay}`
          : `, ${w.monthDay.replace("{n}", lang.startsWith("es") ? String(r.monthDay) : ordinal(r.monthDay))}`;
    }
  }
  return r.whenDone ? `${out} ${w.whenDone}` : out;
}

// ---------- Next date ----------

function ymd(s: string): [number, number, number] {
  const [y, m, d] = s.split("-").map(Number);
  return [y, m - 1, d];
}

function str(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(y, m + 1, 0).getDate();
}

/** Day `day` (or the last one, -1) of month `m`, clamped to the month's length (31 → 30, 28…). */
function dayOfMonth(y: number, m: number, day: number): Date {
  const first = new Date(y, m, 1);
  const len = daysInMonth(first.getFullYear(), first.getMonth());
  return new Date(first.getFullYear(), first.getMonth(), day === -1 ? len : Math.min(day, len));
}

/** Monday-based week number of a date, for "every N weeks on …". */
function weekStart(d: Date): number {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return Math.round(s.getTime() / 86_400_000);
}

/** The first occurrence of `r` strictly after `from` (`YYYY-MM-DD`). */
export function nextOccurrence(r: Recurrence, from: string): string {
  const [y, m, d] = ymd(from);
  const base = new Date(y, m, d);
  const n = Math.max(1, r.every);
  switch (r.unit) {
    case "day":
      return str(new Date(y, m, d + n));
    case "week": {
      if (!r.weekdays.length) return str(new Date(y, m, d + 7 * n));
      const w0 = weekStart(base);
      for (let i = 1; i <= 7 * n + 7; i++) {
        const c = new Date(y, m, d + i);
        const weeks = Math.round((weekStart(c) - w0) / 7);
        if (r.weekdays.includes(c.getDay()) && weeks % n === 0) return str(c);
      }
      return str(new Date(y, m, d + 7 * n));
    }
    case "month": {
      const want = r.monthDay ?? d;
      // Same month when its day is still ahead (rule "on the 15th" from the 3rd); otherwise
      // `n` months later, clamped to that month's length.
      if (r.monthDay !== null) {
        const same = dayOfMonth(y, m, want);
        if (same.getTime() > base.getTime()) return str(same);
      }
      return str(dayOfMonth(y, m + n, want));
    }
    case "year": {
      const len = daysInMonth(y + n, m);
      return str(new Date(y + n, m, Math.min(d, len)));
    }
  }
}

/** Whole days from `a` to `b` (both `YYYY-MM-DD`). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = ymd(a);
  const [by, bm, bd] = ymd(b);
  return Math.round((new Date(by, bm, bd).getTime() - new Date(ay, am, ad).getTime()) / 86_400_000);
}

/** `date` moved by `days`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = ymd(date);
  return str(new Date(y, m, d + days));
}
