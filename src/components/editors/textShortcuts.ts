// Text shortcuts of the writing profile (docs/SPELLCHECK_PLAN.md §4): typing a
// shortcut followed by a space or a punctuation mark replaces it, like a phone
// keyboard ("q" → "que"). Backspace right after brings the shortcut back.
import { syntaxTree } from "@codemirror/language";
import {
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type Extension,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { textShortcuts } from "../../lib/proofread/client";
import { expansionOf } from "../../lib/proofread/shortcuts";

/** Characters that end a shortcut. */
const BOUNDARY = /^[\s.,;:!?)\]»”"'…]$/u;
/** Opening marks kept in front of a shortcut: "(q " → "(que ". */
const OPENING = /^[¿¡(«“"'[]+/u;
/** Syntax nodes where text is not prose: never expanded there. */
const NOT_PROSE = /Code|URL|Link|Image|HTML|Comment|Math|Frontmatter|Tag|Autolink/;

/** The last expansion, while Backspace can still undo it. */
interface Expansion {
  from: number;
  /** End of the expansion plus the boundary character. */
  to: number;
  /** Shortcut and boundary as typed. */
  original: string;
}

const expanded = StateEffect.define<Expansion>();

const lastExpansion = StateField.define<Expansion | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(expanded)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
});

function inProse(state: EditorState, pos: number): boolean {
  for (
    let node: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(pos, -1);
    node;
  ) {
    if (NOT_PROSE.test(node.name)) return false;
    node = node.parent as typeof node;
  }
  return true;
}

function expand(tr: Transaction): Transaction | readonly (Transaction | TransactionSpec)[] {
  if (!tr.docChanged || !tr.isUserEvent("input.type")) return tr;
  const shortcuts = textShortcuts();
  if (!shortcuts.size) return tr;
  let insert: { fromA: number; end: number; text: string } | null = null;
  let changes = 0;
  tr.changes.iterChanges((fromA, _toA, fromB, toB, text) => {
    changes++;
    insert = { fromA, end: toB, text: text.toString() };
  });
  // One change ending with a boundary: a key press, or an Android keyboard
  // committing "q" + space as one replacement.
  const ins = insert as { fromA: number; end: number; text: string } | null;
  if (changes !== 1 || !ins || !ins.text) return tr;
  const boundary = ins.text.slice(-1);
  if (!BOUNDARY.test(boundary)) return tr;
  const doc = tr.newDoc;
  const wordEnd = ins.end - 1;
  const line = doc.lineAt(wordEnd);
  const before = doc.sliceString(line.from, wordEnd);
  const token = /\S+$/u.exec(before)?.[0];
  if (!token) return tr;
  const lead = OPENING.exec(token)?.[0] ?? "";
  const word = token.slice(lead.length);
  if (!word) return tr;
  const to = expansionOf(word, shortcuts);
  if (to === null || to === word) return tr;
  const from = wordEnd - word.length;
  // The word must sit in prose, judged on the document before this input.
  const startPos = Math.min(ins.fromA, tr.startState.doc.length);
  if (!inProse(tr.startState, startPos)) return tr;
  return [
    tr,
    {
      changes: { from, to: wordEnd, insert: to },
      sequential: true,
      effects: expanded.of({
        from,
        to: from + to.length + boundary.length,
        original: word + boundary,
      }),
      userEvent: "input.shortcut",
    },
  ];
}

function undoExpansion(view: EditorView): boolean {
  const last = view.state.field(lastExpansion, false);
  const sel = view.state.selection.main;
  if (!last || !sel.empty || sel.head !== last.to) return false;
  view.dispatch({
    changes: { from: last.from, to: last.to, insert: last.original },
    selection: { anchor: last.from + last.original.length },
    userEvent: "delete.shortcut",
  });
  return true;
}

export function textShortcutsExtension(): Extension {
  return [
    lastExpansion,
    EditorState.transactionFilter.of(expand),
    Prec.highest(keymap.of([{ key: "Backspace", run: undoExpansion }])),
  ];
}
