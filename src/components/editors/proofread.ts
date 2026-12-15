// Notium's own proofreader in the editor (docs/SPELLCHECK_PLAN.md, phases 1-2):
// underlines misspelled words (red) and punctuation issues (blue) in the prose
// of the note, and opens a menu with fixes when one is clicked or tapped.
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  PROOFREAD_CHANGED,
  addWord,
  checkLines,
  proofreadEnabled,
  removeWord,
  setRuleMuted,
  setShortcut,
  suggest,
  textShortcuts,
  type Fix,
  type Issue,
} from "../../lib/proofread/client";
import { proseLines, type ProseLang, type ProseLine } from "../../lib/proofread/prose";
import {
  fixChosen,
  learnVocabulary,
  learnWordsAutomatically,
  ruleDismissed,
  wordIgnored,
} from "../../lib/proofread/learn";
import { textShortcutsExtension } from "./textShortcuts";
import { openLanguageMenu } from "./language";
import { t } from "../../lib/i18n";
import type { Key } from "../../lib/i18n/es";

/** Wait after the last keystroke before checking. */
const DEBOUNCE_MS = 350;
/** Checked lines remembered by text, shared by every editor. */
const CACHE_MAX = 4000;
const cache = new Map<string, Issue[]>();
/** Issues ignored until the app closes: misspelled words, or rule + text. */
const ignoredWords = new Set<string>();
const ignoredIssues = new Set<string>();

/** An issue placed in the document (absolute offsets, fixes included). */
interface Placed extends Issue {
  /** Text the issue covers when found, to tell if it changed since. */
  text: string;
  /** Language set for its paragraph ("" automatic): suggestions in that one only. */
  lang: ProseLang;
}

const setIssues = StateEffect.define<Placed[]>();

const issuesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects)
      if (e.is(setIssues))
        return Decoration.set(
          e.value
            .filter((i) => i.to > i.from)
            .map((i) =>
              Decoration.mark({
                class:
                  i.kind === "spell"
                    ? "cm-misspelled"
                    : i.kind === "grammar"
                      ? "cm-proofread-issue cm-proofread-grammar"
                      : "cm-proofread-issue",
                issue: i,
              }).range(i.from, i.to),
            ),
          true,
        );
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The issue under `pos`, with its offsets moved to where it is now. */
function issueAt(view: EditorView, pos: number): Placed | null {
  let found: Placed | null = null;
  view.state.field(issuesField).between(pos, pos, (from, to, deco) => {
    if (from > pos || pos > to) return;
    const orig = deco.spec.issue as Placed;
    const shift = from - orig.from;
    const moved = (f: Fix): Fix => ({ ...f, from: f.from + shift, to: f.to + shift });
    const current: Placed = { ...orig, from, to, fixes: orig.fixes.map(moved) };
    // Spelling wins over a punctuation issue on the same spot.
    if (!found || current.kind === "spell") found = current;
  });
  return found;
}

function remember(text: string, result: Issue[]): void {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(text, result);
}

const ignoreKey = (i: Placed): string => `${i.rule}\n${i.text}`;

/** Message of a rule, or a generic one for rules without their own text yet. */
function ruleMessage(rule: string): string {
  const key = `proofread.rule.${rule}` as Key;
  const msg = t(key);
  return msg === key ? t("proofread.rule.generic") : msg;
}

/** Button label of a fix, from what it does to the text. */
function fixLabel(view: EditorView, f: Fix): string {
  const show = (s: string) => s.replace(/ /g, "␣");
  const old = view.state.sliceDoc(f.from, f.to);
  if (!f.insert) return t("proofread.fix.remove", { text: show(old) });
  if (f.from === f.to) return t("proofread.fix.insert", { text: show(f.insert) });
  return t("proofread.fix.replace", { text: show(f.insert) });
}

/** Short notices above the editor, each with one action ("Deshacer", "Crear"…). */
function toast(message: string, action?: { label: string; run: () => void }): void {
  let stack = document.querySelector<HTMLElement>(".cm-proofread-toasts");
  if (!stack) {
    stack = document.createElement("div");
    stack.className = "cm-proofread-toasts";
    document.body.appendChild(stack);
  }
  const el = document.createElement("div");
  el.className = "cm-proofread-toast";
  el.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = message;
  el.append(text);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      action.run();
      el.remove();
    });
    el.append(b);
  }
  stack.append(el);
  setTimeout(() => el.remove(), 8000);
}

/** A whole-document replacement that is not typing: a note was opened. */
function loadsNote(u: ViewUpdate): boolean {
  return u.transactions.some((tr) => {
    if (!tr.docChanged || tr.isUserEvent("input") || tr.isUserEvent("delete")) return false;
    let whole = false;
    tr.changes.iterChangedRanges((fromA, toA) => {
      if (fromA === 0 && toA === tr.startState.doc.length) whole = true;
    });
    return whole;
  });
}

