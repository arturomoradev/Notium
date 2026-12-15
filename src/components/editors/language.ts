// Language of a note, paragraph or selection for the proofreader, like Word's
// "Set proofing language" (docs/SPELLCHECK_PLAN.md §18). Stored in the text as
// an HTML comment other Markdown apps hide (`LANG_MARK` in prose.ts):
//   <!-- lang: en -->            alone on the first line: the whole note
//   <!-- lang: en --> Text…      at the start of a paragraph: that paragraph
// Here: the marks are drawn as a small chip (raw in source mode) that the caret
// skips and Backspace deletes whole, and a menu
// sets the language of the selected paragraphs or of the whole note.
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { t } from "../../lib/i18n";
import {
  LANG_MARK,
  inlineLang,
  langLine,
  proseLines,
  type ProseLang,
} from "../../lib/proofread/prose";

type Choice = "auto" | "es" | "en";

const mark = (c: Choice) => `<!-- lang: ${c} -->`;
const choiceOf = (l: ProseLang): Choice => l || "auto";

/** Markdown block markers a paragraph mark goes after ("- [ ] ", "> ", "## "…). */
const BLOCK_PREFIX = /^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/;

/** Language the note's first line sets ("" if none). */
export function noteLanguage(doc: string): ProseLang {
  const first = doc.slice(0, doc.indexOf("\n") === -1 ? doc.length : doc.indexOf("\n"));
  return langLine(first) ?? "";
}

/** Set (or with "auto", clear) the language of the whole note. */
export function setNoteLanguage(view: EditorView, choice: Choice): void {
  const doc = view.state.doc;
  const first = doc.line(1);
  const has = langLine(first.text) !== null;
  const insert = choice === "auto" ? "" : `${mark(choice)}\n`;
  const to = has ? Math.min(first.to + 1, doc.length) : 0;
  view.dispatch({
    changes: { from: 0, to, insert },
    userEvent: "input.language",
  });
}

/** Language of the section a line falls in (marks alone on a line above it). */
function sectionAt(view: EditorView, lineNo: number): ProseLang {
  let lang: ProseLang = "";
  for (let n = 1; n < lineNo; n++) {
    const l = langLine(view.state.doc.line(n).text);
    if (l !== null) lang = l;
  }
  return lang;
}

/** Paragraphs (first document line of each) touched by the selection. */
function selectedParagraphs(view: EditorView): number[] {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const firsts = new Set<number>();
  for (const p of proseLines(doc.toString())) {
    const end = p.from + p.text.length;
    if (end >= sel.from && p.from <= sel.to) firsts.add(doc.lineAt(p.from).number);
  }
  // The caret on an empty or non-prose line: its own line.
  if (!firsts.size) firsts.add(doc.lineAt(sel.head).number);
  return [...firsts].sort((a, b) => a - b);
}

/** Language of the paragraph at the caret, as the checker sees it. */
function paragraphLanguage(view: EditorView): ProseLang {
  const [n] = selectedParagraphs(view);
  const line = view.state.doc.line(n);
  return inlineLang(line.text) ?? sectionAt(view, n);
}

/** Set the language of every paragraph the selection touches. */
export function setParagraphLanguage(view: EditorView, choice: Choice): void {
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const n of selectedParagraphs(view)) {
    const line = view.state.doc.line(n);
    if (langLine(line.text) !== null) continue;
    // Drop the paragraph's own mark, then add one if it differs from its section.
    const own: { from: number; to: number; insert: string }[] = [];
    const re = new RegExp(LANG_MARK.source, "gi");
    for (const m of line.text.matchAll(re))
      own.push({ from: line.from + m.index, to: line.from + m.index + m[0].length, insert: "" });
    if (choice !== choiceOf(sectionAt(view, n))) {
      const at = line.from + (BLOCK_PREFIX.exec(line.text)?.[0].length ?? 0);
      const insert = `${mark(choice)} `;
      const same = own.find((c) => c.from === at);
      if (same) same.insert = insert;
      else own.push({ from: at, to: at, insert });
    }
    changes.push(...own.sort((a, b) => a.from - b.from));
  }
  if (changes.length) view.dispatch({ changes, userEvent: "input.language" });
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

