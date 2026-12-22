// The menu a right click opens on the note's text: links, format, paragraph, insert and the
// clipboard. It replaces the browser's own menu. A long press on a touch screen keeps the
// system's selection handles, and Shift + right click still opens the browser's menu.
import { selectAll } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { t } from "../../../lib/i18n";
import { stripMarkdown } from "../markdownFormatting";
import { COMMANDS_BY_ID, type FormattingEngine } from "../toolbar";
import { activeTableCell } from "./blockWidgets";
import { showContextMenu, type MenuEntry, type MenuItem } from "./contextMenu";

interface NoteMenuHost {
  reading: () => boolean;
  /** Shows a short message over the note. */
  notice: (text: string) => void;
}

/** Links open on mousedown; with the right button they get the menu instead. */
const LINKS = ".cm-wiki-link-pill, .cm-rendered-link, .cm-attachment-link, .cm-note-embed-open";

const isMac = /Mac|iPhone|iPad/i.test(navigator.userAgent);

/** Adds the menu to the editor; returns the function that removes it. */
export function noteMenu(view: EditorView, fmt: FormattingEngine, host: NoteMenuHost): () => void {
  // Where the right button went down: placing the caret can reveal Markdown marks and move the
  // text under the pointer before `contextmenu` arrives (on release, in Windows).
  let pressed: { pos: number; selected: boolean } | null = null;

  const locate = (e: MouseEvent) => {
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
    const { from, to, empty } = view.state.selection.main;
    return { pos, selected: !empty && pos >= from && pos <= to };
  };

  const onMouseDown = (e: MouseEvent) => {
    pressed = null;
    if (e.button !== 2) return;
    pressed = locate(e);
    if (e.target instanceof Element && e.target.closest(LINKS)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    const at = pressed;
    pressed = null;
    if (e.defaultPrevented || e.shiftKey) return;
    if ((e as PointerEvent).pointerType === "touch") return;
    const field = e.target instanceof HTMLElement ? e.target.closest("textarea, input") : null;
    if (field instanceof HTMLInputElement && field.type !== "text") return;
    e.preventDefault();
    let entries: MenuEntry[];
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      field.focus({ preventScroll: true });
      entries = fieldEntries(field);
    } else if (host.reading()) {
      entries = readingEntries();
    } else {
      // The menu key has no press: it acts on the selection as it is.
      if (at && !at.selected)
        view.dispatch({ selection: { anchor: Math.min(at.pos, view.state.doc.length) } });
      view.focus();
      entries = textEntries();
    }
    showContextMenu(e.clientX, e.clientY, entries, { label: t("editor.menu"), keepFocus: true });
  };

  /** A toolbar command as a menu row, with its own label where the toolbar's is too long. */
  const command = (id: string, label?: string, checked?: boolean): MenuItem => {
    const c = COMMANDS_BY_ID.get(id)!;
    return { icon: c.icon, label: label ?? c.title, checked, run: () => c.run?.(fmt) };
  };

  /** Commands that put text at the caret go after the selection instead of replacing it. */
  const insert = (id: string, label?: string): MenuItem => {
    const item = command(id, label);
    return {
      ...item,
      run: () => {
        view.dispatch({ selection: { anchor: view.state.selection.main.to } });
        item.run?.();
      },
    };
  };

  const formatEntries = (): MenuEntry[] => [
    command("bold"),
    command("italic"),
    command("strike"),
    command("highlight"),
    "-",
    command("code"),
    command("math"),
    command("comment"),
  ];

  function paragraphEntries(): MenuEntry[] {
    const text = view.state.doc.lineAt(view.state.selection.main.head).text;
    const level = /^(#{1,6})\s/.exec(text)?.[1].length ?? 0;
    const task = /^\s*[-*+] \[[ xX]\]\s/.test(text);
    const bullet = !task && /^\s*[-*+]\s/.test(text);
    const ordered = /^\s*\d+[.)]\s/.test(text);
    const quote = /^\s*>/.test(text);
    return [
      command("bullet-list", undefined, bullet),
      command("ordered-list", undefined, ordered),
      command("checklist", undefined, task),
      command("quote", undefined, quote),
      "-",
      ...[1, 2, 3, 4, 5, 6].map((n) => command(`h${n}`, undefined, level === n)),
      {
        ...command("remove-heading", t("editor.menu.body")),
        icon: "paragraph",
        checked: !level && !task && !bullet && !ordered && !quote,
      },
      "-",
      command("indent"),
      command("outdent"),
    ];
  }

  const insertEntries = (): MenuEntry[] => [
    insert("attachment"),
    insert("embed"),
    insert("tag"),
    "-",
    insert("table", t("editor.menu.table")),
    insert("callout", t("editor.menu.callout")),
    // Wraps the selected text.
    command("codeblock"),
    insert("math-block"),
    insert("hr"),
    insert("footnote"),
    "-",
    insert("date", t("editor.menu.date")),
    insert("time", t("editor.menu.time")),
  ];

  /** `[[selected text]]`, or an empty link: both open the list of notes. */
  function noteLink(): void {
    const { from, to } = view.state.selection.main;
    const text = view.state.sliceDoc(from, to);
    if (!text.trim() || /[\n[\]]/.test(text)) {
      view.dispatch({ selection: { anchor: to } });
      return fmt.noteLink();
    }
    view.dispatch({
      changes: { from, to, insert: `[[${text}]]` },
      selection: { anchor: from + 2 + text.length },
      userEvent: "input",
    });
  }

  function textEntries(): MenuEntry[] {
    return [
      { icon: "note-link", label: t("editor.menu.noteLink"), run: noteLink },
      command("link", t("editor.menu.externalLink")),
      "-",
      {
        icon: "format",
        label: t("editor.menu.format"),
        submenu: [...formatEntries(), "-", command("clear-format")],
      },
      { icon: "paragraph", label: t("editor.menu.paragraph"), submenu: paragraphEntries() },
      { icon: "insert", label: t("editor.menu.insert"), submenu: insertEntries() },
      "-",
      ...clipboardEntries(!view.state.selection.main.empty, pasteInText),
      selectAllEntry(() => void selectAll(view)),
    ];
  }

  /** The note's title or a table cell being edited. */
  function fieldEntries(field: HTMLTextAreaElement | HTMLInputElement): MenuEntry[] {
    const inCell = field.classList.contains("cm-cell-input") && activeTableCell(view) !== null;
    return [
      ...(inCell
        ? [
            { icon: "format", label: t("editor.menu.format"), submenu: formatEntries() },
            "-" as const,
          ]
        : []),
      ...clipboardEntries(field.selectionStart !== field.selectionEnd, (text) => {
        field.focus({ preventScroll: true });
        // One line in both; execCommand keeps the field's own undo.
        document.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "));
      }),
      selectAllEntry(() => field.select()),
    ];
  }

  function readingEntries(): MenuEntry[] {
    return [
      {
        ...command("copy"),
        disabled: !document.getSelection()?.toString(),
        run: () => void document.execCommand("copy"),
      },
      selectAllEntry(() => {
        // Without focus CodeMirror only draws its selection over one already in the text.
        document.getSelection()?.collapse(view.contentDOM, 0);
        selectAll(view);
      }),
    ];
  }

  const selectAllEntry = (run: () => void): MenuItem => ({
    icon: "select-all",
    label: t("editor.menu.selectAll"),
    run,
  });

  const clipboardEntries = (selected: boolean, insertText: (text: string) => void): MenuItem[] => [
    // Through the browser, so they do exactly what Ctrl+X and Ctrl+C do.
    { ...command("cut"), disabled: !selected, run: () => void document.execCommand("cut") },
    { ...command("copy"), disabled: !selected, run: () => void document.execCommand("copy") },
    { ...command("paste"), run: () => void paste(insertText) },
    {
      icon: "clipboard-text",
      label: t("editor.menu.pastePlain"),
      run: () => void paste((text) => insertText(stripMarkdown(text))),
    },
  ];

  /** Hands the text to the editor as a paste event, so it goes the same way as Ctrl+V. */
  function pasteInText(text: string): void {
    view.focus();
    const data = new DataTransfer();
    data.setData("text/plain", text);
    view.contentDOM.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }

  async function paste(insertText: (text: string) => void): Promise<void> {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      host.notice(t("editor.menu.pasteBlocked", { keys: isMac ? "⌘V" : "Ctrl+V" }));
      return;
    }
    if (text) insertText(text);
  }

  view.dom.addEventListener("mousedown", onMouseDown, true);
  view.dom.addEventListener("contextmenu", onContextMenu);
  return () => {
    view.dom.removeEventListener("mousedown", onMouseDown, true);
    view.dom.removeEventListener("contextmenu", onContextMenu);
  };
}
