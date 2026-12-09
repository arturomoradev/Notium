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
  assert.deepEqual(p.meta, { due: "2026-12-10", dueTime: "14:30", remind: "2026-12-10 09:00" });
  assert.equal(p.tokens.length, 2);
});

test("plain tasks and non-tasks", () => {
  const p = parseTaskLine("  - [x] Hecho");
  assert.equal(p.checked, true);
  assert.equal(p.indent, "  ");
  assert.deepEqual(p.meta, { due: null, dueTime: null, remind: null });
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
  const out = setTaskMeta(line, { due: "2026-12-24", dueTime: null, remind: "2026-12-23 18:00" });
  assert.equal(out, "- [ ] Comprar pan 📅 2026-12-24 ⏰ 2026-12-23 18:00");
  assert.equal(setTaskMeta(out, { due: null, dueTime: null, remind: null }), "- [ ] Comprar pan");
  // Round trip.
  assert.deepEqual(parseTaskLine(out).meta, {
    due: "2026-12-24",
    dueTime: null,
    remind: "2026-12-23 18:00",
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
