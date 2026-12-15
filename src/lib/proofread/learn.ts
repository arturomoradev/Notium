// Learning (docs/SPELLCHECK_PLAN.md §4.1, phase 5): counters kept on this
// device only. When one crosses its threshold the editor turns it into a
// synced profile entry (a word, a muted rule) or offers a text shortcut.
// Pure apart from localStorage, so it can be unit-tested (tools/proofread.test.mjs).

/** A word ignored this many times is added to the dictionary. */
export const WORD_THRESHOLD = 3;
/** A rule dismissed this many times is turned off. */
export const RULE_THRESHOLD = 5;
/** The same correction chosen this many times is offered as a text shortcut. */
export const FIX_THRESHOLD = 3;
/** Words kept in the vocabulary (the most used ones). */
const VOCAB_MAX = 5000;
/** Entries kept per counter list. */
const COUNTER_MAX = 500;

const STATS_KEY = "notium.proofread.stats";
const AUTO_WORDS_KEY = "notium.proofread.learnWords";

export interface Stats {
  /** Lower-case word → times ignored. */
  words: Record<string, number>;
  /** Rule id → times dismissed. */
  rules: Record<string, number>;
  /** "wrong\u0001right" → times that suggestion was chosen. */
  fixes: Record<string, number>;
  /** Lower-case word → times seen in the notes opened. */
  vocab: Record<string, number>;
}

const empty = (): Stats => ({ words: {}, rules: {}, fixes: {}, vocab: {} });

/** Where the stats live; tests swap it for a plain object. */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

let store: Store | null = typeof localStorage === "undefined" ? null : localStorage;
let cached: Stats | null = null;

export function useStore(s: Store | null): void {
  store = s;
  cached = null;
}

function load(): Stats {
  if (cached) return cached;
  try {
    const v = JSON.parse(store?.getItem(STATS_KEY) ?? "null") as Partial<Stats> | null;
    cached = { ...empty(), ...(v ?? {}) };
  } catch {
    cached = empty();
  }
  return cached;
}

/** Keep the `max` highest counters. */
function prune(map: Record<string, number>, max: number): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= max) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, max));
}

function save(s: Stats): void {
  s.words = prune(s.words, COUNTER_MAX);
  s.rules = prune(s.rules, COUNTER_MAX);
  s.fixes = prune(s.fixes, COUNTER_MAX);
  s.vocab = prune(s.vocab, VOCAB_MAX);
  cached = s;
  try {
    store?.setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    // Storage full or blocked: learning lasts this session only.
  }
}

function bump(map: Record<string, number>, key: string): number {
  map[key] = (map[key] ?? 0) + 1;
  return map[key];
}

/** "Ignorar" on a misspelled word. True when it should be learned now. */
export function wordIgnored(word: string): boolean {
  const s = load();
  const key = word.toLowerCase();
  const n = bump(s.words, key);
  if (n >= WORD_THRESHOLD) delete s.words[key];
  save(s);
  return n >= WORD_THRESHOLD;
}

/** "Ignorar" on a punctuation or grammar issue. True when the rule should be turned off. */
export function ruleDismissed(rule: string): boolean {
  const s = load();
  const n = bump(s.rules, rule);
  if (n >= RULE_THRESHOLD) delete s.rules[rule];
  save(s);
  return n >= RULE_THRESHOLD;
}

/** A spelling suggestion was chosen. True when it should be offered as a shortcut. */
export function fixChosen(wrong: string, right: string): boolean {
  const from = wrong.toLowerCase();
  const to = right.toLowerCase();
  if (from === to || /\s/.test(from)) return false;
  const s = load();
  const key = `${from}\u0001${to}`;
  const n = bump(s.fixes, key);
  if (n >= FIX_THRESHOLD) delete s.fixes[key];
  save(s);
  return n >= FIX_THRESHOLD;
}

const WORD = /\p{L}{3,}/gu;

/** Count the words of a note that was opened, for ranking suggestions. */
export function learnVocabulary(texts: string[]): void {
  const s = load();
  for (const text of texts) for (const m of text.matchAll(WORD)) bump(s.vocab, m[0].toLowerCase());
  save(s);
}

const fold = (w: string): string => w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Put the suggestions the user writes often first. A suggestion only moves
 * ahead of one they never use, and an accent-only fix ("cancion" → "canción")
 * stays first: the engine's order wins when the vocabulary says nothing.
 */
export function rankSuggestions(word: string, options: string[]): string[] {
  const vocab = load().vocab;
  const used = (w: string) => (vocab[w.toLowerCase()] ?? 0) >= 2;
  const keep = options.length && fold(options[0]) === fold(word) ? options.slice(0, 1) : [];
  const rest = options.slice(keep.length);
  return [...keep, ...rest.filter(used), ...rest.filter((o) => !used(o))];
}

/** Add words ignored often without asking (Ajustes › Corrector). On by default. */
export function learnWordsAutomatically(): boolean {
  try {
    return store?.getItem(AUTO_WORDS_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setLearnWordsAutomatically(on: boolean): void {
  try {
    if (on) store?.removeItem(AUTO_WORDS_KEY);
    else store?.setItem(AUTO_WORDS_KEY, "off");
  } catch {
    // Storage unavailable: only for this session.
  }
}

/** Forget every counter and the vocabulary (the synced profile stays). */
export function forgetLearning(): void {
  save(empty());
}

/** How much has been learned, for Settings. */
export function vocabularySize(): number {
  return Object.keys(load().vocab).length;
}
