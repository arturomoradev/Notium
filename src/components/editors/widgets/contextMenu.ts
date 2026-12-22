// The editor's context menus (note text, images, tables): a list of icon + label rows that opens
// at the pointer, stays on screen, closes on Escape / a press outside / Android's back, and moves
// with the arrow keys. A row can open a submenu beside it. One menu at a time.
import { ICON_VIEWBOX, icons } from "../../../lib/icons";
import { pushBackHandler } from "../../../lib/backStack";

export interface MenuItem {
  icon: string;
  label: string;
  run?: () => void;
  danger?: boolean;
  /** Shows a check at the end of the row (the current choice, e.g. an alignment). */
  checked?: boolean;
  /** Shown dimmed; it can't be chosen. */
  disabled?: boolean;
  /** Opens these rows beside this one instead of running anything. */
  submenu?: MenuEntry[];
}

/** `"-"` draws a divider between groups. */
export type MenuEntry = MenuItem | "-";

export interface MenuOptions {
  label: string;
  /**
   * Closes the menu when the window resizes (default). Off where opening the menu hides the
   * on-screen keyboard, which resizes the window right after it opens.
   */
  closeOnResize?: boolean;
  /**
   * Leaves the focus where it is, so the text keeps its selection (and a table cell stays open)
   * while the menu is up. The arrow keys then mark rows instead of focusing them.
   */
  keepFocus?: boolean;
  /** Called once the menu is gone, whatever closed it. */
  onClose?: () => void;
}

/** How long the pointer rests on a row before its submenu opens (or another one closes). */
const SUBMENU_DELAY_MS = 120;

let closeOpenMenu: (() => void) | null = null;

export function isContextMenuOpen(): boolean {
  return closeOpenMenu !== null;
}

const svg = (name: string) =>
  `<svg viewBox="${ICON_VIEWBOX}" width="18" height="18" fill="currentColor" aria-hidden="true">${icons[name] ?? ""}</svg>`;

/** Rows that can be chosen, in order. */
const rowsOf = (panel: HTMLElement) =>
  [...panel.querySelectorAll("button")].filter((b) => b.getAttribute("aria-disabled") !== "true");

