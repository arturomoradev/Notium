// Formatting-toolbar contract for the Markdown editor (CodeMirror 6).
import type { EditorView } from "@codemirror/view";
import { t } from "../../lib/i18n";
import { recalcFormulas } from "./calc/calcExtension";
import { openLanguageMenu } from "./language";
import { pasteLink } from "./widgets/linkActions";
import { sciCalc } from "./calc/sciCalcStore.svelte";
import {
  cursorCharLeft,
  cursorCharRight,
  cursorDocEnd,
  cursorDocStart,
  cursorLineDown,
  cursorLineUp,
  deleteLine,
  moveLineDown,
  moveLineUp,
} from "@codemirror/commands";

export type ViewCommand = (view: EditorView) => boolean | void;

export interface FormattingEngine {
  undo(): void;
  redo(): void;
  noteLink(): void;
  embed(): void;
  tag(): void;
  attachment(): void;
  headingCycle(): void;
  bold(): void;
  italic(): void;
  strike(): void;
  highlight(): void;
  code(): void;
  blockquote(): void;
  externalLink(): void;
  bulletList(): void;
  orderedList(): void;
  taskList(): void;
  indent(): void;
  outdent(): void;
  insertTable(): void;
  codeBlock(): void;
  horizontalRule(): void;
  /** 0 removes the heading. */
  setHeading(level: number): void;
  /** Toggle an inline marker (`$`, `%%`…) around the selection. */
  wrap(marker: string): void;
  /** Replace the selection with `text`, caret `cursorOffset` chars into it. */
  insertText(text: string, cursorOffset: number): void;
  /** Run a raw CodeMirror command on the view. */
  exec(cmd: ViewCommand): void;
  addMarkdownRow?(): void;
  addMarkdownColumn?(): void;
  deleteMarkdownRow?(): void;
  deleteMarkdownColumn?(): void;
  deleteMarkdownTable?(): void;
  /** Σ: `=SUM(…)` of the numbers above (or left of) the table cell at the caret. */
  tableAutoSum?(): void;
  /** Copies the table at the caret with its formulas replaced by their values. */
  copyTableValues?(): void;
  insertAttachment?(path: string, mime: string): void;
}

export interface ToolbarAction {
  id: string;
  title: string;
  icon?: string;
  run: () => void;
  active?: boolean;
}

export interface ToolbarCommand {
  id: string;
  title: string;
  icon: string;
  /** `configure` has no engine action: the store opens the config panel. */
  run?: (e: FormattingEngine) => void;
}

