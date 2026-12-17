// "Formato de números" and "Moneda por defecto" follow the vault: they are kept in the synced
// writing profile ("prefs" list), so a PC, a phone and the web read `1.200` the same way.
import {
  adoptNumberPrefs,
  isCurrencyChoice,
  isNumberStyle,
  type CurrencyChoice,
  type NumberStyle,
} from "../../components/editors/calc/calcSetting";
import { PROOFREAD_CHANGED, setSyncedPref, syncedPref } from "../proofread/client";

const STYLE_PREF = "numbers.style";
const CURRENCY_PREF = "numbers.currency";

function adoptSynced(): void {
  const s = syncedPref(STYLE_PREF);
  const c = syncedPref(CURRENCY_PREF);
  adoptNumberPrefs({
    style: isNumberStyle(s) ? s : undefined,
    currency: isCurrencyChoice(c) ? c : undefined,
  });
}

let started = false;

/** Follows the values of the open vault; called once at startup. */
export function initNumberPrefs(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener(PROOFREAD_CHANGED, adoptSynced);
  adoptSynced();
}

export function saveNumberStyle(style: NumberStyle): void {
  adoptNumberPrefs({ style });
  void setSyncedPref(STYLE_PREF, style);
}

export function saveCurrency(currency: CurrencyChoice): void {
  adoptNumberPrefs({ currency });
  void setSyncedPref(CURRENCY_PREF, currency);
}
