import { EditorView, WidgetType } from "@codemirror/view";
import { ICON_VIEWBOX, icons } from "../../../lib/icons";
import { lang, t } from "../../../lib/i18n";
import {
  formatShortDate,
  isOverdue,
  locateLine,
  moveTaskBlock,
  parseTaskLine,
  setTaskMeta,
  type TaskMeta,
} from "../../../lib/tasks/taskMeta";
import { taskSheet } from "../../../lib/tasks/taskSheet.svelte";
import { longPressDrag } from "../../../lib/tasks/longPressDrag";

/** An interactive `- [ ]` / `- [x]` checkbox widget. */
export class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checkPos: number,
    private readonly checked: boolean,
  ) {
    super();
  }
  eq(other: CheckboxWidget): boolean {
    return other.checkPos === this.checkPos && other.checked === this.checked;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "cm-task-checkbox";
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    box.addEventListener("change", () => {
      view.dispatch({
        changes: {
          from: this.checkPos,
          to: this.checkPos + 1,
          insert: box.checked ? "x" : " ",
        },
      });
    });
    return box;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

export class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const dot = document.createElement("span");
    dot.className = "cm-bullet-marker";
    dot.textContent = "•";
    return dot;
  }
  eq(): boolean {
    return true;
  }
}

export class NumberWidget extends WidgetType {
  constructor(private readonly marker: string) {
    super();
  }
  eq(other: NumberWidget): boolean {
    return other.marker === this.marker;
  }
  toDOM(): HTMLElement {
    const marker = document.createElement("span");
    marker.className = "cm-number-marker";
    marker.textContent = this.marker;
    return marker;
  }
}

