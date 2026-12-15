// Text shortcuts of the writing profile, pure so it can be unit-tested
// (tools/proofread.test.mjs). The editor side is components/editors/textShortcuts.ts.

/** Expansion of `word` ("Q" with shortcut "q" → "Que"), or null. */
export function expansionOf(word: string, shortcuts: Map<string, string>): string | null {
  const exact = shortcuts.get(word);
  if (exact !== undefined) return exact;
  const lower = word.toLowerCase();
  const to = shortcuts.get(lower);
  if (to === undefined || word === lower) return null;
  // Capitalized ("Q") or all caps ("TQM") as typed.
  if (word === word.toUpperCase() && word.length > 1) return to.toUpperCase();
  return word[0] === word[0].toUpperCase() ? to.charAt(0).toUpperCase() + to.slice(1) : null;
}