const checker = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    running = false;
    again = false;
    menu: HTMLElement | null = null;
    /** Count the words of the note at the next check (vocabulary, phase 5). */
    learn = true;
    readonly onChanged = () => {
      cache.clear();
      this.schedule(0);
    };

    constructor(readonly view: EditorView) {
      window.addEventListener(PROOFREAD_CHANGED, this.onChanged);
      this.schedule(0);
    }

    update(u: ViewUpdate): void {
      if (u.docChanged && loadsNote(u)) this.learn = true;
      if (u.docChanged) {
        this.closeMenu();
        this.schedule(DEBOUNCE_MS);
      } else if (u.selectionSet && this.menu) {
        if (!issueAt(u.view, u.view.state.selection.main.head)) this.closeMenu();
      }
    }

    schedule(ms: number): void {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.run(), ms);
    }

    active(): boolean {
      return proofreadEnabled() && this.view.state.facet(EditorView.editable);
    }

    async run(): Promise<void> {
      this.timer = null;
      // Notium's checker replaces the system one (Arturo's choice, plan §11).
      this.view.contentDOM.spellcheck = !proofreadEnabled();
      if (!this.active()) {
        if (this.view.state.field(issuesField).size)
          this.view.dispatch({ effects: setIssues.of([]) });
        return;
      }
      if (this.running) {
        this.again = true;
        return;
      }
      this.running = true;
      try {
        const doc = this.view.state.doc;
        const lines = proseLines(doc.toString());
        if (this.learn) {
          this.learn = false;
          learnVocabulary(lines.map((l) => l.text));
        }
        // Cached by language too: the same text marked English has other issues.
        const keyOf = (l: ProseLine) => `${l.lang}\u0001${l.text}`;
        const missing = [
          ...new Map(lines.filter((l) => !cache.has(keyOf(l))).map((l) => [keyOf(l), l])).values(),
        ];
        if (missing.length) {
          const results = await checkLines(
            missing.map((l) => l.text),
            missing.map((l) => l.lang),
          );
          if (!results) {
            // Checker unavailable (e.g. dictionaries failed to load): keep the system one.
            this.view.contentDOM.spellcheck = true;
            return;
          }
          missing.forEach((l, i) => remember(keyOf(l), results[i] ?? []));
        }
        // Typed meanwhile: the next run will see the new text.
        if (this.view.state.doc !== doc) return;
        const head = this.view.state.selection.main.head;
        const found: Placed[] = [];
        for (const l of lines)
          for (const i of cache.get(keyOf(l)) ?? []) {
            const from = l.from + i.from;
            const to = l.from + i.to;
            const placed: Placed = {
              ...i,
              from,
              to,
              text: doc.sliceString(from, to),
              lang: l.lang,
              fixes: i.fixes.map((f) => ({ ...f, from: l.from + f.from, to: l.from + f.to })),
            };
            // Nothing is judged under the caret until it moves on: the word
            // being typed, or the space right after a comma.
            if (head > from && head <= to) continue;
            const ignored =
              i.kind === "spell"
                ? ignoredWords.has(placed.text.toLowerCase())
                : ignoredIssues.has(ignoreKey(placed));
            if (!ignored) found.push(placed);
          }
        this.view.dispatch({ effects: setIssues.of(found) });
      } finally {
        this.running = false;
        if (this.again) {
          this.again = false;
          this.schedule(DEBOUNCE_MS);
        }
      }
    }

    closeMenu(): void {
      this.menu?.remove();
      this.menu = null;
    }

    button(label: string, cls: string, action: () => void): HTMLButtonElement {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.setAttribute("role", "menuitem");
      // mousedown keeps the editor focused (and the keyboard open on Android).
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        this.closeMenu();
        action();
      });
      return b;
    }

    note(text: string): HTMLElement {
      const el = document.createElement("div");
      el.className = "cm-proofread-empty";
      el.textContent = text;
      return el;
    }

    /** Apply a fix if the text it was found on is still there. */
    apply(issue: Placed, f: Fix): void {
      const at = issueAt(this.view, issue.from);
      if (!at || this.view.state.sliceDoc(at.from, at.to) !== issue.text) return;
      const shift = at.from - issue.from;
      this.view.dispatch({
        changes: { from: f.from + shift, to: f.to + shift, insert: f.insert },
        userEvent: "input.spellcheck",
      });
    }

    async openMenu(issue: Placed): Promise<void> {
      this.closeMenu();
      const menu = document.createElement("div");
      menu.className = "cm-proofread-menu";
      menu.setAttribute("role", "menu");
      this.menu = menu;
      const list = document.createElement("div");
      list.className = "cm-proofread-suggestions";
      document.body.appendChild(menu);

      if (issue.kind === "spell") {
        list.textContent = "…";
        menu.append(
          list,
          this.button(t("proofread.add"), "cm-proofread-action", () => void addWord(issue.text)),
          this.button(t("proofread.ignore"), "cm-proofread-action", () => {
            ignoredWords.add(issue.text.toLowerCase());
            this.schedule(0);
            if (wordIgnored(issue.text)) this.learnWord(issue.text);
          }),
          this.languageButton(issue),
        );
        this.position(issue);
        const options = await suggest(issue.text, 5, issue.lang);
        if (this.menu !== menu) return;
        list.textContent = "";
        if (!options.length) list.append(this.note(t("proofread.noSuggestions")));
        for (const s of options)
          list.append(
            this.button(s, "cm-proofread-suggestion", () => {
              this.apply(issue, { from: issue.from, to: issue.to, insert: s });
              this.offerShortcut(issue.text, s);
            }),
          );
      } else {
        const msg = this.note(ruleMessage(issue.rule));
        msg.classList.add("cm-proofread-message");
        list.append(msg);
        for (const f of issue.fixes)
          list.append(
            this.button(fixLabel(this.view, f), "cm-proofread-suggestion", () =>
              this.apply(issue, f),
            ),
          );
        menu.append(
          list,
          this.button(t("proofread.ignore"), "cm-proofread-action", () => {
            ignoredIssues.add(ignoreKey(issue));
            this.schedule(0);
            if (ruleDismissed(issue.rule)) {
              void setRuleMuted(issue.rule, true);
              toast(t("proofread.learn.ruleMuted", { rule: ruleMessage(issue.rule) }), {
                label: t("proofread.learn.undo"),
                run: () => void setRuleMuted(issue.rule, false),
              });
            }
          }),
          this.button(
            t("proofread.muteRule"),
            "cm-proofread-action",
            () => void setRuleMuted(issue.rule, true),
          ),
          this.languageButton(issue),
        );
      }
      this.position(issue);
    }

    /** "Idioma…": set the language of this paragraph or of the note. */
    languageButton(issue: Placed): HTMLElement {
      return this.button(t("proofread.lang.menu"), "cm-proofread-action", () => {
        this.view.dispatch({ selection: { anchor: issue.from } });
        openLanguageMenu(this.view);
      });
    }

    /** A word ignored often: learn it, or offer to (Ajustes › Corrector). */
    learnWord(word: string): void {
      if (learnWordsAutomatically()) {
        void addWord(word);
        toast(t("proofread.learn.wordAdded", { word }), {
          label: t("proofread.learn.undo"),
          run: () => void removeWord(word),
        });
      } else {
        toast(t("proofread.learn.wordOffer", { word }), {
          label: t("proofread.add"),
          run: () => void addWord(word),
        });
      }
    }

    /** The same correction chosen often: offer it as a text shortcut (never automatic). */
    offerShortcut(wrong: string, right: string): void {
      if (!fixChosen(wrong, right)) return;
      const key = wrong.toLowerCase();
      if (textShortcuts().has(key)) return;
      // "Notium" stays capitalized; "Que" only was because the word typed was.
      const firstUpper = (w: string) => w.charAt(0) !== w.charAt(0).toLowerCase();
      const to = firstUpper(wrong) ? right.charAt(0).toLowerCase() + right.slice(1) : right;
      toast(t("proofread.learn.shortcutOffer", { from: key, to }), {
        label: t("proofread.learn.create"),
        run: () => void setShortcut(key, to),
      });
    }

    position(i: Placed): void {
      const menu = this.menu;
      const coords = this.view.coordsAtPos(i.from);
      if (!menu || !coords) return;
      const w = menu.offsetWidth;
      const h = menu.offsetHeight;
      const left = Math.max(8, Math.min(coords.left, window.innerWidth - w - 8));
      const below = coords.bottom + 6;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, coords.top - h - 6) : below;
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }

    destroy(): void {
      if (this.timer) clearTimeout(this.timer);
      window.removeEventListener(PROOFREAD_CHANGED, this.onChanged);
      this.closeMenu();
    }
  },
  {
    eventHandlers: {
      click(e, view) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const issue = pos == null ? null : issueAt(view, pos);
        if (issue) void this.openMenu(issue);
        else this.closeMenu();
        return false;
      },
      keydown(e) {
        if (e.key === "Escape" && this.menu) {
          this.closeMenu();
          return true;
        }
        return false;
      },
      scroll() {
        this.closeMenu();
        return false;
      },
      blur() {
        // A tap on the menu keeps the focus (mousedown is prevented there).
        this.closeMenu();
      },
    },
  },
);

/** The proofreader: underlines, menu and the system checker switched off while it runs. */
export function proofread(): Extension {
  return [issuesField, checker, textShortcutsExtension()];
}
