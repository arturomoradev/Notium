// Every task (`- [ ]` / `- [x]`) in the vault, grouped by note, for the Tasks view and the
// reminders. Built in the frontend from `note_list` + `note_read`, so it works the same on
// desktop, Android and the web without a new backend command; after the first full scan only
// the notes that changed (saved here, or reported by the watcher / sync) are read again.

import { call } from "../ipc/commands";
import type { NoteSummaryDto } from "../ipc/types";
import { scheduleReminders, type ReminderEntry } from "./reminders";
import { extractTasks, locateLine, moveTaskBlock, remindAt, type ExtractedTask } from "./taskMeta";

export interface NoteTasks {
  noteId: string;
  title: string;
  path: string;
  tasks: ExtractedTask[];
}

/** How the open note's editor is reached, so edits to it go through the editor (and its save). */
export interface ActiveEditorBridge {
  noteId(): string | null;
  /**
   * Replaces line `index` (expected to read `raw`) with `transform(raw)`, which may hold several
   * `\n` separated lines; false if not found.
   */
  editLine(index: number, raw: string, transform: (line: string) => string): boolean;
  /** The editor's current text. */
  content(): string;
  /** Rewrites the editor's lines with `fn`; false when `fn` returns null. */
  editLines(fn: (lines: string[]) => string[] | null): boolean;
}

const READ_BATCH = 8;

class VaultTasksStore {
  byNote = $state.raw<Record<string, NoteTasks>>({});
  /** True until the first full scan finished. */
  loading = $state(true);
  private stale = new Set<string>();
  private running: Promise<void> | null = null;
  private again = false;
  private latestList: NoteSummaryDto[] = [];
  private bridge: ActiveEditorBridge | null = null;
  private reminderTimer: number | undefined;

  setEditorBridge(b: ActiveEditorBridge | null): void {
    this.bridge = b;
  }

  /** Marks notes to read again: the given vault paths, or every note when `paths` is empty. */
  markStale(paths: string[] | null | undefined): void {
    const all = !paths || paths.length === 0;
    for (const n of Object.values(this.byNote)) {
      if (all || paths.includes(n.path)) this.stale.add(n.noteId);
    }
  }