export function showContextMenu(
  x: number,
  y: number,
  entries: MenuEntry[],
  opts: MenuOptions,
): void {
  closeOpenMenu?.();
  let sub: { panel: HTMLElement; owner: HTMLButtonElement } | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  function setActive(b: HTMLButtonElement | undefined): void {
    if (!b) return;
    if (!opts.keepFocus) return b.focus({ preventScroll: true });
    clearActive(b.parentElement!);
    b.classList.add("active");
    b.scrollIntoView({ block: "nearest" });
  }
  function clearActive(panel: HTMLElement): void {
    panel.querySelector("button.active")?.classList.remove("active");
  }

  function buildPanel(list: MenuEntry[], label: string, isSub: boolean): HTMLElement {
    const panel = document.createElement("div");
    panel.className = "cm-context-menu";
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", label);
    panel.addEventListener("mousedown", (e) => e.preventDefault());
    panel.addEventListener("contextmenu", (e) => e.preventDefault());
    for (const item of list) {
      if (item === "-") {
        // No divider at the edges or twice in a row (items hidden for this row/column).
        const prev = panel.lastElementChild;
        if (prev && !prev.classList.contains("cm-context-divider")) {
          const hr = document.createElement("div");
          hr.className = "cm-context-divider";
          hr.setAttribute("role", "separator");
          panel.append(hr);
        }
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
      if (item.checked !== undefined) b.setAttribute("aria-checked", String(item.checked));
      if (item.danger) b.classList.add("danger");
      // Not the `disabled` attribute: a press on such a button would take the focus away.
      if (item.disabled) b.setAttribute("aria-disabled", "true");
      b.innerHTML = svg(item.icon);
      const text = document.createElement("span");
      text.textContent = item.label;
      b.append(text);
      if (item.checked || item.submenu) {
        const end = document.createElement("span");
        end.className = item.submenu ? "cm-context-more" : "cm-context-check";
        end.innerHTML = svg(item.submenu ? "chevron-right" : "check");
        b.append(end);
      }
      if (item.submenu) {
        b.setAttribute("aria-haspopup", "menu");
        b.setAttribute("aria-expanded", "false");
      }
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (item.disabled) return;
        if (item.submenu) return openSub(b, item);
        close();
        item.run?.();
      });
      b.addEventListener("pointerenter", (e) => {
        if (e.pointerType !== "mouse") return;
        clearActive(panel);
        clearTimeout(hoverTimer);
        if (isSub || sub?.owner === b) return;
        hoverTimer = setTimeout(() => {
          if (item.submenu && !item.disabled) openSub(b, item);
          else closeSub();
        }, SUBMENU_DELAY_MS);
      });
      panel.append(b);
    }
    if (panel.lastElementChild?.classList.contains("cm-context-divider"))
      panel.lastElementChild.remove();
    // On the way to the submenu the pointer may cross other rows: arriving keeps it open.
    if (isSub) panel.addEventListener("pointerenter", () => clearTimeout(hoverTimer));
    return panel;
  }

  function openSub(owner: HTMLButtonElement, item: MenuItem): void {
    clearTimeout(hoverTimer);
    if (sub?.owner === owner) return;
    closeSub();
    const panel = buildPanel(item.submenu ?? [], item.label, true);
    document.body.append(panel);
    owner.setAttribute("aria-expanded", "true");
    sub = { panel, owner };
    // Beside the row; on the other side, or over the menu on a phone, when it doesn't fit.
    const row = owner.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let left = box.right + 2;
    if (left + w > innerWidth - 8) {
      left = box.left - w - 2;
      panel.style.transformOrigin = "top right";
    }
    panel.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
    // The first row lines up with its owner (the panel's padding and border sit above it).
    panel.style.top = `${Math.max(8, Math.min(row.top - 5, innerHeight - h - 8))}px`;
  }

  function closeSub(): void {
    if (!sub) return;
    sub.owner.setAttribute("aria-expanded", "false");
    sub.panel.remove();
    sub = null;
  }

  const menu = buildPanel(entries, opts.label, false);
  document.body.append(menu);

  // Keep it on screen. (offset sizes: the opening animation scales the bounding rect.)
  const height = menu.offsetHeight;
  const left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8));
  const top = y + height + 8 > innerHeight ? Math.max(8, Math.min(y, innerHeight - 8) - height) : y;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  if (!opts.keepFocus) setActive(rowsOf(menu)[0]);

  const inside = (target: EventTarget | null) =>
    target instanceof Node && (menu.contains(target) || !!sub?.panel.contains(target));
  const onPointerDown = (e: PointerEvent) => {
    if (!inside(e.target)) close();
  };
  const activeIn = (panel: HTMLElement) =>
    opts.keepFocus
      ? panel.querySelector<HTMLButtonElement>("button.active")
      : panel.contains(document.activeElement)
        ? (document.activeElement as HTMLButtonElement)
        : null;
  const onKey = (e: KeyboardEvent) => {
    // The submenu has the keys once one of its rows is marked.
    const inSub = sub && activeIn(sub.panel) ? sub : null;
    const panel = inSub?.panel ?? menu;
    const buttons = rowsOf(panel);
    const active = activeIn(panel);
    const i = active ? buttons.indexOf(active) : -1;
    const leaveSub = () => {
      const owner = inSub!.owner;
      closeSub();
      setActive(owner);
    };
    const move = (to: number) => {
      if (!inSub) closeSub();
      setActive(buttons[to]);
    };
    const n = buttons.length;
    if (e.key === "Escape") {
      if (inSub) leaveSub();
      else close();
    } else if (e.key === "ArrowDown") move((i + 1) % n);
    else if (e.key === "ArrowUp") move(i <= 0 ? n - 1 : i - 1);
    else if (e.key === "ArrowLeft" && inSub) leaveSub();
    else if (
      (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") &&
      active?.hasAttribute("aria-haspopup")
    ) {
      active.click();
      if (sub) setActive(rowsOf(sub.panel)[0]);
    } else if (opts.keepFocus) {
      if (e.key === "Enter" || e.key === " ") {
        if (active) active.click();
        else close();
      } else if (e.key === "Tab" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
        // Stays in the menu instead of moving the caret behind it.
      } else {
        // Typing or a shortcut goes on to the text, without the menu over it.
        if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) close();
        return;
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onScroll = (e: Event) => {
    // The menu's own scrolling (a long menu on a short screen) doesn't close it.
    if (inside(e.target)) return;
    close();
  };
  const popBack = pushBackHandler(() => {
    close();
    return true;
  });
  const closeOnResize = opts.closeOnResize !== false;
  function close() {
    if (closeOpenMenu !== close) return;
    closeOpenMenu = null;
    clearTimeout(hoverTimer);
    closeSub();
    menu.remove();
    document.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKey, true);
    if (closeOnResize) window.removeEventListener("resize", close);
    window.removeEventListener("scroll", onScroll, true);
    popBack();
    opts.onClose?.();
  }
  closeOpenMenu = close;
  // Added after this event finishes, so the press that opened the menu doesn't close it.
  setTimeout(() => {
    if (closeOpenMenu !== close) return;
    document.addEventListener("pointerdown", onPointerDown, true);
    if (closeOnResize) window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
  });
  window.addEventListener("keydown", onKey, true);
}
