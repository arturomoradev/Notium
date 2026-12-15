// Spell checker for the UI: the on/off setting (per device), the synced
// writing profile and a promise-based front to the worker.
import { listen } from "@tauri-apps/api/event";
import { call } from "../ipc/commands";
import type {
  ProfileChangeDto,
  ProfileEntryDto,
  ProfileListName,
  WritingProfileDto,
} from "../ipc/types";
import { rankSuggestions } from "./learn";
import type { Issue, WorkerRequest, WorkerResponse } from "./protocol";

export type { Fix, Issue } from "./protocol";

const ENABLED_KEY = "notium.proofread";
/** Where phases 1-2 kept words and muted rules, before the synced profile. */
const LEGACY_WORDS_KEY = "notium.proofread.words";
const LEGACY_MUTED_KEY = "notium.proofread.muted";
/** Fired on window when the setting or the writing profile changes. */
export const PROOFREAD_CHANGED = "notium:proofread-changed";

export function proofreadEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setProofreadEnabled(on: boolean): void {
  try {
    if (on) localStorage.removeItem(ENABLED_KEY);
    else localStorage.setItem(ENABLED_KEY, "off");
  } catch {
    // Storage unavailable: the choice only lasts this session.
  }
  window.dispatchEvent(new Event(PROOFREAD_CHANGED));
}

// ---------------------------------------------------------------------------
// Writing profile: personal dictionary, muted rules and text shortcuts, synced
// between devices by the backend (proofread_profile_get/change). A copy is
// kept here so the editor can read it synchronously.
// ---------------------------------------------------------------------------

let profile: WritingProfileDto = {};
let loading: Promise<void> | null = null;
let listening = false;
let loaded = false;

const active = (list: ProfileListName): [string, ProfileEntryDto][] =>
  Object.entries(profile[list] ?? {}).filter(([, e]) => !e.del);

export function personalWords(): string[] {
  return active("words").map(([w]) => w);
}

/** Rules the user silenced ("Desactivar esta regla"). */
export function mutedRules(): string[] {
  return active("muted").map(([r]) => r);
}

/** Text shortcuts (`q` → `que`), replaced as you type. */
export function textShortcuts(): Map<string, string> {
  return new Map(active("shortcuts").map(([k, e]) => [k, e.to ?? ""]));
}

/** A preference synced with the vault (see `ProfileListName` "prefs"), or undefined. */
export function syncedPref(key: string): string | undefined {
  const e = profile.prefs?.[key];
  return e && !e.del ? e.to : undefined;
}

/** Whether the profile of the open vault has been read (so a missing pref really is missing). */
export const profileLoaded = (): boolean => loaded;

/** Save a preference in the vault; it reaches the other sessions on the next sync. */
export function setSyncedPref(key: string, value: string): Promise<void> {
  return changeProfile([{ list: "prefs", key, to: value, present: true }]);
}

/** Words and muted rules saved on this device before the profile was synced (phases 1-2). */
function legacyChanges(): ProfileChangeDto[] {
  const read = (key: string): string[] => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  return [
    ...read(LEGACY_WORDS_KEY).map((key) => ({ list: "words" as const, key, present: true })),
    ...read(LEGACY_MUTED_KEY).map((key) => ({ list: "muted" as const, key, present: true })),
  ];
}

function adopt(next: WritingProfileDto, force = false): void {
  const before = JSON.stringify(profile);
  profile = next;
  if (!force && JSON.stringify(next) === before) return;
  if (worker) void send({ type: "words", words: personalWords() });
  window.dispatchEvent(new Event(PROOFREAD_CHANGED));
}

/** Read the profile of the open vault again (after a sync or a vault switch). */
export function reloadWritingProfile(): Promise<void> {
  loading = (async () => {
    try {
      let next = await call("proofread_profile_get");
      const legacy = legacyChanges();
      if (legacy.length) {
        next = await call("proofread_profile_change", { changes: legacy });
        try {
          localStorage.removeItem(LEGACY_WORDS_KEY);
          localStorage.removeItem(LEGACY_MUTED_KEY);
        } catch {
          // Storage unavailable: they are merged again next time, harmlessly.
        }
      }
      // The first read always announces itself: readers of a missing pref act on it.
      const first = !loaded;
      loaded = true;
      adopt(next, first);
    } catch (e) {
      // No vault open yet: the next reload fills it in.
      console.warn("[proofread] profile unavailable", e);
    }
  })();
  if (!listening) {
    listening = true;
    // Native sync reports pulled ops as "vault://reconciled"; the web as "vault-changed".
    for (const event of ["vault://reconciled", "vault-changed"]) {
      void listen(event, () => void reloadWritingProfile()).catch(() => {});
    }
  }
  return loading;
}

const profileReady = (): Promise<void> => loading ?? reloadWritingProfile();

/** Add or remove entries of the profile; they reach the other devices on the next sync. */
export async function changeProfile(changes: ProfileChangeDto[]): Promise<void> {
  if (!changes.length) return;
  await profileReady();
  try {
    adopt(await call("proofread_profile_change", { changes }));
  } catch (e) {
    console.warn("[proofread] could not save the profile", e);
  }
}

export function setRuleMuted(rule: string, muted: boolean): Promise<void> {
  return changeProfile([{ list: "muted", key: rule, present: muted }]);
}

/** Accept `word` from now on, on every device. */
export function addWord(word: string): Promise<void> {
  return changeProfile([{ list: "words", key: word, present: true }]);
}

export function removeWord(word: string): Promise<void> {
  return changeProfile([{ list: "words", key: word, present: false }]);
}

export function setShortcut(key: string, to: string): Promise<void> {
  return changeProfile([{ list: "shortcuts", key, to, present: true }]);
}

export function removeShortcut(key: string): Promise<void> {
  return changeProfile([{ list: "shortcuts", key, present: false }]);
}

let worker: Worker | null = null;
let failed = false;
let seq = 0;
const pending = new Map<number, (r: WorkerResponse) => void>();

type Req = WorkerRequest extends infer R ? (R extends unknown ? Omit<R, "id"> : never) : never;

function send(req: Req): Promise<WorkerResponse["result"]> {
  if (failed) return Promise.resolve(null);
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    };
    worker.onerror = (e) => {
      console.warn("[proofread] worker failed", e.message);
      failed = true;
      for (const resolve of pending.values()) resolve({ id: -1, result: null });
      pending.clear();
    };
    void send({ type: "init", words: personalWords() });
    // A profile that arrives later replaces these words.
    void profileReady();
  }
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, (r) => {
      if (r.error) {
        console.warn("[proofread]", r.error);
        // Loading failed (missing dictionaries, blocked by CSP…): stop asking.
        if (req.type === "check" || req.type === "init") failed = true;
      }
      resolve(r.result);
    });
    worker!.postMessage({ ...req, id });
  });
}

/** Issues of each line (offsets within the line); `null` if the checker is unavailable. */
export async function checkLines(lines: string[], langs: string[] = []): Promise<Issue[][] | null> {
  await profileReady();
  return (await send({ type: "check", lines, langs, muted: mutedRules() })) as Issue[][] | null;
}

/** Suggestions for `word`, only in `lang` ("es", "en") unless it is "". */
export async function suggest(word: string, max = 5, lang = ""): Promise<string[]> {
  const options = ((await send({ type: "suggest", word, max, lang })) as string[] | null) ?? [];
  return rankSuggestions(word, options);
}
