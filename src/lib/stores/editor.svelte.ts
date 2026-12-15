import { SvelteSet } from "svelte/reactivity";
import type { EditorHandle } from "../../components/editors/engine";
import {
  COMMANDS_BY_ID,
  DEFAULT_TOOLBAR,
  type FormattingEngine,
  type ToolbarAction,
} from "../../components/editors/toolbar";
import { sciCalc } from "../../components/editors/calc/sciCalcStore.svelte";
import { PROOFREAD_CHANGED, profileLoaded, setSyncedPref, syncedPref } from "../proofread/client";

export type EditorKind = "markdown";
export type ViewMode = "edit" | "reading";

// Per device, like Obsidian's mobile toolbar: a phone and a PC want different bars.
const TOOLBAR_KEY = "notium-toolbar";
// The web has no device of its own: a browser's storage can be wiped, and each
// browser or computer starts empty. There the bar is kept in the vault (synced
// writing profile, "prefs" list), with localStorage as the copy read at startup.
const IS_WEB = Boolean(import.meta.env.VITE_NOTIUM_WEB);
const WEB_TOOLBAR_PREF = "toolbar.web";

// Commands added to the default bar after a user saved theirs: shown once, before "configure",
// and remembered so removing them sticks.
const ADDED_COMMANDS = ["math-pad"];
const ADDED_KEY = "notium-toolbar-added";

function withNewCommands(ids: string[]): string[] {
  let seen: string[] = [];
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ADDED_KEY) ?? "[]");
    if (Array.isArray(v)) seen = v.filter((x) => typeof x === "string");
    localStorage.setItem(ADDED_KEY, JSON.stringify(ADDED_COMMANDS));
  } catch {
    return ids;
  }
  const out = [...ids];
  for (const id of ADDED_COMMANDS) {
    if (seen.includes(id) || out.includes(id)) continue;
    const at = out.indexOf("configure");
    out.splice(at < 0 ? out.length : at, 0, id);
  }
  // Saved with the new command, so it's still there next launch.
  if (out.length !== ids.length) {
    try {
      localStorage.setItem(TOOLBAR_KEY, JSON.stringify(out));
    } catch {
      // Blocked storage: shown for this session only.
    }
  }
  return out;
}

function parseToolbar(json: string | null | undefined): string[] | null {
  try {
    const ids: unknown = JSON.parse(json ?? "null");
    if (Array.isArray(ids)) return ids.filter((id) => COMMANDS_BY_ID.has(id));
  } catch {
    // Corrupt value: treated as missing.
  }
  return null;
}

function loadToolbar(): string[] {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(TOOLBAR_KEY);
  } catch {
    // Blocked storage: fall back to the default bar.
  }
  return withNewCommands(parseToolbar(saved) ?? [...DEFAULT_TOOLBAR]);
}

const FULL_WIDTH_KEY = "notium-full-width";

// Notes left in reading mode reopen in it (per device, like the toolbar).
const READING_NOTES_KEY = "notium-reading-notes";

// Notes marked as checklists before the kind was kept in the note's frontmatter
// (`notium_kind: checklist`). Per device; emptied as App moves them into the files.
/** `notium_kind` of notes created as a checklist; they show the checklist icon. */
export const CHECKLIST_KIND = "checklist";

const CHECKLIST_NOTES_KEY = "notium-checklist-notes";

function loadIdSet(key: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string"));
  } catch {
    // Blocked or corrupt storage: every note opens in edit mode.
  }
  return new Set();
}

function applyFullWidth(on: boolean): void {
  document.documentElement.style.setProperty("--editor-max-width", on ? "none" : "800px");
}

function loadFullWidth(): boolean {
  let on = false;
  try {
    on = localStorage.getItem(FULL_WIDTH_KEY) === "1";
  } catch {
    // Blocked storage: default readable width.
  }
  applyFullWidth(on);
  return on;
}

class EditorStore {
  constructor() {
    if (IS_WEB) window.addEventListener(PROOFREAD_CHANGED, this.adoptSyncedToolbar);
  }

