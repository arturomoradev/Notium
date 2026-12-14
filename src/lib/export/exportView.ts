// Export dialog for one note: a full-screen preview of the whole note, rendered exactly
// like the editor's reading mode, with buttons to save it as Markdown, PDF or JPG.
//
// Rendering reuses the editor itself (a second, read-only CodeMirror view in "reading"
// mode) so tables, formulas, LaTeX, Mermaid, callouts, tasks and images look the same.
// CodeMirror normally draws only what is on screen; its own print mode (`printing`)
// draws the whole document, and the preview keeps that mode on for its lifetime.
//
// PDF: the system print dialog ("Save as PDF"), with print CSS that shows only the
// preview (`:root.note-printing` in app.css). Web and Windows (WebView2) use
// `window.print()`; Android's WebView does not implement it, so MainActivity exposes
// `NotiumAndroid.printDocument`, which opens Android's print screen for the WebView.
// JPG: `modern-screenshot` (loaded only when used) paints the preview into a canvas.
import { EditorView } from "@codemirror/view";
import { mountMarkdown, type MarkdownEngine } from "../../components/editors/markdownEngine";
import { isolateMarkdownFrontmatter } from "../../components/editors/markdownFormatting";
import { ICON_VIEWBOX, icons } from "../icons";
import { pushBackHandler } from "../backStack";
import { call } from "../ipc/commands";
import { t } from "../i18n";
import { exportNoteAsMarkdown } from "./exportNote";
import { exportFileName } from "./portableMarkdown";
import { pickSaveTarget, type SaveTarget } from "./saveFile";
import { printAccentVars } from "./printColors";
import { editorColorsStore } from "../stores/editorColors.svelte";

type Theme = "light" | "dark";

interface Rendered {
  page: HTMLElement;
  ready: Promise<void>;
  destroy: () => void;
}

interface AndroidPrintBridge {
  printDocument?: (jobName: string) => void;
}

const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Keeps a view in CodeMirror's print mode, which renders every line instead of the viewport. */
function renderWholeDocument(view: EditorView): void {
  const state = (view as unknown as { viewState?: object }).viewState;
  if (state && "printing" in state) {
    // CodeMirror sets it back to false 500 ms after a `beforeprint`; this view must stay whole.
    Object.defineProperty(state, "printing", {
      get: () => true,
      set: () => {},
      configurable: true,
    });
  }
  view.requestMeasure();
}

/** Resolves once fonts, images and diagrams have loaded and the layout has stopped changing. */
async function settle(page: HTMLElement, view: EditorView): Promise<void> {
  await document.fonts.ready;
  const deadline = Date.now() + 10_000;
  let lastHeight = -1;
  let stableRounds = 0;
  while (Date.now() < deadline) {
    view.requestMeasure();
    await nextFrame();
    await nextFrame();
    // `img.cm-widgetBuffer` are CodeMirror's own empty spacers, not pictures.
    const imagesPending = [
      ...page.querySelectorAll<HTMLImageElement>("img:not(.cm-widgetBuffer)"),
    ].some((img) => !img.getAttribute("src") || !img.complete);
    const diagramsPending = [...page.querySelectorAll(".cm-mermaid-fallback")].some(
      (el) => !el.parentElement?.querySelector(".cm-mermaid-error"),
    );
    const height = page.scrollHeight;
    if (!imagesPending && !diagramsPending && height === lastHeight) {
      if (++stableRounds >= 2) return;
    } else {
      stableRounds = 0;
    }
    lastHeight = height;
    await sleep(80);
  }
}

function renderNote(parent: HTMLElement, title: string, content: string): Rendered {
  const page = document.createElement("article");
  page.className = "note-export-page";
  const heading = document.createElement("h1");
  heading.className = "note-export-title";
  heading.textContent = title;
  const host = document.createElement("div");
  host.className = "editor-engine note-export-engine";
  page.append(heading, host);
  parent.append(page);

  const engine: MarkdownEngine = mountMarkdown(
    host,
    { onChange: () => {}, onLinkActivate: () => {} },
    "reading",
  );
  // The YAML frontmatter is metadata, not part of what the reader sees.
  // Trailing blank lines would only add empty space (or a blank last PDF page).
  engine.setContent(isolateMarkdownFrontmatter(content).body.trimEnd());
  const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement);
  if (view) renderWholeDocument(view);
  return {
    page,
    ready: view ? settle(page, view) : Promise.resolve(),
    destroy: () => {
      engine.destroy();
      page.remove();
    },
  };
}

function svgIcon(name: string): string {
  return `<svg viewBox="${ICON_VIEWBOX}" width="18" height="18" fill="currentColor" aria-hidden="true">${icons[name] ?? ""}</svg>`;
}

