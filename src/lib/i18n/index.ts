import { en } from "./en.ts";
import { es, type Key } from "./es.ts";

/** "system" follows the device language: Spanish for any `es-*` locale, English otherwise. */
export type LanguageSetting = "system" | "es" | "en";
export type Lang = "es" | "en";

const STORAGE_KEY = "notium.language";
const dictionaries: Record<Lang, Record<Key, string>> = { es, en };

export function languageSetting(): LanguageSetting {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "es" || v === "en" ? v : "system";
  } catch {
    return "system";
  }
}

/** The device's language as Notium supports it; anything that isn't Spanish falls back to English. */
export function systemLang(): Lang {
  const tags =
    typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);
  return (tags[0] ?? "en").toLowerCase().startsWith("es") ? "es" : "en";
}

function resolve(s: LanguageSetting): Lang {
  return s === "system" ? systemLang() : s;
}

/**
 * Fixed for the page's lifetime: changing it reloads the app, so text built once at import
 * time (toolbar commands, CodeMirror widgets) never shows a mix of languages.
 */
export const lang: Lang = resolve(languageSetting());
if (typeof document !== "undefined") document.documentElement.lang = lang;

export function setLanguage(s: LanguageSetting): void {
  try {
    if (s === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, s);
  } catch {
    // Storage unavailable: the choice only lasts until the reload below.
  }
  if (resolve(s) !== lang) location.reload();
}

/** Text for `key` in the app's language, with `{name}` placeholders filled from `params`. */
export function t(key: Key, params?: Record<string, string | number>): string {
  const text = dictionaries[lang][key] ?? es[key] ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (m, p: string) => String(params[p] ?? m)) : text;
}
