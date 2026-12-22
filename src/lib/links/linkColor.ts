import { contrastOnWhite, parseColor } from "../export/printColors.ts";

/** The link blues of app.css (dark theme, light theme) and a paler and a deeper one for mid tones. */
const BLUES = ["#8ab4f8", "#0b57d0", "#d2e3fc", "#062e6f"];

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((c) => contrastOnWhite(parseColor(c)!));
  return Math.max(x, y) / Math.min(x, y);
}

/** The link colour for an editor background the user chose without choosing a link colour. */
export function linkColorOn(bg: string): string {
  return (
    BLUES.find((c) => contrast(c, bg) >= 4.5) ??
    BLUES.reduce((best, c) => (contrast(c, bg) > contrast(best, bg) ? c : best))
  );
}
