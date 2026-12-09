// The task options sheet (due date and reminder of one task). The editor's ⋮ button and the
// task list both open it with the task's current values and a callback that writes the result
// back to wherever the task lives; TaskOptionsSheet.svelte renders it.

import type { TaskMeta } from "./taskMeta";

export interface TaskSheetRequest {
  /** Task text, shown as the sheet's subtitle. */
  text: string;
  meta: TaskMeta;
  apply(meta: TaskMeta): void | Promise<void>;
}

class TaskSheetStore {
  request = $state.raw<TaskSheetRequest | null>(null);

  open(req: TaskSheetRequest): void {
    this.request = req;
  }

  close(): void {
    this.request = null;
  }
}

export const taskSheet = new TaskSheetStore();
