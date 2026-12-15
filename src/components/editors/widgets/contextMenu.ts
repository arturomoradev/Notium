// The editor's small context menus (images, tables): a list of icon + label rows that opens at
// the pointer, stays on screen, closes on Escape / a press outside / Android's back, and moves
// with the arrow keys. One menu at a time.
import { ICON_VIEWBOX, icons } from "../../../lib/icons";
import { pushBackHandler } from "../../../lib/backStack";

export interface MenuItem {
  icon: string;
  label: string;
  run: () => void;
  danger?: boolean;
  /** Shows a check at the end of the row (the current choice, e.g. an alignment). */
  checked?: boolean;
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
  /** Called once the menu is gone, whatever closed it. */
  onClose?: () => void;
}

let closeOpenMenu: (() => void) | null = null;

export function isContextMenuOpen(): boolean {
  return closeOpenMenu !== null;
}

const svg = (name: string) =>
  `<svg viewBox="${ICON_VIEWBOX}" width="18" height="18" fill="currentColor" aria-hidden="true">${icons[name] ?? ""}</svg>`;

export function showContextMenu(
  x: number,
  y: number,
  entries: MenuEntry[],
  opts: MenuOptions,
): void {
  closeOpenMenu?.();
  const menu = document.createElement("div");
  menu.className = "cm-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", opts.label);
  entries.forEach((item, i) => {
    if (item === "-") {
      // No divider at the edges or twice in a row (items hidden for this row/column).
      const prev = menu.lastElementChild;
      if (prev && !prev.classList.contains("cm-context-divider") && i < entries.length - 1) {
        const hr = document.createElement("div");
        hr.className = "cm-context-divider";
        hr.setAttribute("role", "separator");
        menu.append(hr);
      }
      return;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
    if (item.checked !== undefined) b.setAttribute("aria-checked", String(item.checked));
    if (item.danger) b.classList.add("danger");
    b.innerHTML = svg(item.icon);
    const label = document.createElement("span");
    label.textContent = item.label;
    b.append(label);
    if (item.checked) {
      const check = document.createElement("span");
      check.className = "cm-context-check";
      check.innerHTML = svg("check");
      b.append(check);
    }
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      close();
      item.run();
    });
    menu.append(b);
  });
  if (menu.lastElementChild?.classList.contains("cm-context-divider"))
    menu.lastElementChild.remove();
  document.body.append(menu);

  // Keep it on screen.
  const r = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  const top =
    y + r.height + 8 > innerHeight ? Math.max(8, Math.min(y, innerHeight - 8) - r.height) : y;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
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
  const onScroll = (e: Event) => {
    // The menu's own scrolling (a long menu on a short screen) doesn't close it.
    if (e.target instanceof Node && menu.contains(e.target)) return;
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