  /**
   * Brings the index in line with the note list: drops deleted notes, follows renames and reads
   * new or stale notes. Concurrent calls coalesce into one extra pass.
   */
  sync(list: NoteSummaryDto[]): Promise<void> {
    this.latestList = list;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.pass(this.latestList);
      } while (this.again);
    })().finally(() => {
      this.running = null;
      this.loading = false;
    });
    return this.running;
  }

  private async pass(list: NoteSummaryDto[]): Promise<void> {
    const next: Record<string, NoteTasks> = {};
    const toRead: NoteSummaryDto[] = [];
    for (const n of list) {
      const prev = this.byNote[n.note_id];
      if (prev && !this.stale.has(n.note_id)) {
        next[n.note_id] =
          prev.title === n.title && prev.path === n.path
            ? prev
            : { ...prev, title: n.title, path: n.path };
      } else {
        toRead.push(n);
      }
    }
    for (let i = 0; i < toRead.length; i += READ_BATCH) {
      const batch = toRead.slice(i, i + READ_BATCH);
      const read = await Promise.all(
        batch.map((n) =>
          call("note_read", { noteId: n.note_id }).then(
            (r) => ({ n, content: r.content }),
            () => null,
          ),
        ),
      );
      for (const r of read) {
        if (!r) continue;
        this.stale.delete(r.n.note_id);
        next[r.n.note_id] = this.entry(r.n, r.content);
      }
    }
    this.byNote = next;
    this.changed();
  }

  private entry(n: NoteSummaryDto, content: string): NoteTasks {
    return { noteId: n.note_id, title: n.title, path: n.path, tasks: extractTasks(content) };
  }

  /** The note's text as just saved (or loaded): updates its tasks without reading it again. */
  setFromContent(n: NoteSummaryDto, content: string): void {
    this.stale.delete(n.note_id);
    const tasks = extractTasks(content);
    const prev = this.byNote[n.note_id];
    if (prev && sameTasks(prev.tasks, tasks) && prev.title === n.title && prev.path === n.path) {
      return;
    }
    this.byNote = { ...this.byNote, [n.note_id]: this.entry(n, content) };
    this.changed();
  }

  /**
   * Rewrites one task line wherever its note is: through the editor when the note is open
   * (the editor then saves it), otherwise straight to the file. Throws when the line changed.
   */
  async editTask(
    noteId: string,
    task: ExtractedTask,
    transform: (line: string) => string,
  ): Promise<void> {
    if (this.bridge?.noteId() === noteId) {
      if (!this.bridge.editLine(task.line, task.raw, transform)) throw new Error("task-moved");
      // Show the change now; the editor saves it to the file on its own schedule.
      const n = this.latestList.find((x) => x.note_id === noteId);
      if (n) this.setFromContent(n, this.bridge.content());
      return;
    }
    const note = await call("note_read", { noteId });
    const nl = note.content.includes("\r\n") ? "\r\n" : "\n";
    const lines = note.content.split(/\r?\n/);
    const at = locateLine(lines, task.line, task.raw);
    if (at < 0) {
      this.setFromContent(note.note, note.content);
      throw new Error("task-moved");
    }
    // A transform may return more than one line (a repeating task adds its next repetition).
    lines[at] = transform(lines[at]).split("\n").join(nl);
    const content = lines.join(nl);
    const saved = await call("note_save", { noteId, content, baseRev: note.rev });
    this.setFromContent(saved.note, content);
  }

  /** Moves `task` (with its subtasks) before or after `target`, both in note `noteId`. */
  async moveTask(
    noteId: string,
    task: ExtractedTask,
    target: ExtractedTask,
    after: boolean,
  ): Promise<void> {
    const move = (lines: string[]): string[] | null => {
      const from = locateLine(lines, task.line, task.raw);
      const to = locateLine(lines, target.line, target.raw);
      if (from < 0 || to < 0) throw new Error("task-moved");
      return moveTaskBlock(lines, from, to, after);
    };
    if (this.bridge?.noteId() === noteId) {
      if (!this.bridge.editLines(move)) return;
      const n = this.latestList.find((x) => x.note_id === noteId);
      if (n) this.setFromContent(n, this.bridge.content());
      return;
    }
    const note = await call("note_read", { noteId });
    const nl = note.content.includes("\r\n") ? "\r\n" : "\n";
    const next = move(note.content.split(/\r?\n/));
    if (!next) return;
    const content = next.join(nl);
    const saved = await call("note_save", { noteId, content, baseRev: note.rev });
    this.setFromContent(saved.note, content);
  }

  private changed(): void {
    if (this.reminderTimer !== undefined) window.clearTimeout(this.reminderTimer);
    this.reminderTimer = window.setTimeout(() => {
      this.reminderTimer = undefined;
      void scheduleReminders(this.reminders()).catch(() => {});
    }, 800);
  }

  /** Open tasks that have a reminder. */
  reminders(): ReminderEntry[] {
    const out: ReminderEntry[] = [];
    for (const n of Object.values(this.byNote)) {
      for (const tk of n.tasks) {
        const at = remindAt(tk.meta);
        if (tk.checked || !at || !tk.meta.remind) continue;
        out.push({
          noteId: n.noteId,
          noteTitle: n.title,
          line: tk.line,
          raw: tk.raw,
          text: tk.text,
          remind: tk.meta.remind,
          at: at.getTime(),
        });
      }
    }
    return out;
  }
}

function sameTasks(a: ExtractedTask[], b: ExtractedTask[]): boolean {
  return a.length === b.length && a.every((x, i) => x.line === b[i].line && x.raw === b[i].raw);
}

export const vaultTasks = new VaultTasksStore();
