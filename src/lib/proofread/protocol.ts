// Messages between the editor and the proofreader worker.

/** Replace `from..to` with `insert` (UTF-16 offsets). */
export interface Fix {
  from: number;
  to: number;
  insert: string;
}

/** A spelling (`kind: "spell"`, no fixes) or punctuation issue. */
export interface Issue {
  from: number;
  to: number;
  /** Stable id, e.g. `spell` or `es.punct.space_before`: what gets muted. */
  rule: string;
  kind: "spell" | "punct" | "grammar";
  fixes: Fix[];
}

export type WorkerRequest = { id: number } & (
  | { type: "init"; words: string[] }
  /** `langs[i]`: language set for `lines[i]` ("es", "en"; "" detects it). */
  | { type: "check"; lines: string[]; langs: string[]; muted: string[] }
  | { type: "suggest"; word: string; max: number; lang: string }
  | { type: "add"; word: string }
  | { type: "remove"; word: string }
  /** Replace the whole personal dictionary (the synced profile changed). */
  | { type: "words"; words: string[] }
);

export interface WorkerResponse {
  id: number;
  result: Issue[][] | string[] | null;
  error?: string;
}
