import { EditorState, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";
import type { MarkdownViewMode } from "../markdownEngine";
import { editBlockEffect, editingBlockField, forceDecorationsEffect } from "./caches";

const PERSISTENT_LANGS = new Set(["mermaid", "math", "latex", "tex"]);
import { isolateMarkdownFrontmatter } from "../markdownFormatting";
import { collectNamedTables, tableNameAfter } from "../calc/tableCalc";
import {
  BulletWidget,
  CheckboxWidget,
  NumberWidget,
  TaskMenuWidget,
  TaskMetaChipWidget,
} from "./listWidgets";
import { parseTaskLine, type ParsedTask } from "../../../lib/tasks/taskMeta";
import { imageProtection } from "./imageActions";
import { findFormulas, latexTokens } from "./latexHighlight";
import { linkActions } from "./linkActions";
import {
  findBareUrls,
  findLinks,
  findMarkdownLinks,
  type LinkSpan,
} from "../../../lib/links/externalLinks";
import { findInlineMarks } from "./inlineMarks";
import {
  AttachmentWidget,
  ExternalImageWidget,
  isImagePath,
  MarkdownLinkWidget,
  NoteEmbedWidget,
  WikiLinkWidget,
} from "./linkAndEmbedWidgets";
import {
  CalloutWidget,
  CodeBlockWidget,
  MarkdownTableWidget,
  type TableWidgetContext,
  MathWidget,
  MathPreviewWidget,
  MermaidDiagramWidget,
  fillMathPreview,
} from "./blockWidgets";

export function addInlineMark(
  lineStart: number,
  text: string,
  re: RegExp,
  markerLen: number,
  cls: string,
  decos: { from: number; to: number; value: Decoration }[],
  isOccupied: (from: number, to: number) => boolean,
  occupy: (from: number, to: number) => void,
): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const inner = m[1];
    if (!inner) continue;
    const localFrom = m.index;
    const localTo = m.index + m[0].length;
    if (isOccupied(localFrom, localTo)) continue;
    occupy(localFrom, localTo);
    const innerStart = m.index + m[0].indexOf(inner);
    const innerEnd = innerStart + inner.length;
    decos.push(
      Decoration.replace({}).range(lineStart + innerStart - markerLen, lineStart + innerStart),
    );
    decos.push(Decoration.mark({ class: cls }).range(lineStart + innerStart, lineStart + innerEnd));
    decos.push(
      Decoration.replace({}).range(lineStart + innerEnd, lineStart + innerEnd + markerLen),
    );
  }
}

/** Colours the LaTeX `source` that starts at `at` in the document. */
function addLatexColors(
  decos: { from: number; to: number; value: Decoration }[],
  at: number,
  source: string,
) {
  for (const { from, to, kind } of latexTokens(source)) {
    decos.push(Decoration.mark({ class: `cm-tex cm-tex-${kind}` }).range(at + from, at + to));
  }
}

