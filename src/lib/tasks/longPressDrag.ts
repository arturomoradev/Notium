// Press and hold a task's ⋮ to drag the task; a short tap still opens its menu. Shared by the
// editor and the Tasks view: this module only tracks the pointer, shows the floating label,
// scrolls near the edges and reports where the pointer is; the caller decides the drop.

export interface LongPressDragOptions {
  /** Text shown in the floating label while dragging. */
  label: () => string;
  /** Element scrolled when the pointer nears its top or bottom edge. */
  scroller: () => HTMLElement | null;
  onTap: () => void;
  /** Return false to refuse the drag (e.g. the task is gone). */
  onStart: () => boolean;
  onMove: (x: number, y: number) => void;
  onEnd: (dropped: boolean) => void;
}

const HOLD_MS = 350;
const SLOP = 8;
const EDGE = 48;

export function longPressDrag(el: HTMLElement, o: LongPressDragOptions): () => void {
  let timer: number | undefined;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let pointerId = -1;
  let dragging = false;
  let pressed = false;
  let ghost: HTMLDivElement | null = null;
  let raf = 0;
  // The click after a drag, or after a press that turned into a scroll, is not a tap.
  let swallowClick = false;

  const clearTimer = (): void => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };

  function placeGhost(): void {
    if (!ghost) return;
    // Beside the finger, on whichever side has room (phones: usually the left).
    const w = ghost.offsetWidth;
    const x = lastX + 14 + w > window.innerWidth - 8 ? Math.max(8, lastX - 14 - w) : lastX + 14;
    ghost.style.transform = `translate(${x}px, ${lastY - 44}px)`;
  }

  function autoScroll(): void {
    if (!dragging) return;
    const s = o.scroller();
    if (s) {
      const r = s.getBoundingClientRect();
      const dy =
        lastY < r.top + EDGE
          ? -Math.ceil((r.top + EDGE - lastY) / 4)
          : lastY > r.bottom - EDGE
            ? Math.ceil((lastY - (r.bottom - EDGE)) / 4)
            : 0;
      if (dy) {
        s.scrollTop += dy;
        o.onMove(lastX, lastY);
      }
    }
    raf = requestAnimationFrame(autoScroll);
  }

  function begin(): void {
    timer = undefined;
    if (!pressed || !o.onStart()) return;
    dragging = true;
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Pointer already gone.
    }
    navigator.vibrate?.(12);
    el.classList.add("dragging");
    document.documentElement.classList.add("task-dragging");
    ghost = document.createElement("div");
    ghost.className = "task-drag-ghost";
    ghost.textContent = o.label();
    document.body.append(ghost);
    placeGhost();
    o.onMove(lastX, lastY);
    raf = requestAnimationFrame(autoScroll);
  }

  function finish(dropped: boolean): void {
    clearTimer();
    pressed = false;
    if (!dragging) return;
    dragging = false;
    cancelAnimationFrame(raf);
    el.classList.remove("dragging");
    document.documentElement.classList.remove("task-dragging");
    ghost?.remove();
    ghost = null;
    o.onEnd(dropped);
  }

  const down = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    pressed = true;
    swallowClick = false;
    pointerId = e.pointerId;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    timer = window.setTimeout(begin, HOLD_MS);
  };
  const move = (e: PointerEvent): void => {
    if (!pressed) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!dragging) {
      if (Math.hypot(lastX - startX, lastY - startY) > SLOP) {
        swallowClick = true;
        finish(false);
      }
      return;
    }
    e.preventDefault();
    placeGhost();
    o.onMove(lastX, lastY);
  };
  const up = (e: PointerEvent): void => {
    if (!pressed) return;
    e.preventDefault();
    e.stopPropagation();
    // A tap is handled by the click that follows: opening the sheet here let that same click
    // land on the new sheet's backdrop and close it again (Android WebView).
    if (dragging) {
      swallowClick = true;
      finish(true);
    } else finish(false);
  };
  const cancel = (): void => {
    if (dragging) swallowClick = true;
    finish(false);
  };
  const stop = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  // Clicks also come from Enter/Space on the focused button.
  const click = (e: MouseEvent): void => {
    stop(e);
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    o.onTap();
  };

  el.addEventListener("pointerdown", down);

  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", cancel);
  // No long-press context menu, and the editor must not move its caret.
  el.addEventListener("click", click);
  el.addEventListener("contextmenu", stop);
  el.addEventListener("mousedown", stop);
  return () => {
    finish(false);
    el.removeEventListener("pointerdown", down);

    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", cancel);
    el.removeEventListener("click", click);
    el.removeEventListener("contextmenu", stop);
    el.removeEventListener("mousedown", stop);
  };
}