function button(label: string, icon: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `note-export-btn ${cls}`.trim();
  b.innerHTML = svgIcon(icon);
  if (label) {
    const span = document.createElement("span");
    span.textContent = label;
    b.append(span);
  } else {
    b.setAttribute("aria-label", icon);
  }
  b.addEventListener("click", onClick);
  return b;
}

/** Splits a long note into slices of at most `maxCss` px, cutting between lines when possible. */
function sliceOffsets(page: HTMLElement, maxCss: number): number[] {
  const total = page.scrollHeight;
  const top = page.getBoundingClientRect().top;
  const breaks = [...page.querySelectorAll<HTMLElement>(".note-export-title, .cm-content > *")].map(
    (el) => Math.round(el.getBoundingClientRect().top - top),
  );
  const cuts = [0];
  while (total - cuts[cuts.length - 1] > maxCss) {
    const start = cuts[cuts.length - 1];
    const limit = start + maxCss;
    const best = breaks.filter((b) => b > start + maxCss / 3 && b <= limit).pop();
    cuts.push(best ?? limit);
  }
  return cuts;
}

interface JpgPlan {
  scale: number;
  cuts: number[];
}

/** Measures the preview and decides the JPG scale and where to cut a long note. Synchronous. */
function planJpg(page: HTMLElement): JpgPlan {
  const width = page.offsetWidth;
  const height = page.scrollHeight;
  // Canvas limits: 16 384 px per side is safe everywhere; phones run out of memory sooner.
  const maxSide = 16_384;
  const maxArea = isMobile ? 24e6 : 64e6;
  const scale = Math.max(1, Math.min(2, Math.sqrt(maxArea / (width * height)), maxSide / height));
  const sliceCss = Math.floor(Math.min(maxSide, maxArea / (width * scale)) / scale);
  const cuts = height <= sliceCss ? [0] : sliceOffsets(page, sliceCss);
  return { scale, cuts };
}

function jpgFileName(title: string, index: number, count: number): string {
  return exportFileName(title + (count > 1 ? ` (${index + 1}-${count})` : ""), "jpg");
}

const JPG_MIME = "image/jpeg";

/**
 * Saves the preview as JPG. The picker for the first file must open before the slow
 * rendering, inside the click (browsers refuse it once the click's activation expires);
 * later slices of a very long note fall back to plain downloads on the web.
 */
async function savePageAsJpg(page: HTMLElement, title: string, plan: JpgPlan, first: SaveTarget) {
  const { domToBlob } = await import("modern-screenshot");
  // The copy keeps attributes, not live state: mark ticked task boxes so they stay ticked.
  for (const box of page.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) {
    box.toggleAttribute("checked", box.checked);
  }
  const background =
    getComputedStyle(page).backgroundColor ||
    getComputedStyle(document.documentElement).getPropertyValue("--bg");
  const height = page.scrollHeight;
  const { scale, cuts } = plan;
  for (let i = 0; i < cuts.length; i++) {
    const from = cuts[i];
    const to = i + 1 < cuts.length ? cuts[i + 1] : height;
    const blob = await domToBlob(page, {
      type: JPG_MIME,
      quality: 0.92,
      scale,
      backgroundColor: background,
      height: to - from,
      style: {
        border: "none",
        borderRadius: "0",
        margin: "0",
        ...(from > 0 ? { marginTop: `-${from}px` } : {}),
      },
    });
    const target =
      i === 0
        ? first
        : await pickSaveTarget(
            jpgFileName(title, i, cuts.length),
            JPG_MIME,
            t("export.jpg.fileType"),
          );
    if (!target || (await target.write(blob)) === "cancelled") return;
  }
}

/** Opens the print dialog for the preview; resolves when it has been closed or handed off. */
async function printPage(jobName: string): Promise<void> {
  const android = (window as unknown as { NotiumAndroid?: AndroidPrintBridge }).NotiumAndroid;
  if (android?.printDocument) {
    await new Promise<void>((resolve) => {
      const done = () => {
        window.removeEventListener("notium:android-print-finished", done);
        resolve();
      };
      window.addEventListener("notium:android-print-finished", done);
      android.printDocument!(jobName);
    });
    return;
  }
  await new Promise<void>((resolve) => {
    let returned = false;
    let printed = false;
    const finish = () => {
      printed = true;
      if (returned) resolve();
    };
    window.addEventListener("afterprint", finish, { once: true });
    window.print();
    returned = true;
    // Blocking dialogs (Chrome, WebView2) fire `afterprint` before print() returns.
    if (printed) resolve();
    else setTimeout(resolve, 1500);
  });
}

let openOverlay: HTMLElement | null = null;

