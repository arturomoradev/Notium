// Rendered images in the editor: they stay rendered while the caret passes them, take three
// Backspace/Delete presses to be removed, open full screen on click and offer a context menu
// (right click / long press) to view, download, replace or delete them.
import {
  Annotation,
  EditorState,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { ICON_VIEWBOX, icons } from "../../../lib/icons";
import { pushBackHandler } from "../../../lib/backStack";
import { openExternal } from "../../../lib/openExternal";
import { t } from "../../../lib/i18n";
import { openLightbox, saveFile } from "./blockViewer";

/** Presses of Backspace (caret right after) or Delete (caret right before) that remove an image. */
export const IMAGE_DELETE_PRESSES = 3;

/** Marks transactions made by the image actions themselves, so the press counter lets them through. */
const imageEdit = Annotation.define<boolean>();

type Armed = { from: number; to: number; count: number } | null;
const armEffect = StateEffect.define<Armed>();

/** The image waiting for more delete presses; any edit or caret move clears it. */
const armedImageField = StateField.define<Armed>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(armEffect)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
});

class ImageRange extends RangeValue {}
const imageRangeValue = new ImageRange();
const imageRangeCache = new WeakMap<DecorationSet, RangeSet<ImageRange>>();

/** Ranges of the rendered images in a decoration set (decorations built with `image: true`). */
function imageRanges(decos: DecorationSet): RangeSet<ImageRange> {
  let set = imageRangeCache.get(decos);
  if (!set) {
    const ranges: { from: number; to: number; value: ImageRange }[] = [];
    for (let it = decos.iter(); it.value; it.next()) {
      if (it.value.spec.image) ranges.push(imageRangeValue.range(it.from, it.to));
    }
    set = RangeSet.of(ranges);
    imageRangeCache.set(decos, set);
  }
  return set;
}

/**
 * Image behaviour for the live preview whose decorations live in `field`: the caret jumps over
 * images as a single unit and a delete next to one only arms it until the last press.
 */
export function imageProtection(field: StateField<DecorationSet>): Extension {
  const deleteFilter = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(imageEdit)) return tr;
    if (!tr.isUserEvent("delete") && !tr.isUserEvent("input")) return tr;
    const start = tr.startState;
    const sel = start.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty) return tr;
    const decos = start.field(field, false);
    if (!decos) return tr;
    // A plain deletion (nothing typed) that eats into an image: on Android the keyboard's
    // Backspace arrives as a DOM change ("input"), on desktop as a "delete" command.
    let hit: { from: number; to: number } | null = null;
    let typed = false;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (inserted.length) typed = true;
      imageRanges(decos).between(fromA, toA, (from, to) => {
        if (fromA < to && toA > from) hit = { from, to };
      });
    });
    const image = hit as { from: number; to: number } | null;
    if (!image || typed) return tr;
    const armed = start.field(armedImageField, false);
    const count = armed && armed.from === image.from && armed.to === image.to ? armed.count : 0;
    if (count + 1 < IMAGE_DELETE_PRESSES) {
      return { effects: armEffect.of({ ...image, count: count + 1 }) };
    }
    return {
      changes: { from: image.from, to: image.to },
      selection: { anchor: image.from },
      annotations: imageEdit.of(true),
      userEvent: "delete.image",
      scrollIntoView: true,
    };
  });

  // Shows the armed image (and how many presses are left) on its rendered element.
  const armedHighlight = ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        this.paint();
      }
      update(u: ViewUpdate) {
        if (u.startState.field(armedImageField, false) !== u.state.field(armedImageField, false))
          this.paint();
      }
      paint() {
        const armed = this.view.state.field(armedImageField, false);
        for (const el of this.view.contentDOM.querySelectorAll<HTMLElement>(".cm-image")) {
          const on = !!armed && safePos(this.view, el) === armed.from;
          el.classList.toggle("cm-image-armed", on);
          el.classList.toggle(
            "cm-image-armed-last",
            on && armed!.count >= IMAGE_DELETE_PRESSES - 1,
          );
          if (on) {
            const left = IMAGE_DELETE_PRESSES - armed!.count;
            el.dataset.hint = left === 1 ? t("image.armedLast") : t("image.armed", { n: left });
          } else delete el.dataset.hint;
        }
      }
    },
  );

  return [
    armedImageField,
    deleteFilter,
    armedHighlight,
    EditorView.atomicRanges.of((view) => imageRanges(view.state.field(field))),
  ];
}

function safePos(view: EditorView, el: HTMLElement): number {
  try {
    return view.posAtDOM(el);
  } catch {
    return -1;
  }
}

export interface ImageSource {
  /** The Markdown text the image was rendered from (`![[...]]` or `![alt](url)`). */
  source: string;
  /** File name used when downloading. */
  name: string;
  /** The image's bytes, for downloading. */
  load: () => Promise<Blob>;
  /** Where to send the user when the bytes can't be read (e.g. a remote image without CORS). */
  fallbackUrl?: string;
}

/** Finds the image's Markdown in the document from its element; null when it no longer matches. */
function imageRange(view: EditorView, el: HTMLElement, source: string) {
  const from = safePos(view, el);
  if (from < 0 || view.state.sliceDoc(from, from + source.length) !== source) return null;
  return { from, to: from + source.length };
}

