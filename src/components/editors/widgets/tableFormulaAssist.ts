// Help while a formula is typed in a table cell: the cells it refers to are outlined in colour,
// and function names are suggested (Spanish or English names, as the app language).
import { lang } from "../../../lib/i18n";
import { TABLE_FUNCTIONS, formulaRefs, isFormula } from "../calc/tableCalc";

export interface FormulaAssist {
  /** Call after every change of the text or the caret. */
  update(): void;
  /** Handles the suggestion keys (arrows, Tab/Enter, Escape); `true` when it used the key. */
  key(e: KeyboardEvent): boolean;
  destroy(): void;
}

const REF_COLORS = 4;
const MAX_SUGGESTIONS = 6;

/** The function name being typed right before the caret, if any. */
function wordBeforeCaret(input: HTMLTextAreaElement): { word: string; from: number } | null {
  const before = input.value.slice(0, input.selectionStart);
  if (!isFormula(before) || input.selectionStart !== input.selectionEnd) return null;
  const m = /(?:^\s*=|[(;,+\-*/^&=<>\s])([\p{L}_][\p{L}\p{N}_.]*)$/u.exec(before);
  if (!m) return null;
  return { word: m[1], from: before.length - m[1].length };
}

export function formulaAssist(wrap: HTMLElement, input: HTMLTextAreaElement): FormulaAssist {
  let menu: HTMLElement | null = null;
  let items: { name: string; args: string }[] = [];
  let selected = 0;
  let word: { word: string; from: number } | null = null;

  const clearRefs = () => {
    for (const el of Array.from(wrap.querySelectorAll<HTMLElement>("[data-ref-color]"))) {
      el.removeAttribute("data-ref-color");
    }
  };

  /** Outline the cells of each reference, a colour per reference as in a spreadsheet. */
  const markRefs = () => {
    clearRefs();
    const sep = Number(wrap.dataset.sep ?? "-1");
    const domRow = (r: number) => (sep >= 0 && r >= sep ? r + 1 : r);
    formulaRefs(input.value, lang).forEach(({ from, to }, k) => {
      const color = String(k % REF_COLORS);
      for (let r = Math.min(from.row, to.row); r <= Math.max(from.row, to.row); r++) {
        for (let c = Math.min(from.col, to.col); c <= Math.max(from.col, to.col); c++) {
          const el = wrap.querySelector<HTMLElement>(`[data-row="${domRow(r)}"][data-col="${c}"]`);
          if (el && !el.contains(input)) el.dataset.refColor = color;
        }
      }
    });
  };

  const closeMenu = () => {
    menu?.remove();
    menu = null;
    items = [];
  };

  const accept = (i: number) => {
    const item = items[i];
    if (!item || !word) return;
    const after = input.value.slice(input.selectionStart);
    const insert = item.name + (after.startsWith("(") ? "" : item.args ? "(" : "()");
    input.focus();
    input.setSelectionRange(word.from, input.selectionStart);
    if (!document.execCommand?.("insertText", false, insert)) {
      input.setRangeText(insert, word.from, input.selectionEnd, "end");
    }
    closeMenu();
    input.dispatchEvent(new Event("input"));
  };

  const renderMenu = () => {
    if (!items.length) return closeMenu();
    if (!menu) {
      menu = document.createElement("div");
      menu.className = "cm-formula-suggest";
      menu.setAttribute("role", "listbox");
      document.body.appendChild(menu);
    }
    menu.replaceChildren(
      ...items.map((item, i) => {
        const row = document.createElement("div");
        row.className = "cm-formula-suggest-item" + (i === selected ? " selected" : "");
        row.setAttribute("role", "option");
        const name = document.createElement("strong");
        name.textContent = item.name;
        const args = document.createElement("span");
        args.textContent = `(${item.args})`;
        row.append(name, args);
        // Keep the focus in the cell: a click would otherwise close it first.
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          accept(i);
        });
        return row;
      }),
    );
    const box = input.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - 260))}px`;
    menu.style.top = `${box.bottom + 4}px`;
  };

  const update = () => {
    markRefs();
    word = wordBeforeCaret(input);
    if (!word) return closeMenu();
    const typed = word.word.toUpperCase();
    // Either language's names work; the app language's is offered when both match.
    items = TABLE_FUNCTIONS.flatMap((f) => {
      const own = lang === "es" ? f.es : f.en;
      const other = lang === "es" ? f.en : f.es;
      const name = own.startsWith(typed) ? own : other.startsWith(typed) ? other : null;
      return name && name !== typed ? [{ name, args: f.args }] : [];
    }).slice(0, MAX_SUGGESTIONS);
    selected = 0;
    renderMenu();
  };

  const onSelect = () => update();
  input.addEventListener("input", update);
  input.addEventListener("click", onSelect);
  update();

  return {
    update,
    key(e) {
      if (!menu || !items.length) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        selected = (selected + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        renderMenu();
      } else if (e.key === "Tab" || e.key === "Enter") {
        accept(selected);
      } else if (e.key === "Escape") {
        closeMenu();
      } else return false;
      e.preventDefault();
      return true;
    },
    destroy() {
      closeMenu();
      clearRefs();
      input.removeEventListener("input", update);
      input.removeEventListener("click", onSelect);
    },
  };
}
