/**
 * Back-navigation stack for the Android back button / back gesture, and for
 * the Escape key on every platform (so Esc on the desktop does what "back"
 * does on Android).
 *
 * Each open layer (modal, panel, note…) registers a handler that returns
 * `true` when it consumed the back action. Handlers run newest-first, so the
 * layer opened last closes first. When none consumes it, the native side lets
 * Android leave the app. `MainActivity` calls `window.__notiumHandleBack()`.
 */
export type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

export function handleBack(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) {
    try {
      if (handlers[i]()) return true;
    } catch (e) {
      console.error("Back handler failed:", e);
    }
  }
  return false;
}

/** Registers a handler; returns the function that removes it. */
export function pushBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const i = handlers.lastIndexOf(handler);
    if (i >= 0) handlers.splice(i, 1);
  };
}

/**
 * Escape acts as "back". It listens in the bubble phase and skips events a
 * focused widget already handled (`preventDefault`/`stopPropagation`), so the
 * editor's own Escape uses (closing autocomplete, the search panel, a table
 * cell editor, an image menu…) win over closing the layer behind them.
 */
export function onEscapeKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (handleBack()) e.preventDefault();
}

if (typeof window !== "undefined") {
  (window as unknown as { __notiumHandleBack?: () => boolean }).__notiumHandleBack = handleBack;
  window.addEventListener("keydown", onEscapeKey);
}