function removeImage(view: EditorView, el: HTMLElement, source: string): boolean {
  const range = imageRange(view, el, source);
  if (!range || view.state.readOnly) return false;
  view.dispatch({
    changes: range,
    selection: { anchor: range.from },
    annotations: imageEdit.of(true),
    userEvent: "delete.image",
  });
  return true;
}

function downloadImage(img: ImageSource): void {
  void saveFile(img.name, () => img.load()).catch((e) => {
    console.error("Image download failed:", e);
    if (img.fallbackUrl) openExternal(img.fallbackUrl);
  });
}

/**
 * Wraps a rendered image: click/tap opens it full screen, right click or a long press opens
 * its menu. Returns the element to use as the widget's DOM.
 */
export function imageElement(
  view: EditorView,
  image: HTMLImageElement,
  src: ImageSource,
): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "cm-image";
  image.draggable = false;
  wrap.append(image);

  const canEdit = () => !view.state.readOnly && view.state.facet(EditorView.editable);
  const actions = {
    view: () => openLightbox(image, imageLightboxActions()),
    download: () => downloadImage(src),
    remove: () => removeImage(view, wrap, src.source),
    replace: () => {
      if (removeImage(view, wrap, src.source)) {
        window.dispatchEvent(new CustomEvent("notium:attachment-menu"));
      }
    },
  };
  const imageLightboxActions = () => [
    { icon: "download", title: t("image.download"), run: actions.download },
    ...(canEdit()
      ? [
          {
            icon: "trash",
            title: t("image.delete"),
            run: (close: () => void) => {
              close();
              actions.remove();
            },
          },
        ]
      : []),
  ];

  let longPress: ReturnType<typeof setTimeout> | undefined;
  let pressStart: { x: number; y: number } | null = null;
  let suppressClickUntil = 0;
  const cancelPress = () => {
    clearTimeout(longPress);
    longPress = undefined;
    pressStart = null;
  };
  const openMenu = (x: number, y: number) => {
    suppressClickUntil = Date.now() + 700;
    showImageMenu(x, y, [
      { icon: "maximize", label: t("image.view"), run: actions.view },
      { icon: "download", label: t("image.download"), run: actions.download },
      ...(canEdit()
        ? [
            { icon: "replace", label: t("image.replace"), run: actions.replace },
            { icon: "trash", label: t("image.delete"), run: actions.remove, danger: true },
          ]
        : []),
    ]);
  };

  // Keep the caret where it is and stop the browser from starting a drag or a selection.
  wrap.addEventListener("mousedown", (e) => e.preventDefault());
  wrap.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    pressStart = { x: e.clientX, y: e.clientY };
    clearTimeout(longPress);
    longPress = setTimeout(() => {
      const at = pressStart;
      cancelPress();
      if (at) openMenu(at.x, at.y);
    }, 500);
  });
  wrap.addEventListener("pointermove", (e) => {
    if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 10)
      cancelPress();
  });
  wrap.addEventListener("pointerup", cancelPress);
  wrap.addEventListener("pointercancel", cancelPress);
  wrap.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancelPress();
    // A long press already opened the menu (Android also fires contextmenu for it).
    if (Date.now() < suppressClickUntil && document.querySelector(".cm-image-menu")) return;
    openMenu(e.clientX, e.clientY);
  });
  wrap.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() < suppressClickUntil) return;
    actions.view();
  });
  return wrap;
}

interface MenuItem {
  icon: string;
  label: string;
  run: () => void;
  danger?: boolean;
}

let closeOpenMenu: (() => void) | null = null;

function showImageMenu(x: number, y: number, items: MenuItem[]): void {
  closeOpenMenu?.();
  const menu = document.createElement("div");
  menu.className = "cm-image-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", t("image.menu"));
  for (const item of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    if (item.danger) b.classList.add("danger");
    b.innerHTML = `<svg viewBox="${ICON_VIEWBOX}" width="16" height="16" fill="currentColor" aria-hidden="true">${icons[item.icon] ?? ""}</svg>`;
    const label = document.createElement("span");
    label.textContent = item.label;
    b.append(label);
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      close();
      item.run();
    });
    menu.append(b);
  }
  document.body.append(menu);

  // Keep it on screen.
  const r = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  const top = y + r.height + 8 > innerHeight ? Math.max(8, y - r.height) : y;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.querySelector("button")?.focus({ preventScroll: true });

  const onPointerDown = (e: PointerEvent) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    const buttons = [...menu.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") buttons[(i + 1) % buttons.length]?.focus();
    else if (e.key === "ArrowUp") buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const popBack = pushBackHandler(() => {
    close();
    return true;
  });
  function close() {
    if (closeOpenMenu !== close) return;
    closeOpenMenu = null;
    menu.remove();
    document.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("scroll", close, true);
    popBack();
  }
  closeOpenMenu = close;
  // Added after this event finishes, so the press that opened the menu doesn't close it.
  setTimeout(() => {
    if (closeOpenMenu !== close) return;
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
  });
  window.addEventListener("keydown", onKey, true);
}