export function buildLiveDecorations(
  state: EditorState,
  mode: MarkdownViewMode,
  onLinkActivate: (target: string) => void,
): DecorationSet {
  // Named tables of the note (`^ventas`), read once per redraw and only if a formula needs them.
  let named: Map<string, string[][]> | null = null;
  const namedTables = () => {
    if (!named) {
      const all: string[] = [];
      for (let n = 1; n <= doc.lines; n++) all.push(doc.line(n).text);
      named = collectNamedTables(all);
    }
    return named;
  };
  const tableContext = (rows: string[], last: number): TableWidgetContext => {
    const after: string[] = [];
    for (let n = last + 1; n <= Math.min(doc.lines, last + 2); n++) after.push(doc.line(n).text);
    const name = tableNameAfter(["", ...after], 0) ?? undefined;
    if (!rows.some((r) => r.includes("!"))) return { name, deps: "" };
    const tables = namedTables();
    return { name, tables, deps: JSON.stringify([...tables]) };
  };
  const decos: { from: number; to: number; value: Decoration }[] = [];
  const doc = state.doc;

  // YAML frontmatter stays raw (its `---` fences are not horizontal rules).
  let firstLine = 1;
  if (doc.line(1).text === "---") {
    const { envelope } = isolateMarkdownFrontmatter(doc.toString());
    if (envelope) firstLine = doc.lineAt(envelope.length).number;
  }

  if (mode === "source") {
    const lines: string[] = [];
    for (let n = firstLine; n <= doc.lines; n++) lines.push(doc.line(n).text);
    for (const { row, from, to } of findFormulas(lines)) {
      addLatexColors(decos, doc.line(firstLine + row).from + from, lines[row].slice(from, to));
    }
    let inFence = false;
    for (let i = 1; i <= doc.lines; i++) {
      const line = doc.line(i);
      const fence = /^\s*```/.test(line.text);
      if (!fence && !inFence) {
        const code = [...line.text.matchAll(/`[^`\n]+?`/g)].map((c) => [
          c.index,
          c.index + c[0].length,
        ]);
        for (const url of findBareUrls(line.text)) {
          if (code.some(([a, b]) => url.from < b && url.to > a)) continue;
          decos.push(urlMark(line.from, url, false));
        }
      }
      if (fence) inFence = !inFence;
      const wikiRe = /(?<!!)\[\[([^\[\]\n]+)\]\]/g;
      let m: RegExpExecArray | null;
      while ((m = wikiRe.exec(line.text))) {
        decos.push(
          Decoration.mark({ class: "cm-wiki-link" }).range(
            line.from + m.index,
            line.from + m.index + m[0].length,
          ),
        );
      }
    }
    return Decoration.set(decos, true);
  }

  const head = state.selection.main.head;
  const cursorLine = state.doc.lineAt(head).number;
  const revealLine = mode === "reading" ? -1 : cursorLine;
  // Diagrams, display formulas and tables stay rendered; only their edit button shows the source.
  const editable = mode !== "reading";
  const editing = state.field(editingBlockField, false) ?? null;

  for (let i = firstLine; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;
    const start = line.from;
    const reveal = i === revealLine;
    // Cursor column on the active line (-1 elsewhere): only the element under it shows raw.
    const col = reveal ? head - start : -1;

    const fenceOpen = /^(\s*)```\s*([\w+#.-]*)\s*$/.exec(text);
    if (fenceOpen) {
      let last = i + 1;
      while (last <= doc.lines && !/^\s*```\s*$/.test(doc.line(last).text)) last++;
      if (last <= doc.lines) {
        const lang = (fenceOpen[2] ?? "").toLowerCase();
        const persistent = PERSISTENT_LANGS.has(lang);
        const cursorInside =
          mode !== "reading" &&
          (persistent ? editing?.from === start : cursorLine >= i && cursorLine <= last);
        if (cursorInside) {
          for (let row = i; row <= last; row++) {
            decos.push(Decoration.line({ class: "cm-code-line" }).range(doc.line(row).from));
          }
          if (persistent && MATH_LANGS.has(lang)) {
            for (let row = i + 1; row < last; row++) {
              addLatexColors(decos, doc.line(row).from, doc.line(row).text);
            }
            decos.push(mathPreview(blockBody(doc, i + 1, last), doc.line(last).to));
          }
        } else {
          const bodyLines: string[] = [];
          for (let row = i + 1; row < last; row++) bodyLines.push(doc.line(row).text);
          const body = bodyLines.join("\n");
          const blockTo = doc.line(last).to;
          if (MATH_LANGS.has(lang)) {
            decos.push(
              Decoration.replace({
                widget: new MathWidget(start, body, true, blockTo, editable),
                block: true,
              }).range(start, blockTo),
            );
          } else if (lang === "mermaid") {
            decos.push(
              Decoration.replace({
                widget: new MermaidDiagramWidget(start, body, blockTo, editable),
                block: true,
              }).range(start, blockTo),
            );
          } else {
            decos.push(
              Decoration.replace({
                widget: new CodeBlockWidget(start, lang, body),
                block: true,
              }).range(start, blockTo),
            );
          }
        }
        i = last;
        continue;
      }
      // Unclosed fence: the rest of the note is code, so leave it raw.
      break;
    }

    if (/^\s*\$\$\s*$/.test(text)) {
      let last = i + 1;
      while (last <= doc.lines && !/^\s*\$\$\s*$/.test(doc.line(last).text)) last++;
      if (last <= doc.lines) {
        if (editable && editing?.from === start) {
          for (let row = i; row <= last; row++) {
            decos.push(Decoration.line({ class: "cm-math-source" }).range(doc.line(row).from));
            addLatexColors(decos, doc.line(row).from, doc.line(row).text);
          }
          decos.push(mathPreview(blockBody(doc, i + 1, last), doc.line(last).to));
        } else {
          const bodyLines: string[] = [];
          for (let row = i + 1; row < last; row++) bodyLines.push(doc.line(row).text);
          decos.push(
            Decoration.replace({
              widget: new MathWidget(
                start,
                bodyLines.join("\n"),
                true,
                doc.line(last).to,
                editable,
              ),
              block: true,
            }).range(start, doc.line(last).to),
          );
        }
        i = last;
        continue;
      }
    }

    // While being edited, a display formula with its `$$` fences still on the line (even an empty
    // `$$$$` once everything inside was deleted) keeps its live preview.
    const editingHere = editable && editing?.from === start;
    const editedDisplayMath = editingHere ? /^\s*\$\$([^$\n]*)\$\$\s*$/.exec(text) : null;
    if (editedDisplayMath) {
      decos.push(Decoration.line({ class: "cm-math-source" }).range(start));
      addLatexColors(decos, start, text);
      decos.push(mathPreview(editedDisplayMath[1], line.to));
      continue;
    }
    const singleLineDisplayMath = /^\s*\$\$([^$\n]+)\$\$\s*$/.exec(text);
    if (singleLineDisplayMath && !editingHere) {
      decos.push(
        Decoration.replace({
          widget: new MathWidget(start, singleLineDisplayMath[1], true, line.to, editable),
          block: true,
        }).range(start, line.to),
      );
      continue;
    }

    const calloutMatch = /^\s*>\s*\[!([A-Za-z0-9_-]+)\]([+-]?)\s*(.*)$/.exec(text);
    if (calloutMatch) {
      let last = i;
      while (last < doc.lines && /^\s*>/.test(doc.line(last + 1).text)) last++;
      const cursorInside = mode !== "reading" && cursorLine >= i && cursorLine <= last;
      if (!cursorInside) {
        const bodyLines: string[] = [];
        for (let row = i + 1; row <= last; row++) {
          bodyLines.push(doc.line(row).text.replace(/^\s*>\s?/, ""));
        }
        const foldSign = (
          calloutMatch[2] === "+" || calloutMatch[2] === "-" ? calloutMatch[2] : ""
        ) as "" | "+" | "-";
        decos.push(
          Decoration.replace({
            widget: new CalloutWidget(
              start,
              calloutMatch[1],
              foldSign,
              calloutMatch[3] ?? "",
              bodyLines,
            ),
            block: true,
          }).range(start, doc.line(last).to),
        );
        i = last;
        continue;
      }
    }

    const isTableStart =
      text.trimStart().startsWith("|") &&
      (i === 1 ||
        !doc
          .line(i - 1)
          .text.trimStart()
          .startsWith("|"));
    if (isTableStart) {
      let last = i;
      while (
        last < doc.lines &&
        doc
          .line(last + 1)
          .text.trimStart()
          .startsWith("|")
      )
        last++;
      if (last > i && !(editable && editing?.from === start)) {
        const rows: string[] = [];
        for (let row = i; row <= last; row++) rows.push(doc.line(row).text);
        const ctx = tableContext(rows, last);
        decos.push(
          Decoration.replace({
            widget: new MarkdownTableWidget(start, doc.line(last).to, rows, editable, ctx),
            block: true,
          }).range(start, doc.line(last).to),
        );
        // `^ventas` under the table names it for formulas in other tables. The name is shown and
        // edited in the box above the table, so the line itself is hidden.
        if (ctx.name) {
          for (const n of [last + 1, last + 2]) {
            if (n <= doc.lines && /^\s*\^/.test(doc.line(n).text)) {
              const nameLine = doc.line(n);
              decos.push(Decoration.replace({ block: true }).range(nameLine.from, nameLine.to));
              break;
            }
          }
        }
        i = last;
        continue;
      }
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(text)) {
      decos.push(Decoration.line({ class: "cm-hr" }).range(start));
      if (!reveal) decos.push(Decoration.replace({}).range(start, line.to));
      continue;
    }

    const occupied: [number, number][] = [];
    const isOccupied = (from: number, to: number): boolean =>
      occupied.some(([a, b]) => from < b && to > a);
    const occupy = (from: number, to: number): void => {
      occupied.push([from, to]);
    };

    let task: ParsedTask | null = null;
    let m = /^(#{1,6})\s+/.exec(text);
    const isHeading = !!m;
    // List/quote markers show raw only while the cursor sits inside them.
    const hidePrefix = (len: number): boolean => col < 0 || col >= len;
    if (m) {
      const level = m[1].length;
      decos.push(Decoration.line({ class: `cm-h cm-h${level}` }).range(start));
      if (!reveal) {
        occupy(0, m[0].length);
        decos.push(Decoration.replace({}).range(start, start + m[0].length));
      }
    } else if ((m = /^(\s*)>\s?/.exec(text))) {
      decos.push(Decoration.line({ class: "cm-blockquote" }).range(start));
      occupy(0, m[0].length);
      if (hidePrefix(m[0].length)) {
        decos.push(Decoration.replace({}).range(start + m[1].length, start + m[0].length));
      }
    } else if ((m = /^(\s*)- \[([ xX])\]\s+/.exec(text))) {
      task = parseTaskLine(text);
      occupy(0, m[0].length);
      if (m[2] !== " " && start + m[0].length < line.to) {
        decos.push(Decoration.mark({ class: "cm-strike" }).range(start + m[0].length, line.to));
      }
      if (hidePrefix(m[0].length)) {
        const checkPos = start + m[1].length + 3;
        decos.push(
          Decoration.replace({
            widget: new CheckboxWidget(checkPos, m[2].toLowerCase() === "x"),
          }).range(start, start + m[0].length),
        );
      }
    } else if ((m = /^(\s*)[-*+]\s+/.exec(text))) {
      occupy(0, m[0].length);
      if (hidePrefix(m[0].length)) {
        decos.push(
          Decoration.replace({ widget: new BulletWidget() }).range(
            start + m[1].length,
            start + m[0].length,
          ),
        );
      }
    } else if ((m = /^(\s*)\d+[.)]\s+/.exec(text))) {
      occupy(0, m[0].length);
      if (hidePrefix(m[0].length)) {
        const marker = /\d+[.)]/.exec(m[0])?.[0] ?? "1.";
        decos.push(
          Decoration.replace({ widget: new NumberWidget(marker) }).range(
            start + m[1].length,
            start + m[0].length,
          ),
        );
      }
    }

    // Headings keep whole-line reveal.
    if (reveal && isHeading) {
      const codeRe = /`([^`\n]+?)`/g;
      let cm: RegExpExecArray | null;
      while ((cm = codeRe.exec(text))) {
        occupy(cm.index, cm.index + cm[0].length);
      }
      const wikiRe = /(?<!!)\[\[([^\[\]\n]+)\]\]/g;
      let wm: RegExpExecArray | null;
      while ((wm = wikiRe.exec(text))) {
        const localFrom = wm.index;
        const localTo = wm.index + wm[0].length;
        if (isOccupied(localFrom, localTo)) continue;
        occupy(localFrom, localTo);
        decos.push(
          Decoration.mark({ class: "cm-wiki-link" }).range(start + localFrom, start + localTo),
        );
      }
      for (const link of findLinks(text, occupied)) {
        if (link.label === undefined) decos.push(urlMark(start, link, false));
      }
      continue;
    }

    const inlineFrom = occupied.length;
    const inlineMath: [number, number, string][] = [];
    const lineDecosFrom = decos.length;
    // Images stay rendered while the caret touches them (see imageActions).
    const images: [number, number][] = [];

    // 0. Task due date / reminder tokens become chips, and every task gets its ⋮ menu.
    if (task) {
      for (const tk of task.tokens) {
        if (isOccupied(tk.from, tk.to)) continue;
        occupy(tk.from, tk.to);
        decos.push(
          Decoration.replace({
            widget: new TaskMetaChipWidget(tk.kind, task.meta, task.checked, task.done),
          }).range(start + tk.from, start + tk.to),
        );
      }
      // The ⋮ sits at the right edge of the line (CSS), which keeps room for it.
      decos.push(Decoration.line({ class: "cm-task-line" }).range(start));
      decos.push(Decoration.widget({ widget: new TaskMenuWidget(), side: 1 }).range(line.to));
    }

    // 1. Inline code first so backtick-wrapped examples (`[[#Sección]]`, `$x$`, etc.) are protected
    addInlineMark(start, text, /`([^`\n]+?)`/g, 1, "cm-inline-code", decos, isOccupied, occupy);

    // 2. Wiki embeds `![[...]]`
    const embedRe = /!\[\[([^\[\]\n]+)\]\]/g;
    let embedMatch: RegExpExecArray | null;
    while ((embedMatch = embedRe.exec(text))) {
      const localFrom = embedMatch.index;
      const localTo = embedMatch.index + embedMatch[0].length;
      if (isOccupied(localFrom, localTo)) continue;
      const inner = embedMatch[1].trim();
      if (!inner) continue;
      occupy(localFrom, localTo);
      const isAtt =
        /^attachments\//i.test(inner) ||
        /\.(png|jpe?g|gif|webp|svg|pdf|mp3|mp4|wav|zip)$/i.test(inner);
      const image = isImagePath(inner);
      const widget = isAtt
        ? new AttachmentWidget(inner, embedMatch[0])
        : new NoteEmbedWidget(inner, onLinkActivate);
      if (image) images.push([localFrom, localTo]);
      decos.push(Decoration.replace({ widget, image }).range(start + localFrom, start + localTo));
    }

    // 3. Wiki links `[[...]]`
    const wikiRe = /(?<!!)\[\[([^\[\]\n]+)\]\]/g;
    let wikiMatch: RegExpExecArray | null;
    while ((wikiMatch = wikiRe.exec(text))) {
      const localFrom = wikiMatch.index;
      const localTo = wikiMatch.index + wikiMatch[0].length;
      if (isOccupied(localFrom, localTo)) continue;
      const inner = wikiMatch[1]?.trim();
      if (!inner) continue;
      occupy(localFrom, localTo);
      decos.push(
        Decoration.replace({
          widget: new WikiLinkWidget(inner, onLinkActivate),
        }).range(start + localFrom, start + localTo),
      );
    }

    // 4. External images `![alt](https://...)`
    const imageRe = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
    let imageMatch: RegExpExecArray | null;
    while ((imageMatch = imageRe.exec(text))) {
      const localFrom = imageMatch.index;
      const localTo = imageMatch.index + imageMatch[0].length;
      if (isOccupied(localFrom, localTo)) continue;
      occupy(localFrom, localTo);
      images.push([localFrom, localTo]);
      decos.push(
        Decoration.replace({
          widget: new ExternalImageWidget(imageMatch[1], imageMatch[2], imageMatch[0]),
          image: true,
        }).range(start + localFrom, start + localTo),
      );
    }

    // 5. External markdown links `[label](https://...)`
    for (const link of findMarkdownLinks(text)) {
      if (isOccupied(link.from, link.to)) continue;
      occupy(link.from, link.to);
      decos.push(
        Decoration.replace({
          widget: new MarkdownLinkWidget(link.label!, link.href),
        }).range(start + link.from, start + link.to),
      );
    }

    // 5a. URLs written as they are, also `<https://…>` (its brackets are hidden). They keep their
    // look while the caret touches them, so a link reads as one as soon as it is pasted.
    for (const url of findBareUrls(text)) {
      if (isOccupied(url.from, url.to)) continue;
      const angled = text[url.from - 1] === "<" && text[url.to] === ">";
      if (angled) {
        occupy(url.from - 1, url.to + 1);
        decos.push(Decoration.replace({}).range(start + url.from - 1, start + url.from));
        decos.push(Decoration.replace({}).range(start + url.to, start + url.to + 1));
      } else occupy(url.from, url.to);
      decos.push(urlMark(start, url, mode === "reading"));
    }

    // 5b. Inline tags `#tag` (same boundary rules as the core tag scanner)
    const tagRe = /(?<=^|[\s({;,])#\p{L}[\p{L}\p{N}_\/-]*/gu;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagRe.exec(text))) {
      const raw = tagMatch[0].replace(/[\/-]+$/, "");
      const localFrom = tagMatch.index;
      const localTo = localFrom + raw.length;
      if (raw.length < 2 || isOccupied(localFrom, localTo)) continue;
      occupy(localFrom, localTo);
      decos.push(Decoration.mark({ class: "cm-tag" }).range(start + localFrom, start + localTo));
    }

    // 6. Inline math `$...$`
    const mathRe = /(?<!\$)\$([^$\n]+?)\$(?!\$)/g;
    let mathMatch: RegExpExecArray | null;
    while ((mathMatch = mathRe.exec(text))) {
      const localFrom = mathMatch.index;
      const localTo = mathMatch.index + mathMatch[0].length;
      if (isOccupied(localFrom, localTo)) continue;
      const expr = mathMatch[1];
      if (!expr) continue;
      occupy(localFrom, localTo);
      inlineMath.push([localFrom, localTo, expr]);
      decos.push(
        Decoration.replace({
          widget: new MathWidget(start + localFrom, expr, false),
        }).range(start + localFrom, start + localTo),
      );
    }

    // 7. Inline typography marks (`**bold**`, `*italic*`, `_italic_`, `~~strike~~`, `==highlight==`).
    // They may wrap whole elements drawn above, like a formula chip in `**negativo por $18.000$ €**`.
    for (const mk of findInlineMarks(text, occupied)) {
      const innerFrom = start + mk.from + mk.markerLen;
      const innerTo = start + mk.to - mk.markerLen;
      decos.push(Decoration.replace({}).range(start + mk.from, innerFrom));
      decos.push(Decoration.mark({ class: mk.cls }).range(innerFrom, innerTo));
      decos.push(Decoration.replace({}).range(innerTo, start + mk.to));
    }

    // Elements touching the cursor (edges included) stay raw, so `*a*` renders once you type past it.
    if (col >= 0) {
      // Elements nested inside one (a formula inside bold) stay drawn unless the caret touches them too.
      const inline = occupied.slice(inlineFrom);
      for (const [a, b] of inline) {
        if (col < a || col > b) continue;
        if (images.some(([x, y]) => x === a && y === b)) continue;
        const kept = inline.filter(
          ([x, y]) => x >= a && y <= b && (x !== a || y !== b) && (col < x || col > y),
        );
        for (let k = decos.length - 1; k >= lineDecosFrom; k--) {
          const d = decos[k];
          if (!(d.from < d.to && d.from >= start + a && d.to <= start + b)) continue;
          if (d.value.spec.url) continue;
          if (kept.some(([x, y]) => d.from >= start + x && d.to <= start + y)) continue;
          decos.splice(k, 1);
        }
      }
      // The inline formula under the caret shows raw, with its render floating just below it.
      for (const [a, b, expr] of inlineMath) {
        if (col < a || col > b) continue;
        decos.push(
          Decoration.mark({ class: "cm-math-source-inline", mathExpr: expr }).range(
            start + a,
            start + b,
          ),
        );
        addLatexColors(decos, start + a, text.slice(a, b));
      }
    }
  }

  decos.sort((a, b) => a.from - b.from || a.to - b.to);
  return Decoration.set(decos, true);
}

/**
 * A URL drawn as a link over its own text. In reading mode it is a real `<a>`, so an exported PDF
 * keeps it clickable; in the editor a `<span>`, because dragging over an `<a>` drags the link
 * instead of selecting its text.
 */
function urlMark(lineStart: number, url: LinkSpan, anchor: boolean) {
  return Decoration.mark({
    class: "cm-rendered-link cm-url",
    tagName: anchor ? "a" : "span",
    attributes: { "data-href": url.href, ...(anchor ? { href: url.href } : {}) },
    url: true,
  }).range(lineStart + url.from, lineStart + url.to);
}

const MATH_LANGS = new Set(["math", "latex", "tex"]);

/** Lines `from..to-1` of the document joined: the body of a fenced or `$$` block. */
function blockBody(doc: EditorState["doc"], from: number, to: number): string {
  const lines: string[] = [];
  for (let row = from; row < to; row++) lines.push(doc.line(row).text);
  return lines.join("\n");
}

/** The live render shown below a display formula whose source is open. */
function mathPreview(expr: string, at: number) {
  return Decoration.widget({ widget: new MathPreviewWidget(expr), block: true, side: 1 }).range(at);
}

/** The inline formula the caret is in (its raw `$…$` is showing), from the live decorations. */
export function inlineMathAt(
  decos: DecorationSet,
  head: number,
): { from: number; to: number; expr: string } | null {
  let found: { from: number; to: number; expr: string } | null = null;
  decos.between(head, head, (from, to, deco) => {
    const expr = (deco.spec as { mathExpr?: string }).mathExpr;
    if (typeof expr !== "string" || head < from || head > to) return;
    found = { from, to, expr };
    return false;
  });
  return found;
}

/** A tooltip under an inline formula being edited, rendering it as it's typed. */
function inlineMathPreview(field: StateField<DecorationSet>) {
  return showTooltip.compute([field, "selection"], (state): Tooltip | null => {
    const sel = state.selection.main;
    if (!sel.empty) return null;
    const hit = inlineMathAt(state.field(field), sel.head);
    if (!hit) return null;
    return {
      pos: hit.from,
      end: hit.to,
      above: false,
      arrow: false,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-math-preview cm-math-preview-inline";
        dom.addEventListener("mousedown", (e) => e.preventDefault());
        fillMathPreview(dom, hit.expr, false);
        return { dom };
      },
    };
  });
}

export function makeLivePreviewField(
  getMode: () => MarkdownViewMode,
  onLinkActivate: (target: string) => void,
) {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildLiveDecorations(state, getMode(), onLinkActivate);
    },
    update(decos, tr) {
      const modeChanged =
        tr.effects.some((e) => e.is(forceDecorationsEffect) || e.is(editBlockEffect)) ||
        tr.startState.field(editingBlockField, false) !== tr.state.field(editingBlockField, false);
      if (!tr.docChanged && !tr.selection && !modeChanged) {
        return decos;
      }
      if (
        !tr.docChanged &&
        !modeChanged &&
        tr.startState.selection.main.head === tr.state.selection.main.head
      ) {
        return decos;
      }
      return buildLiveDecorations(tr.state, getMode(), onLinkActivate);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [editingBlockField, field, imageProtection(field), linkActions, inlineMathPreview(field)];
}