let menuEl: HTMLElement | null = null;

function closeMenu(): void {
  menuEl?.remove();
  menuEl = null;
  document.removeEventListener("mousedown", outside, true);
}

function outside(e: MouseEvent): void {
  if (menuEl && !menuEl.contains(e.target as Node)) closeMenu();
}

/** Open the "Idioma" menu at the caret: the selected paragraphs and the whole note. */
export function openLanguageMenu(view: EditorView): boolean {
  closeMenu();
  const menu = document.createElement("div");
  menu.className = "cm-proofread-menu cm-language-menu";
  menu.setAttribute("role", "menu");
  menu.addEventListener("mousedown", (e) => e.preventDefault());
  const choices: [Choice, string][] = [
    ["auto", t("proofread.lang.auto")],
    ["es", t("proofread.lang.es")],
    ["en", t("proofread.lang.en")],
  ];
  const section = (title: string, current: Choice, apply: (c: Choice) => void) => {
    const head = document.createElement("div");
    head.className = "cm-proofread-message";
    head.textContent = title;
    const row = document.createElement("div");
    row.className = "cm-language-row";
    for (const [c, label] of choices) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(c === current));
      if (c === current) b.classList.add("active");
      b.addEventListener("click", () => {
        apply(c);
        closeMenu();
        view.focus();
      });
      row.append(b);
    }
    menu.append(head, row);
  };
  const sel = view.state.selection.main;
  const many = selectedParagraphs(view).length > 1;
  section(
    sel.empty || !many ? t("proofread.lang.paragraph") : t("proofread.lang.selection"),
    choiceOf(paragraphLanguage(view)),
    (c) => setParagraphLanguage(view, c),
  );
  section(t("proofread.lang.note"), choiceOf(noteLanguage(view.state.doc.toString())), (c) =>
    setNoteLanguage(view, c),
  );
  document.body.appendChild(menu);
  menuEl = menu;
  const coords = view.coordsAtPos(sel.head);
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const x = coords ? coords.left : window.innerWidth / 2 - w / 2;
  const below = coords ? coords.bottom + 6 : window.innerHeight / 3;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  menu.style.top = `${below + h > window.innerHeight - 8 && coords ? Math.max(8, coords.top - h - 6) : below}px`;
  setTimeout(() => document.addEventListener("mousedown", outside, true));
  return true;
}

// ---------------------------------------------------------------------------
// Marks drawn as chips
// ---------------------------------------------------------------------------

class LangChip extends WidgetType {
  readonly lang: ProseLang;
  // No parameter property: the plain-Node tests only strip types.
  constructor(lang: ProseLang) {
    super();
    this.lang = lang;
  }
  eq(other: LangChip): boolean {
    return other.lang === this.lang;
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-lang-chip";
    el.textContent = this.lang ? this.lang.toUpperCase() : "AUTO";
    el.title = t("proofread.lang.title");
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(el);
      view.dispatch({ selection: { anchor: pos } });
      openLanguageMenu(view);
    });
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function chips(view: EditorView, source: boolean): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  if (source) return builder.finish();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      // Always a chip (the raw mark only in source mode): showing it under the
      // caret would shift the text the user is clicking.
      if (line.text.includes("<!--")) {
        const re = new RegExp(LANG_MARK.source, "gi");
        for (const m of line.text.matchAll(re)) {
          const a = line.from + m.index;
          const lang = inlineLang(m[0]) ?? "";
          builder.add(a, a + m[0].length, Decoration.replace({ widget: new LangChip(lang) }));
        }
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** Draw language marks as chips, except in source mode. */
export function languageMarks(getMode: () => string): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      mode: string;
      constructor(view: EditorView) {
        this.mode = getMode();
        this.decorations = chips(view, this.mode === "source");
      }
      update(u: ViewUpdate): void {
        const mode = getMode();
        if (u.docChanged || u.viewportChanged || mode !== this.mode) {
          this.mode = mode;
          this.decorations = chips(u.view, mode === "source");
        }
      }
      destroy(): void {
        closeMenu();
      }
    },
    {
      decorations: (v) => v.decorations,
      // The caret skips a chip and Backspace deletes it whole.
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
    },
  );
}
