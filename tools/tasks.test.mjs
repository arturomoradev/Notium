import test from "node:test";
import assert from "node:assert/strict";
import {
  daysFromToday,
  dueAt,
  extractTasks,
  isOverdue,
  locateLine,
  parseTaskLine,
  remindAt,
  setTaskChecked,
  setTaskMeta,
} from "../src/lib/tasks/taskMeta.ts";

test("parses due date, time and reminder from a task line", () => {
  const p = parseTaskLine("- [ ] Pagar alquiler 📅 2026-12-10 14:30 ⏰ 2026-12-10 09:00");
  assert.equal(p.checked, false);
  assert.equal(p.text, "Pagar alquiler");
  assert.deepEqual(p.meta, {
    due: "2026-12-10",
    dueTime: "14:30",
    remind: "2026-12-10 09:00",
    repeat: null,
  });
  assert.equal(p.tokens.length, 2);
});

test("plain tasks and non-tasks", () => {
  const p = parseTaskLine("  - [x] Hecho");
  assert.equal(p.checked, true);
  assert.equal(p.indent, "  ");
  assert.deepEqual(p.meta, { due: null, dueTime: null, remind: null, repeat: null });
  assert.equal(parseTaskLine("- Nada"), null);
  assert.equal(parseTaskLine("Texto 📅 2026-12-10"), null);
});

test("invalid dates are left as text; a reminder without time defaults to 09:00", () => {
  const p = parseTaskLine("- [ ] A 📅 2026-02-30 ⏰ 2026-12-01");
  assert.equal(p.meta.due, null);
  assert.equal(p.meta.remind, "2026-12-01 09:00");
  assert.match(p.text, /2026-02-30/);
});

test("setTaskMeta replaces old tokens and appends new ones at the end", () => {
  const line = "- [ ] Comprar 📅 2026-01-01 pan ⏰ 2026-01-01 08:00";
  const out = setTaskMeta(line, {
    due: "2026-12-24",
    dueTime: null,
    remind: "2026-12-23 18:00",
    repeat: null,
  });
  assert.equal(out, "- [ ] Comprar pan 📅 2026-12-24 ⏰ 2026-12-23 18:00");
  assert.equal(
    setTaskMeta(out, { due: null, dueTime: null, remind: null, repeat: null }),
    "- [ ] Comprar pan",
  );
  // Round trip.
  assert.deepEqual(parseTaskLine(out).meta, {
    due: "2026-12-24",
    dueTime: null,
    remind: "2026-12-23 18:00",
    repeat: null,
  });
});

test("setTaskChecked only touches the checkbox", () => {
  assert.equal(setTaskChecked("  - [ ] A 📅 2026-12-10", true), "  - [x] A 📅 2026-12-10");
  assert.equal(setTaskChecked("- [X] A", false), "- [ ] A");
});

test("extractTasks skips frontmatter and fenced code", () => {
  const content = [
    "---",
    "notium_kind: checklist",
    "---",
    "- [ ] Uno",
    "```",
    "- [ ] En código",
    "```",
    "* [x] Dos",
  ].join("\n");
  const tasks = extractTasks(content);
  assert.deepEqual(
    tasks.map((t) => [t.line, t.text, t.checked]),
    [
      [3, "Uno", false],
      [7, "Dos", true],
    ],
  );
});

test("locateLine follows a task that moved", () => {
  const lines = ["a", "- [ ] X", "b", "- [ ] X"];
  assert.equal(locateLine(lines, 1, "- [ ] X"), 1);
  assert.equal(locateLine(["new", ...lines], 1, "- [ ] X"), 2);
  assert.equal(locateLine(lines, 1, "- [ ] Y"), -1);
});

test("due and reminder moments", () => {
  const now = new Date(2026, 11, 10, 12, 0);
  const dateOnly = { due: "2026-12-10", dueTime: null, remind: null };
  assert.equal(isOverdue(dateOnly, now), false); // overdue at the end of the day
  assert.equal(dueAt(dateOnly).getDate(), 11);
  assert.equal(isOverdue({ due: "2026-12-10", dueTime: "11:00", remind: null }, now), true);
  assert.equal(remindAt({ due: null, dueTime: null, remind: "2026-12-10 09:15" }).getHours(), 9);
  assert.equal(daysFromToday("2026-12-11", now), 1);
  assert.equal(daysFromToday("2026-12-09", now), -1);
});

