// Ajustes → General → "Calcular fórmulas": per device, like the toolbar and full width.
import { lang } from "../../../lib/i18n";
import type { CalcLocale } from "./latexCalc";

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

// ---------------------------------------------------------------------------
// Ajustes → General → "Formato de números" and "Moneda por defecto". Unlike the mode above they
// follow the vault (synced writing profile, "prefs" list; see lib/stores/numberPrefs.ts): the
// style decides how an ambiguous `1.200` is read, and every device should read it the same.
// localStorage keeps the last value for startup, before the profile is read.
// ---------------------------------------------------------------------------

/** "auto": each table in its own style, else the app language; otherwise one style for all. */
export type NumberStyle = "auto" | "es" | "en";
export const NUMBER_STYLES: NumberStyle[] = ["auto", "es", "en"];
/** "auto": € in Spanish, $ in English. */
export type CurrencyChoice = "auto" | "€" | "$" | "£" | "¥";
export const CURRENCIES: CurrencyChoice[] = ["auto", "€", "$", "£", "¥"];

const STYLE_KEY = "notium-number-style";
const CURRENCY_KEY = "notium-currency";

export const isNumberStyle = (v: unknown): v is NumberStyle =>
  NUMBER_STYLES.includes(v as NumberStyle);
export const isCurrencyChoice = (v: unknown): v is CurrencyChoice =>
  CURRENCIES.includes(v as CurrencyChoice);

function stored<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (ok(v)) return v;
  } catch {
    // Blocked storage: default.
  }
  return fallback;
}

let style: NumberStyle = stored(STYLE_KEY, isNumberStyle, "auto");
let currency: CurrencyChoice = stored(CURRENCY_KEY, isCurrencyChoice, "auto");

export const numberStyle = (): NumberStyle => style;
export const currencyChoice = (): CurrencyChoice => currency;

/** The number style for LaTeX formulas, the calculator, and tables whose own style is unclear. */
export function calcLocale(): CalcLocale {
  return style === "auto" ? lang : style;
}

/** What the table engine needs from these settings (see `TableContext`). */
export function tableNumberOptions(): { display?: CalcLocale; currency?: string } {
  return {
    display: style === "auto" ? undefined : style,
    currency: currency === "auto" ? undefined : currency,
  };
}

/** Changes both values (from Settings or from another device) and redraws open notes. */
export function adoptNumberPrefs(next: { style?: NumberStyle; currency?: CurrencyChoice }): void {
  const s = next.style ?? style;
  const c = next.currency ?? currency;
  if (s === style && c === currency) return;
  style = s;
  currency = c;
  try {
    localStorage.setItem(STYLE_KEY, s);
    localStorage.setItem(CURRENCY_KEY, c);
  } catch {
    // Blocked storage: the vault still has them.
  }
  for (const fn of listeners) fn();
}