const clearFormatting: ViewCommand = (v) => {
  const sel = v.state.selection.main;
  const line = v.state.doc.lineAt(sel.head);
  const [from, to] = sel.empty ? [line.from, line.to] : [sel.from, sel.to];
  const text = v.state.sliceDoc(from, to).replace(/\*\*|~~|==|%%|\*|`|\$/g, "");
  v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
};

const footnote: ViewCommand = (v) => {
  const doc = v.state.doc.toString();
  let n = 1;
  while (doc.includes(`[^${n}]`)) n++;
  const ref = `[^${n}]`;
  const def = `${doc.endsWith("\n") ? "" : "\n"}\n${ref}: `;
  v.dispatch({
    changes: [
      { from: v.state.selection.main.to, insert: ref },
      { from: doc.length, insert: def },
    ],
    selection: { anchor: doc.length + ref.length + def.length },
    scrollIntoView: true,
  });
};

const selectedText = (v: EditorView) =>
  v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to);

const copy: ViewCommand = (v) =>
  void navigator.clipboard?.writeText(selectedText(v)).catch(() => {});
// Delete only once the text is safely on the clipboard.
const cut: ViewCommand = (v) => {
  const text = selectedText(v);
  if (text)
    void navigator.clipboard
      ?.writeText(text)
      .then(() => v.dispatch(v.state.replaceSelection("")))
      .catch(() => {});
};
const paste: ViewCommand = (v) =>
  void navigator.clipboard
    ?.readText()
    .then((t) => {
      if (!pasteLink(v, t)) v.dispatch(v.state.replaceSelection(t), { scrollIntoView: true });
    })
    .catch(() => {});

const toggleCalculator: ViewCommand = () => sciCalc.setOpen(!sciCalc.open);

const toggleKeyboard: ViewCommand = (v) => (v.hasFocus ? v.contentDOM.blur() : v.focus());

const now = () => new Date();
const insertNow = (e: FormattingEngine, s: string) => e.insertText(s, s.length);

/** Every command the toolbar can show, in "available commands" order. */
export const TOOLBAR_COMMANDS: ToolbarCommand[] = [
  { id: "undo", title: t("tb.undo"), icon: "undo", run: (e) => e.undo() },
  { id: "redo", title: t("tb.redo"), icon: "redo", run: (e) => e.redo() },
  { id: "note-link", title: t("tb.note-link"), icon: "note-link", run: (e) => e.noteLink() },
  { id: "embed", title: t("tb.embed"), icon: "embed", run: (e) => e.embed() },
  { id: "tag", title: t("tb.tag"), icon: "tag", run: (e) => e.tag() },
  { id: "attachment", title: t("tb.attachment"), icon: "attachment", run: (e) => e.attachment() },
  { id: "heading", title: t("tb.heading"), icon: "heading", run: (e) => e.headingCycle() },
  { id: "bold", title: t("tb.bold"), icon: "bold", run: (e) => e.bold() },
  { id: "italic", title: t("tb.italic"), icon: "italic", run: (e) => e.italic() },
  { id: "strike", title: t("tb.strike"), icon: "strike", run: (e) => e.strike() },
  { id: "highlight", title: t("tb.highlight"), icon: "highlight", run: (e) => e.highlight() },
  { id: "code", title: t("tb.code"), icon: "code", run: (e) => e.code() },
  { id: "quote", title: t("tb.quote"), icon: "quote", run: (e) => e.blockquote() },
  { id: "comment", title: t("tb.comment"), icon: "percent", run: (e) => e.wrap("%%") },
  { id: "link", title: t("tb.link"), icon: "link", run: (e) => e.externalLink() },
  {
    id: "bullet-list",
    title: t("tb.bullet-list"),
    icon: "bullet-list",
    run: (e) => e.bulletList(),
  },
  {
    id: "ordered-list",
    title: t("tb.ordered-list"),
    icon: "ordered-list",
    run: (e) => e.orderedList(),
  },
  { id: "checklist", title: t("tb.checklist"), icon: "checklist", run: (e) => e.taskList() },
  { id: "indent", title: t("tb.indent"), icon: "indent", run: (e) => e.indent() },
  { id: "outdent", title: t("tb.outdent"), icon: "outdent", run: (e) => e.outdent() },
  {
    id: "math-pad",
    title: t("tb.math-pad"),
    icon: "calculator",
    run: (e) => e.exec(toggleCalculator),
  },
  { id: "configure", title: t("tb.configure"), icon: "wrench" },
  {
    id: "remove-heading",
    title: t("tb.remove-heading"),
    icon: "heading",
    run: (e) => e.setHeading(0),
  },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({
    id: `h${n}`,
    title: t("tb.h", { n }),
    icon: "heading",
    run: (e: FormattingEngine) => e.setHeading(n),
  })),
  { id: "math", title: t("tb.math"), icon: "sigma", run: (e) => e.wrap("$") },
  {
    id: "clear-format",
    title: t("tb.clear-format"),
    icon: "eraser",
    run: (e) => e.exec(clearFormatting),
  },
  {
    id: "callout",
    title: t("tb.callout"),
    icon: "quote",
    run: (e) => e.insertText("> [!note]\n> ", 12),
  },
  { id: "codeblock", title: t("tb.codeblock"), icon: "code", run: (e) => e.codeBlock() },
  { id: "hr", title: t("tb.hr"), icon: "minus", run: (e) => e.horizontalRule() },
  {
    id: "math-block",
    title: t("tb.math-block"),
    icon: "sigma",
    run: (e) => e.insertText("$$\n\n$$", 3),
  },
  { id: "recalc", title: t("tb.recalc"), icon: "sync", run: (e) => e.exec(recalcFormulas) },
  {
    id: "language",
    title: t("tb.language"),
    icon: "translate",
    run: (e) => e.exec(openLanguageMenu),
  },
  { id: "table", title: t("tb.table"), icon: "table", run: (e) => e.insertTable() },
  { id: "footnote", title: t("tb.footnote"), icon: "superscript", run: (e) => e.exec(footnote) },
  { id: "line-up", title: t("tb.line-up"), icon: "arrow-up", run: (e) => e.exec(moveLineUp) },
  {
    id: "line-down",
    title: t("tb.line-down"),
    icon: "arrow-down",
    run: (e) => e.exec(moveLineDown),
  },
  { id: "caret-up", title: t("tb.caret-up"), icon: "chevron-up", run: (e) => e.exec(cursorLineUp) },
  {
    id: "caret-down",
    title: t("tb.caret-down"),
    icon: "chevron-down",
    run: (e) => e.exec(cursorLineDown),
  },
  {
    id: "caret-left",
    title: t("tb.caret-left"),
    icon: "chevron-left",
    run: (e) => e.exec(cursorCharLeft),
  },
  {
    id: "caret-right",
    title: t("tb.caret-right"),
    icon: "chevron-right",
    run: (e) => e.exec(cursorCharRight),
  },
  {
    id: "doc-start",
    title: t("tb.doc-start"),
    icon: "chevrons-up",
    run: (e) => e.exec(cursorDocStart),
  },
  {
    id: "doc-end",
    title: t("tb.doc-end"),
    icon: "chevrons-down",
    run: (e) => e.exec(cursorDocEnd),
  },
  {
    id: "keyboard",
    title: t("tb.keyboard"),
    icon: "keyboard",
    run: (e) => e.exec(toggleKeyboard),
  },
  { id: "delete-line", title: t("tb.delete-line"), icon: "trash", run: (e) => e.exec(deleteLine) },
  {
    id: "table-add-row",
    title: t("tb.table-add-row"),
    icon: "table-add-row",
    run: (e) => e.addMarkdownRow?.(),
  },
  {
    id: "table-add-col",
    title: t("tb.table-add-col"),
    icon: "table-add-col",
    run: (e) => e.addMarkdownColumn?.(),
  },
  {
    id: "table-del-row",
    title: t("tb.table-del-row"),
    icon: "table-del-row",
    run: (e) => e.deleteMarkdownRow?.(),
  },
  {
    id: "table-del-col",
    title: t("tb.table-del-col"),
    icon: "table-del-col",
    run: (e) => e.deleteMarkdownColumn?.(),
  },
  {
    id: "table-sum",
    title: t("tb.table-sum"),
    icon: "sigma",
    run: (e) => e.tableAutoSum?.(),
  },
  {
    id: "table-values",
    title: t("tb.table-values"),
    icon: "copy",
    run: (e) => e.copyTableValues?.(),
  },
  {
    id: "table-delete",
    title: t("tb.table-delete"),
    icon: "table-delete",
    run: (e) => e.deleteMarkdownTable?.(),
  },
  { id: "cut", title: t("tb.cut"), icon: "scissors", run: (e) => e.exec(cut) },
  { id: "copy", title: t("tb.copy"), icon: "copy", run: (e) => e.exec(copy) },
  { id: "paste", title: t("tb.paste"), icon: "clipboard", run: (e) => e.exec(paste) },
  {
    id: "date",
    title: t("tb.date"),
    icon: "calendar",
    run: (e) => insertNow(e, now().toLocaleDateString("sv-SE")),
  },
  {
    id: "time",
    title: t("tb.time"),
    icon: "clock",
    run: (e) => insertNow(e, now().toTimeString().slice(0, 5)),
  },
];

export const COMMANDS_BY_ID = new Map(TOOLBAR_COMMANDS.map((c) => [c.id, c]));

/** Obsidian-mobile default: everything up to and including `configure`. */
export const DEFAULT_TOOLBAR = TOOLBAR_COMMANDS.slice(
  0,
  TOOLBAR_COMMANDS.findIndex((c) => c.id === "configure") + 1,
).map((c) => c.id);