test("moveTaskBlock moves a task with its subtasks", async () => {
  const { moveTaskBlock } = await import("../src/lib/tasks/taskMeta.ts");
  const lines = ["- [ ] A", "  - [ ] A1", "- [ ] B", "- [ ] C"];
  assert.deepEqual(moveTaskBlock(lines, 0, 3, true), [
    "- [ ] B",
    "- [ ] C",
    "- [ ] A",
    "  - [ ] A1",
  ]);
  assert.deepEqual(moveTaskBlock(lines, 3, 0, false), [
    "- [ ] C",
    "- [ ] A",
    "  - [ ] A1",
    "- [ ] B",
  ]);
  // After a task means after its subtasks too.
  assert.deepEqual(moveTaskBlock(lines, 3, 0, true), [
    "- [ ] A",
    "  - [ ] A1",
    "- [ ] C",
    "- [ ] B",
  ]);
  // Into itself or onto the same place: nothing to do.
  assert.equal(moveTaskBlock(lines, 0, 1, false), null);
  assert.equal(moveTaskBlock(lines, 2, 2, false), null);
  assert.equal(moveTaskBlock(lines, 2, 0, true), null);
  // Never above the frontmatter's end.
  const fm = ["---", "a: 1", "---", "- [ ] X", "- [ ] Y"];
  assert.deepEqual(moveTaskBlock(fm, 4, 0, false), ["---", "a: 1", "---", "- [ ] Y", "- [ ] X"]);
});

// ---------- Recurring tasks ----------

import {
  describeRecurrence,
  formatRecurrence,
  nextOccurrence,
  parseRecurrence,
} from "../src/lib/tasks/recurrence.ts";
import { nextRepeatMeta, toggleTaskLine } from "../src/lib/tasks/taskMeta.ts";

test("parses and writes Obsidian Tasks recurrence rules", () => {
  const cases = [
    ["every day", "every day"],
    ["Every 3 Days", "every 3 days"],
    ["every weekday", "every weekday"],
    ["every week", "every week"],
    ["every other week", "every 2 weeks"],
    ["every week on Monday, thursday", "every week on Monday, Thursday"],
    ["every Monday and Thursday", "every week on Monday, Thursday"],
    ["every 2 weeks on fri", "every 2 weeks on Friday"],
    ["every month", "every month"],
    ["every month on the 1st", "every month on the 1st"],
    ["every 3 months on the 22nd", "every 3 months on the 22nd"],
    ["every month on the last", "every month on the last"],
    ["every year", "every year"],
    ["every week when done", "every week when done"],
  ];
  for (const [input, canonical] of cases) {
    const r = parseRecurrence(input);
    assert.ok(r, input);
    assert.equal(formatRecurrence(r), canonical, input);
  }
  for (const bad of [
    "daily",
    "every",
    "every 0 days",
    "every week on Funday",
    "every month on the 32nd",
  ]) {
    assert.equal(parseRecurrence(bad), null, bad);
  }
  assert.equal(parseRecurrence("every week when done").whenDone, true);
});

test("next occurrence of each kind of rule", () => {
  const next = (rule, from) => nextOccurrence(parseRecurrence(rule), from);
  assert.equal(next("every day", "2026-12-31"), "2027-01-01");
  assert.equal(next("every 2 days", "2026-12-10"), "2026-12-12");
  assert.equal(next("every week", "2026-12-07"), "2026-12-14");
  // Friday → Monday.
  assert.equal(next("every weekday", "2026-12-11"), "2026-12-14");
  assert.equal(next("every weekday", "2026-12-08"), "2026-12-09");
  // Monday → Thursday → next Monday.
  assert.equal(next("every week on Monday, Thursday", "2026-12-07"), "2026-12-10");
  assert.equal(next("every week on Monday, Thursday", "2026-12-10"), "2026-12-14");
  // Every 2 weeks on Monday from a Monday: two weeks later.
  assert.equal(next("every 2 weeks on Monday", "2026-12-07"), "2026-12-21");
  // Same day next month, clamped to the month's length.
  assert.equal(next("every month", "2027-01-31"), "2027-02-28");
  assert.equal(next("every month on the 1st", "2026-12-01"), "2027-01-01");
  // The 15th is still ahead this month.
  assert.equal(next("every month on the 15th", "2026-12-03"), "2026-12-15");
  assert.equal(next("every month on the last", "2027-01-31"), "2027-02-28");
  assert.equal(next("every year", "2028-02-29"), "2029-02-28");
});

