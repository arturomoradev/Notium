/**
 * The app's motion tokens for JavaScript animations (Web Animations API, Svelte
 * transitions, timers that wait for a CSS transition). The values live in CSS
 * (`--motion-*` in `app.css`), so the speed multiplier and reduced motion apply
 * here too: under `prefers-reduced-motion` the spatial durations read as 0.
 */

export type MotionToken =
  | "spatial-fast"
  | "spatial-default"
  | "spatial-slow"
  | "effects-fast"
  | "effects-default"
  | "effects-slow";

export interface Motion {
  /** Milliseconds. */
  duration: number;
  /** A CSS easing function, usable as `easing` in `Element.animate`. */
  easing: string;
}

// Used when the stylesheet isn't there (tests, a detached document): M3's own timing.
const FALLBACK: Record<MotionToken, Motion> = {
  "spatial-fast": { duration: 350, easing: "cubic-bezier(0.42, 1.67, 0.21, 0.9)" },
  "spatial-default": { duration: 500, easing: "cubic-bezier(0.38, 1.21, 0.22, 1)" },
  "spatial-slow": { duration: 650, easing: "cubic-bezier(0.39, 1.29, 0.35, 0.98)" },
  "effects-fast": { duration: 150, easing: "cubic-bezier(0.31, 0.94, 0.34, 1)" },
  "effects-default": { duration: 200, easing: "cubic-bezier(0.34, 0.8, 0.34, 1)" },
  "effects-slow": { duration: 300, easing: "cubic-bezier(0.34, 0.88, 0.34, 1)" },
};

/**
 * Milliseconds from a custom property's computed text. Unregistered custom
 * properties keep `calc()` unevaluated, so `calc(350ms * 0.8)` is multiplied here.
 */
export function parseDuration(text: string): number | null {
  const times = [...text.matchAll(/(-?[\d.]+)(ms|s)\b/g)];
  if (times.length !== 1) return null;
  const [, value, unit] = times[0];
  let ms = Number(value) * (unit === "s" ? 1000 : 1);
  const rest = text.replace(times[0][0], "");
  for (const [factor] of rest.matchAll(/-?\d*\.?\d+/g)) ms *= Number(factor);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

/** A motion token's current duration and curve. */
export function motion(token: MotionToken): Motion {
  const fallback = FALLBACK[token];
  if (typeof document === "undefined") return fallback;
  const style = getComputedStyle(document.documentElement);
  const durationText = style.getPropertyValue(`--motion-dur-${token}`).trim();
  const easing = style.getPropertyValue(`--motion-ease-${token}`).trim();
  if (!durationText || !easing) return fallback;
  return { duration: parseDuration(durationText) ?? fallback.duration, easing };
}

/** The curve as an easing function `t ∈ [0, 1] → progress`, for Svelte transitions. */
export function cubicBezier(css: string): (t: number) => number {
  const m = css.match(/cubic-bezier\(([^)]+)\)/);
  if (!m) return (t) => t;
  const [x1, y1, x2, y2] = m[1].split(",").map(Number);
  const coord = (t: number, a: number, b: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // Bisection on the x curve, then read y; precise enough for 60 fps.
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 20; i++) {
      t = (lo + hi) / 2;
      if (coord(t, x1, x2) < x) lo = t;
      else hi = t;
    }
    return coord(t, y1, y2);
  };
}

/**
 * Svelte `out:` transition for transient surfaces (menus, popovers, notices) that
 * animate in with a CSS keyframe: a quick fade with a slight shrink, on the
 * effects-fast token, so leaving is faster than arriving and never bounces.
 */
export function exitFade(_node: Element, { scale = 0.95 }: { scale?: number } = {}) {
  const { duration, easing } = motion("effects-fast");
  return {
    duration,
    easing: cubicBezier(easing),
    css: (t: number) => `opacity: ${t}; transform: scale(${scale + (1 - scale) * t});`,
  };
}
