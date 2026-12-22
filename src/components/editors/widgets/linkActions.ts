// What a link to the outside does in the editor: a click or tap opens it, a right click or long
// press offers to open, copy or edit it, and a URL pasted over selected text links that text.
// Works on every element with the `cm-rendered-link` class, wherever it is drawn (text, tables,
// callouts), whose address is in `data-href`.
import { syntaxTree } from "@codemirror/language";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { linkOver } from "../../../lib/links/externalLinks";
import { openExternal } from "../../../lib/openExternal";
import { t } from "../../../lib/i18n";
import { showContextMenu, type MenuEntry } from "./contextMenu";

/** Pointer travel that makes a press a drag (selecting text) instead of a click. */
const CLICK_SLOP = 5;

/** The link of `el`, set up so the editor's handlers open it. */
export function linkElement(href: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.className = "cm-rendered-link";
  a.href = href;
  a.dataset.href = href;
  a.title = href;
  a.rel = "noopener noreferrer";
  return a;
}

const linkAt = (event: Event): HTMLElement | null => {
  const node = event.target as Node | null;
  const el = node instanceof Element ? node : node?.parentElement;
  return el?.closest<HTMLElement>(".cm-rendered-link[data-href]") ?? null;
};

/** Puts the caret at the end of the link's address, where its Markdown shows. */
function editLink(view: EditorView, link: HTMLElement): void {
  const pos = view.posAtDOM(link);
  const line = view.state.doc.lineAt(pos);
  const rest = line.text.slice(pos - line.from);
  // A drawn `[label](url)`: inside the closing parenthesis. A bare URL: right after it.
  const drawn = /^\[[^\]]+\]\((?:[^()\s]|\([^()\s]*\))+\)/.exec(rest);
  const end = drawn ? drawn[0].length - 1 : (link.textContent ?? "").length;
  view.dispatch({ selection: { anchor: Math.min(pos + end, line.to) }, scrollIntoView: true });
  view.focus();
}

const pressAndMenu = ViewPlugin.fromClass(
  class {
    private press: { href: string; x: number; y: number } | null = null;
    private touch = false;

    private readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      // Capture phase: table cells and callouts start editing on mousedown.
      const dom = view.dom;
      dom.addEventListener("pointerdown", this.onPointerDown, true);
      dom.addEventListener("mousedown", this.onMouseDown, true);
      dom.addEventListener("mouseup", this.onMouseUp, true);
      dom.addEventListener("click", this.onClick, true);
      dom.addEventListener("contextmenu", this.onContextMenu, true);
    }

    destroy() {
      const dom = this.view.dom;
      dom.removeEventListener("pointerdown", this.onPointerDown, true);
      dom.removeEventListener("mousedown", this.onMouseDown, true);
      dom.removeEventListener("mouseup", this.onMouseUp, true);
      dom.removeEventListener("click", this.onClick, true);
      dom.removeEventListener("contextmenu", this.onContextMenu, true);
    }

    private onPointerDown = (e: PointerEvent) => {
      this.touch = e.pointerType !== "mouse";
    };

    private onMouseDown = (e: MouseEvent) => {
      const link = linkAt(e);
      this.press =
        link && e.button === 0 ? { href: link.dataset.href!, x: e.clientX, y: e.clientY } : null;
      if (!link) return;
      // With a mouse, a URL in the text can still be selected by dragging. Elsewhere the press
      // must not move the caret: it would open the keyboard or turn the link into its Markdown.
      const inText = link.classList.contains("cm-url");
      if (inText && !this.touch && e.button === 0) return;
      e.preventDefault();
      e.stopPropagation();
    };

    // On release rather than on click: the press may have moved the caret and redrawn the line
    // (`**https://…**` shows its asterisks), and then the browser fires no click on the link.
    private onMouseUp = (e: MouseEvent) => {
      const press = this.press;
      this.press = null;
      if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP) return;
      // Shift+click extends the selection; a double click selects the word.
      if (e.shiftKey || e.detail > 1) return;
      openExternal(press.href);
    };

    private onClick = (e: MouseEvent) => {
      const link = linkAt(e);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      // Enter on a focused link (reading mode) clicks without a pointer.
      if (e.detail === 0) openExternal(link.dataset.href!);
    };

    private onContextMenu = (e: MouseEvent) => {
      const link = linkAt(e);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      const { view } = this;
      const href = link.dataset.href!;
      const items: MenuEntry[] = [
        { icon: "external-link", label: t("link.open"), run: () => openExternal(href) },
        {
          icon: "copy",
          label: t("link.copy"),
          run: () => void navigator.clipboard?.writeText(href).catch(() => {}),
        },
      ];
      // Inside a table or callout the text is edited from the block itself.
      if (!view.state.readOnly && !link.closest(".cm-block-gap"))
        items.push({ icon: "pencil", label: t("link.edit"), run: () => editLink(view, link) });
      showContextMenu(e.clientX, e.clientY, items, { label: t("link.menu") });
    };
  },
);

/**
 * Pastes `text` over the selection: a URL over selected words becomes `[words](url)`. Returns
 * false when it is a normal paste, which the caller does itself.
 */
export function pasteLink(view: EditorView, text: string): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (state.readOnly || sel.empty || state.selection.ranges.length > 1) return false;
  const insert = linkOver(state.sliceDoc(sel.from, sel.to), text);
  if (!insert) return false;
  for (
    let n: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(sel.from, 1);
    n;
  ) {
    // Code stays as written, and a link can't go inside another one's text or address.
    if (/Code|URL|Link|Image/.test(n.name)) return false;
    n = n.parent as typeof n;
  }
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: { anchor: sel.from + insert.length },
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  return true;
}

export const linkActions = [
  pressAndMenu,
  EditorView.domEventHandlers({
    paste(event, view) {
      // A table cell being edited pastes on its own.
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement)
        return false;
      if (!pasteLink(view, event.clipboardData?.getData("text/plain") ?? "")) return false;
      event.preventDefault();
      return true;
    },
  }),
];