test("parseTaskLine reads the rule and the completion stamp", () => {
  const p = parseTaskLine(
    "- [ ] Pagar 🔁 every month on the 1st 📅 2027-01-01 ⏰ 2027-01-01 09:00 ✅ 2026-12-01",
  );
  assert.equal(p.meta.repeat, "every month on the 1st");
  assert.equal(p.done, "2026-12-01");
  assert.equal(p.text, "Pagar");
  assert.deepEqual(
    p.tokens.map((t) => t.kind),
    ["repeat", "due", "remind", "done"],
  );
  // Text after the rule stays text; an unknown rule is not a token.
  const q = parseTaskLine("- [ ] Regar 🔁 every week las plantas");
  assert.equal(q.meta.repeat, "every week");
  assert.equal(q.text, "Regar las plantas");
  assert.equal(parseTaskLine("- [ ] X 🔁 cuando pueda").meta.repeat, null);
});

test("completing a repeating task adds the next one above (from the due date)", () => {
  // Due Monday 7, completed Thursday 10: the next one is Monday 14.
  const line = "- [ ] Informe 🔁 every week 📅 2026-12-07 10:00 ⏰ 2026-12-06 20:00";
  const out = toggleTaskLine(line, true, "2026-12-10").split("\n");
  assert.deepEqual(out, [
    "- [ ] Informe 🔁 every week 📅 2026-12-14 10:00 ⏰ 2026-12-13 20:00",
    "- [x] Informe 🔁 every week 📅 2026-12-07 10:00 ⏰ 2026-12-06 20:00 ✅ 2026-12-10",
  ]);
  // Unticking the completed one removes its stamp, without a new repetition.
  assert.equal(
    toggleTaskLine(out[1], false, "2026-12-10"),
    "- [ ] Informe 🔁 every week 📅 2026-12-07 10:00 ⏰ 2026-12-06 20:00",
  );
});

test("`when done` counts from the completion day", () => {
  const line = "  - [ ] Cortar el pelo 🔁 every 4 weeks when done 📅 2026-12-01";
  const [next, done] = toggleTaskLine(line, true, "2026-12-10").split("\n");
  assert.equal(next, "  - [ ] Cortar el pelo 🔁 every 4 weeks when done 📅 2027-01-07");
  assert.equal(
    done,
    "  - [x] Cortar el pelo 🔁 every 4 weeks when done 📅 2026-12-01 ✅ 2026-12-10",
  );
});

test("repeating tasks without a due date", () => {
  // Only a reminder: the reminder moves.
  assert.deepEqual(
    nextRepeatMeta(
      { due: null, dueTime: null, remind: "2026-12-10 08:00", repeat: "every day" },
      "2026-12-10",
    ),
    { due: null, dueTime: null, remind: "2026-12-11 08:00", repeat: "every day" },
  );
  // No date at all: the next one gets a due date from today.
  assert.equal(
    toggleTaskLine("- [ ] Leer 🔁 every day", true, "2026-12-10").split("\n")[0],
    "- [ ] Leer 🔁 every day 📅 2026-12-11",
  );
  // A plain task just gets ticked.
  assert.equal(
    toggleTaskLine("- [ ] A 📅 2026-12-10", true, "2026-12-10"),
    "- [x] A 📅 2026-12-10",
  );
  // A task already completed is not repeated again.
  assert.equal(toggleTaskLine("- [x] A 🔁 every day", true, "2026-12-10"), "- [x] A 🔁 every day");
});

test("describes rules in Spanish and English", () => {
  const d = (rule, l) => describeRecurrence(parseRecurrence(rule), l);
  assert.equal(d("every day", "es"), "Cada día");
  assert.equal(d("every weekday", "es"), "Días laborables");
  assert.equal(d("every week on Thursday, Monday", "es"), "Cada semana, los lunes y jueves");
  assert.equal(d("every 2 months on the 15th", "es"), "Cada 2 meses, el día 15");
  assert.equal(d("every week when done", "es"), "Cada semana tras completarla");
  assert.equal(d("every month on the 1st", "en"), "Every month, on the 1st");
});