  mounted = $state<{ format: EditorKind; handle: EditorHandle } | undefined>(undefined);
  viewMode = $state<ViewMode>("edit");
  toolbarIds = $state<string[]>(loadToolbar());
  toolbarConfigOpen = $state(false);
  fullWidth = $state(loadFullWidth());
  private readingNotes = loadIdSet(READING_NOTES_KEY);
  checklistNotes = new SvelteSet(loadIdSet(CHECKLIST_NOTES_KEY));

  /** The note's `notium_kind` is in its file now: this device's old mark can go. */
  forgetChecklist(noteId: string): void {
    if (!this.checklistNotes.delete(noteId)) return;
    try {
      localStorage.setItem(CHECKLIST_NOTES_KEY, JSON.stringify([...this.checklistNotes]));
    } catch {
      // Blocked storage: retried next launch, which writes nothing new.
    }
  }

  modeFor(noteId: string): ViewMode {
    return this.readingNotes.has(noteId) ? "reading" : "edit";
  }

  rememberMode(noteId: string, mode: ViewMode): void {
    if (mode === "reading") this.readingNotes.add(noteId);
    else this.readingNotes.delete(noteId);
    try {
      localStorage.setItem(READING_NOTES_KEY, JSON.stringify([...this.readingNotes]));
    } catch {
      // Blocked storage: the choice lasts for this session only.
    }
  }

  toggleFullWidth(): void {
    this.fullWidth = !this.fullWidth;
    applyFullWidth(this.fullWidth);
    try {
      localStorage.setItem(FULL_WIDTH_KEY, this.fullWidth ? "1" : "0");
    } catch {
      // Blocked storage: the choice lasts for this session only.
    }
  }

  current(activeFormat: EditorKind = "markdown"): EditorHandle | undefined {
    return this.mounted?.format === activeFormat ? this.mounted.handle : undefined;
  }

  register(format: EditorKind, handle: EditorHandle, sourceMode: boolean): void {
    this.mounted = { format, handle };
    if (this.viewMode === "reading") handle.setViewMode?.(this.viewMode, sourceMode);
  }

  unregister(format: EditorKind, handle: EditorHandle): void {
    if (this.mounted?.format === format && this.mounted.handle === handle) {
      this.mounted = undefined;
    }
  }

  getEngine(): FormattingEngine | undefined {
    return this.mounted?.handle.getEngine();
  }

  setToolbar(ids: string[]): void {
    this.storeToolbar(ids);
    if (IS_WEB) void setSyncedPref(WEB_TOOLBAR_PREF, JSON.stringify(ids));
  }

  private storeToolbar(ids: string[]): void {
    this.toolbarIds = ids;
    try {
      localStorage.setItem(TOOLBAR_KEY, JSON.stringify(ids));
    } catch {
      // Blocked storage: the order lasts for this session only.
    }
  }

  /** Web: follow the bar saved in the vault, or save this browser's one there the first time. */
  adoptSyncedToolbar = (): void => {
    if (!profileLoaded()) return;
    const saved = syncedPref(WEB_TOOLBAR_PREF);
    if (saved === undefined) {
      let local: string | null = null;
      try {
        local = localStorage.getItem(TOOLBAR_KEY);
      } catch {
        // Blocked storage: nothing customised here to keep.
      }
      if (parseToolbar(local))
        void setSyncedPref(WEB_TOOLBAR_PREF, JSON.stringify(this.toolbarIds));
      return;
    }
    const ids = parseToolbar(saved);
    if (ids && JSON.stringify(ids) !== JSON.stringify(this.toolbarIds)) this.storeToolbar(ids);
  };

  mainActions: ToolbarAction[] = $derived(
    this.toolbarIds.map((id) => {
      const c = COMMANDS_BY_ID.get(id)!;
      return {
        id,
        title: c.title,
        icon: c.icon,
        active: id === "math-pad" ? sciCalc.open : undefined,
        run: c.run
          ? () => {
              const e = this.getEngine();
              if (e) c.run!(e);
            }
          : () => {
              // Drop the editor focus so the keyboard does not cover the panel.
              (document.activeElement as HTMLElement | null)?.blur();
              this.toolbarConfigOpen = true;
            },
      };
    }),
  );
}

export const editorStore = new EditorStore();
