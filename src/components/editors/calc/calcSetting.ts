// Ajustes → General → "Calcular fórmulas": per device, like the toolbar and full width.
export type CalcMode = "auto" | "suggest" | "off";
export const CALC_MODES: CalcMode[] = ["auto", "suggest", "off"];

const KEY = "notium-latex-calc";

function load(): CalcMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "auto" || v === "suggest" || v === "off") return v;
  } catch {
    // Blocked storage: default behaviour.
  }
  return "auto";
}

let current: CalcMode = load();
const listeners = new Set<() => void>();

/** Called after every change of mode, so open editors redraw without waiting for a keystroke. */
export function onCalcModeChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Read on every editor update, so a change applies to the open note at once. */
export function calcMode(): CalcMode {
  return current;
}

export function setCalcMode(mode: CalcMode): void {
  current = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // Blocked storage: the choice lasts for this session only.
  }
  for (const fn of listeners) fn();
}