function svgIcon(name: string, size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="${ICON_VIEWBOX}" fill="currentColor" aria-hidden="true">${icons[name] ?? ""}</svg>`;
}

/** Opens the due date / reminder sheet for the task line that holds `dom`. */
function openTaskSheet(view: EditorView, dom: HTMLElement): void {
  let pos: number;
  try {
    pos = view.posAtDOM(dom);
  } catch {
    return;
  }
  const line = view.state.doc.lineAt(pos);
  const parsed = parseTaskLine(line.text);
  if (!parsed) return;
  const index = line.number - 1;
  const raw = line.text;
  taskSheet.open({
    text: parsed.text,
    meta: parsed.meta,
    apply: (meta: TaskMeta) => {
      // The sheet is modal, but sync may have reloaded the note meanwhile: find the line again.
      const doc = view.state.doc;
      const lines = doc.toString().split("\n");
      const at = locateLine(lines, index, raw);
      if (at < 0) return;
      const target = doc.line(at + 1);
      const next = setTaskMeta(target.text, meta);
      if (next !== target.text) {
        view.dispatch({
          changes: { from: target.from, to: target.to, insert: next },
          userEvent: "input.task-meta",
        });
      }
    },
  });
}

function pressable(el: HTMLElement, view: EditorView): void {
  // Keep the caret where it is (a tap must not reveal the raw line) and open the sheet.
  el.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openTaskSheet(view, el);
  });
}

/** The ⋮ button at the end of every task line: opens its due date and reminder sheet. */
export class TaskMenuWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-task-menu";
    btn.title = t("tasks.menuDrag");
    btn.setAttribute("aria-label", t("tasks.menu"));
    btn.innerHTML = svgIcon("dots", 24);
    attachEditorDrag(btn, view);
    return btn;
  }
  destroy(dom: HTMLElement): void {
    (dom as HTMLElement & { _dragOff?: () => void })._dragOff?.();
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/** Press and hold ⋮ to drag the task (with its subtasks) to another line of the note. */
function attachEditorDrag(btn: HTMLElement, view: EditorView): void {
  let from = -1;
  let raw = "";
  let target: { line: number; after: boolean } | null = null;
  let marker: HTMLDivElement | null = null;

  const off = longPressDrag(btn, {
    label: () => parseTaskLine(raw)?.text || raw.trim(),
    scroller: () => view.scrollDOM,
    onTap: () => openTaskSheet(view, btn),
    onStart: () => {
      let pos: number;
      try {
        pos = view.posAtDOM(btn);
      } catch {
        return false;
      }
      const line = view.state.doc.lineAt(pos);
      from = line.number - 1;
      raw = line.text;
      marker = document.createElement("div");
      marker.className = "task-drop-marker";
      document.body.append(marker);
      return true;
    },
    onMove: (_x, y) => {
      const content = view.contentDOM.getBoundingClientRect();
      const block = view.lineBlockAtHeight(y - view.documentTop);
      const line = view.state.doc.lineAt(block.from);
      const top = block.top + view.documentTop;
      const after = y > top + block.height / 2;
      target = { line: line.number - 1, after };
      if (marker) {
        marker.style.left = `${content.left}px`;
        marker.style.width = `${content.width}px`;
        marker.style.top = `${(after ? top + block.height : top) - 1}px`;
      }
    },
    onEnd: (dropped) => {
      marker?.remove();
      marker = null;
      if (!dropped || !target) return;
      const doc = view.state.doc;
      const lines = doc.toString().split("\n");
      const at = locateLine(lines, from, raw);
      const next = at < 0 ? null : moveTaskBlock(lines, at, target.line, target.after);
      target = null;
      if (!next) return;
      replaceLines(view, lines, next);
    },
  });
  (btn as HTMLElement & { _dragOff?: () => void })._dragOff = off;
}

/** A `📅 …` or `⏰ …` token shown as a small chip; tapping it opens the same sheet. */
export class TaskMetaChipWidget extends WidgetType {
  constructor(
    private readonly kind: "due" | "remind",
    private readonly meta: TaskMeta,
    private readonly checked: boolean,
  ) {
    super();
  }
  eq(other: TaskMetaChipWidget): boolean {
    return (
      other.kind === this.kind &&
      other.checked === this.checked &&
      other.meta.due === this.meta.due &&
      other.meta.dueTime === this.meta.dueTime &&
      other.meta.remind === this.meta.remind
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const chip = document.createElement("span");
    chip.className = `cm-task-chip cm-task-chip-${this.kind}`;
    chip.setAttribute("role", "button");
    const words = {
      today: t("tasks.today"),
      tomorrow: t("tasks.tomorrow"),
      yesterday: t("tasks.yesterday"),
    };
    let label = "";
    if (this.kind === "due" && this.meta.due) {
      label = formatShortDate(this.meta.due, lang, words);
      if (this.meta.dueTime) label += ` ${this.meta.dueTime}`;
      if (!this.checked && isOverdue(this.meta)) chip.classList.add("overdue");
      chip.title = t("tasks.due");
    } else if (this.kind === "remind" && this.meta.remind) {
      const [d, time] = this.meta.remind.split(" ");
      label = this.meta.due === d ? time : `${formatShortDate(d, lang, words)} ${time}`;
      chip.title = t("tasks.reminder");
    }
    chip.innerHTML = svgIcon(this.kind === "due" ? "calendar" : "alarm", 14);
    const text = document.createElement("span");
    text.textContent = label;
    chip.append(text);
    pressable(chip, view);
    return chip;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * Replaces the editor's lines with `next`, touching only the lines that changed (one undo
 * step). The caret stays on the same line of text, even when that line moved.
 */
export function replaceLines(view: EditorView, lines: string[], next: string[]): void {
  const doc = view.state.doc;
  let a = 0;
  while (a < lines.length && a < next.length && lines[a] === next[a]) a++;
  if (a === lines.length && a === next.length) return;
  let b = 0;
  while (
    b < lines.length - a &&
    b < next.length - a &&
    lines[lines.length - 1 - b] === next[next.length - 1 - b]
  )
    b++;
  const from = a < lines.length ? doc.line(a + 1).from : doc.length;
  const to = lines.length - b > a ? doc.line(lines.length - b).to : from;
  const head = doc.lineAt(view.state.selection.main.head);
  const col = view.state.selection.main.head - head.from;
  const at = locateLine(next, head.number - 1, head.text);
  let anchor: number | undefined;
  if (at >= 0) {
    anchor = 0;
    for (let i = 0; i < at; i++) anchor += next[i].length + 1;
    anchor += Math.min(col, next[at].length);
  }
  view.dispatch({
    changes: { from, to, insert: next.slice(a, next.length - b).join("\n") },
    selection: anchor === undefined ? undefined : { anchor },
    userEvent: "move.task",
  });
}