/** Opens the export dialog for a note. Save pending edits before calling it. */
export async function openNoteExport(noteId: string): Promise<void> {
  if (openOverlay) return;
  const { note, content } = await call("note_read", { noteId });
  const root = document.documentElement;
  const appTheme = (root.dataset.theme === "light" ? "light" : "dark") as Theme;
  let theme: Theme = appTheme;
  let busy = false;

  const overlay = document.createElement("div");
  overlay.className = "note-export-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("export.title"));
  openOverlay = overlay;

  const bar = document.createElement("div");
  bar.className = "note-export-bar";
  const heading = document.createElement("span");
  heading.className = "note-export-heading";
  heading.textContent = t("export.title");
  const status = document.createElement("div");
  status.className = "note-export-status";
  status.setAttribute("role", "status");
  const scroll = document.createElement("div");
  scroll.className = "note-export-scroll";
  overlay.append(bar, scroll, status);

  let rendered: Rendered | null = null;
  const mount = async () => {
    rendered?.destroy();
    root.dataset.theme = theme;
    rendered = renderNote(scroll, note.title, content);
    overlay.classList.add("is-loading");
    await rendered.ready;
    overlay.classList.remove("is-loading");
  };

  const setStatus = (msg: string, error = false) => {
    status.textContent = msg;
    status.classList.toggle("is-error", error);
    status.classList.toggle("is-visible", msg !== "");
  };

  // `job` starts synchronously, still inside the click, so it can open a "Save as" picker.
  const run = async (label: string, job: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    overlay.classList.add("is-busy");
    setStatus(label);
    try {
      await job();
      setStatus("");
    } catch (e) {
      setStatus(t("export.failed", { error: e instanceof Error ? e.message : String(e) }), true);
    } finally {
      busy = false;
      overlay.classList.remove("is-busy");
    }
  };

  const themeBtn = button("", theme === "light" ? "moon" : "sun", () => {
    if (busy) return;
    theme = theme === "light" ? "dark" : "light";
    themeBtn.innerHTML = svgIcon(theme === "light" ? "moon" : "sun");
    void mount();
  });
  themeBtn.title = t("export.theme");
  themeBtn.setAttribute("aria-label", t("export.theme"));

  const closeBtn = button("", "x", () => close(), "note-export-close");
  closeBtn.title = t("common.close");
  closeBtn.setAttribute("aria-label", t("common.close"));

  const mdBtn = button("MD", "download", () =>
    run(t("export.saving"), async () => {
      await exportNoteAsMarkdown(note.title, content);
    }),
  );
  mdBtn.title = t("export.md");
  const pdfBtn = button("PDF", "download", () =>
    run(t("export.pdf.preparing"), async () => {
      await rendered?.ready;
      // White paper. From the dark preview, print the light theme (dark body text) with the
      // dark theme's own editor colours for headings, bold, links… darkened until they read
      // on white. The preview shows exactly that and stays so (WebView2 may lay it out again).
      if (theme === "dark") {
        theme = "light";
        themeBtn.innerHTML = svgIcon("moon");
        await mount();
        const accents = printAccentVars(editorColorsStore.colors.dark);
        for (const [name, value] of Object.entries(accents)) {
          rendered?.page.style.setProperty(name, value);
        }
      }
      document.title = exportFileName(note.title, "pdf").replace(/\.pdf$/, "");
      await printPage(document.title);
    }),
  );
  pdfBtn.title = t("export.pdf");
  const jpgBtn = button("JPG", "download", () =>
    run(t("export.jpg.preparing"), async () => {
      // The preview is usually laid out by now; then the picker opens within the click.
      const ready = rendered;
      if (!ready) return;
      await ready.ready;
      const plan = planJpg(ready.page);
      const first = await pickSaveTarget(
        jpgFileName(note.title, 0, plan.cuts.length),
        JPG_MIME,
        t("export.jpg.fileType"),
      );
      if (first) await savePageAsJpg(ready.page, note.title, plan, first);
    }),
  );
  jpgBtn.title = t("export.jpg");

  const spacer = document.createElement("span");
  spacer.className = "note-export-spacer";
  bar.append(closeBtn, heading, spacer, themeBtn, mdBtn, pdfBtn, jpgBtn);

  const popBack = pushBackHandler(() => {
    close();
    return true;
  });
  function close() {
    if (!overlay.isConnected || busy) return;
    rendered?.destroy();
    overlay.remove();
    popBack();
    root.dataset.theme = appTheme;
    root.classList.remove("note-printing");
    document.title = oldTitle;
    openOverlay = null;
  }

  // Print CSS (only the note, on white paper) applies while the dialog is open.
  const oldTitle = document.title;
  root.classList.add("note-printing");
  document.body.append(overlay);
  await mount();
}
