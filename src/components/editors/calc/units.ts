// Units for the formula calculator: `2\,\mathrm{m}+30\,\mathrm{cm}=2{,}3\,\mathrm{m}`,
// `90\,\mathrm{km/h}=\,\mathrm{m/s}` → 25. Pure module, like latexCalc.ts.
import Decimal from "decimal.js";

const D = Decimal.clone({ precision: 40, toExpNeg: -9e15, toExpPos: 9e15 });

/** Exponents of length, mass, time, current, temperature, amount, luminosity and money (€). */
export type Dims = readonly number[];
const N_DIMS = 8;
const ZERO: Dims = Array(N_DIMS).fill(0);
const dim = (...pairs: [number, number][]): Dims => {
  const d = [...ZERO];
  for (const [i, e] of pairs) d[i] = e;
  return d;
};
const [L, M, T, I, K, MOL, CD, EUR] = [0, 1, 2, 3, 4, 5, 6, 7];

interface BaseUnit {
  factor: string;
  dims: Dims;
  prefixable: boolean;
}

const ENERGY = dim([M, 1], [L, 2], [T, -2]);
const POWER = dim([M, 1], [L, 2], [T, -3]);
const PRESSURE = dim([M, 1], [L, -1], [T, -2]);

const BASE: Record<string, BaseUnit> = {
  m: { factor: "1", dims: dim([L, 1]), prefixable: true },
  g: { factor: "0.001", dims: dim([M, 1]), prefixable: true },
  s: { factor: "1", dims: dim([T, 1]), prefixable: true },
  A: { factor: "1", dims: dim([I, 1]), prefixable: true },
  K: { factor: "1", dims: dim([K, 1]), prefixable: true },
  mol: { factor: "1", dims: dim([MOL, 1]), prefixable: true },
  cd: { factor: "1", dims: dim([CD, 1]), prefixable: false },
  L: { factor: "0.001", dims: dim([L, 3]), prefixable: true },
  l: { factor: "0.001", dims: dim([L, 3]), prefixable: true },
  Hz: { factor: "1", dims: dim([T, -1]), prefixable: true },
  N: { factor: "1", dims: dim([M, 1], [L, 1], [T, -2]), prefixable: true },
  Pa: { factor: "1", dims: PRESSURE, prefixable: true },
  J: { factor: "1", dims: ENERGY, prefixable: true },
  W: { factor: "1", dims: POWER, prefixable: true },
  Wh: { factor: "3600", dims: ENERGY, prefixable: true },
  C: { factor: "1", dims: dim([T, 1], [I, 1]), prefixable: true },
  V: { factor: "1", dims: dim([M, 1], [L, 2], [T, -3], [I, -1]), prefixable: true },
  Ω: { factor: "1", dims: dim([M, 1], [L, 2], [T, -3], [I, -2]), prefixable: true },
  eV: { factor: "1.602176634e-19", dims: ENERGY, prefixable: true },
  cal: { factor: "4.184", dims: ENERGY, prefixable: true },
  bar: { factor: "100000", dims: PRESSURE, prefixable: true },
  atm: { factor: "101325", dims: PRESSURE, prefixable: false },
  min: { factor: "60", dims: dim([T, 1]), prefixable: false },
  h: { factor: "3600", dims: dim([T, 1]), prefixable: false },
  d: { factor: "86400", dims: dim([T, 1]), prefixable: false },
  t: { factor: "1000", dims: dim([M, 1]), prefixable: false },
  ha: { factor: "10000", dims: dim([L, 2]), prefixable: false },
  in: { factor: "0.0254", dims: dim([L, 1]), prefixable: false },
  ft: { factor: "0.3048", dims: dim([L, 1]), prefixable: false },
  yd: { factor: "0.9144", dims: dim([L, 1]), prefixable: false },
  mi: { factor: "1609.344", dims: dim([L, 1]), prefixable: false },
  lb: { factor: "0.45359237", dims: dim([M, 1]), prefixable: false },
  oz: { factor: "0.028349523125", dims: dim([M, 1]), prefixable: false },
  rad: { factor: "1", dims: ZERO, prefixable: false },
  "€": { factor: "1", dims: dim([EUR, 1]), prefixable: false },
  EUR: { factor: "1", dims: dim([EUR, 1]), prefixable: false },
};

const PREFIXES: Record<string, string> = {
  T: "1e12",
  G: "1e9",
  M: "1e6",
  k: "1e3",
  h: "1e2",
  da: "10",
  d: "0.1",
  c: "0.01",
  m: "0.001",
  µ: "1e-6",
  μ: "1e-6",
  u: "1e-6",
  n: "1e-9",
  p: "1e-12",
};

/** One symbol with its power: `km`, `s^{-2}`. */
interface UnitPart {
  sym: string;
  exp: number;
  factor: Decimal;
  dims: Dims;
}

/** A product of unit symbols, as the user wrote them (`km/h`), plus its SI factor and dimensions. */
export interface Unit {
  parts: UnitPart[];
}

function lookup(sym: string): { factor: Decimal; dims: Dims } | null {
  const exact = BASE[sym];
  if (exact) return { factor: new D(exact.factor), dims: exact.dims };
  for (const [p, f] of Object.entries(PREFIXES)) {
    if (!sym.startsWith(p)) continue;
    const base = BASE[sym.slice(p.length)];
    if (base?.prefixable) return { factor: new D(f).times(base.factor), dims: base.dims };
  }
  return null;
}

/** `km/h`, `m/s^2`, `kg\cdot m^{2}`, `N\,m`, `\mu m`, `\Omega`; `null` if any symbol isn't a unit. */
export function parseUnit(src: string): Unit | null {
  const s = src
    .replace(/\\mu\s*/g, "µ")
    .replace(/\\Omega/g, "Ω")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:cdot|times)/g, "*")
    .replace(/\\[,;: ]|~/g, "*")
    .trim();
  if (!s) return null;
  const parts: UnitPart[] = [];
  const re = /\s*([*/]?)\s*([A-Za-zµμΩ€]+)\s*(?:\^\s*(?:\{\s*(-?\d+)\s*\}|(-?\d)))?\s*/y;
  let i = 0;
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) return null;
    const found = lookup(m[2]);
    if (!found) return null;
    let exp = Number(m[3] ?? m[4] ?? 1);
    if (m[1] === "/") exp = -exp;
    parts.push({ sym: m[2], exp, ...found });
    i = re.lastIndex;
  }
  return parts.length ? { parts } : null;
}

export function unitDims(u: Unit | null): Dims {
  const d = [...ZERO];
  for (const p of u?.parts ?? []) for (let k = 0; k < N_DIMS; k++) d[k] += p.dims[k] * p.exp;
  return d;
}

export function unitFactor(u: Unit | null): Decimal {
  let f = new D(1);
  for (const p of u?.parts ?? []) f = f.times(p.factor.pow(p.exp));
  return f;
}

export const sameDims = (a: Dims, b: Dims): boolean => a.every((x, k) => x === b[k]);
export const isDimensionless = (u: Unit | null): boolean => sameDims(unitDims(u), ZERO);

/**
 * Product of two units. A symbol whose dimension is already there joins it (`km·m` → km²,
 * `km/m` → nothing), so results stay in the user's first unit.
 */
export function multiplyUnits(a: Unit | null, b: Unit | null, sign = 1): Unit | null {
  const parts = (a?.parts ?? []).map((p) => ({ ...p }));
  for (const q of b?.parts ?? []) {
    const same = parts.find((p) => sameDims(p.dims, q.dims));
    if (same) same.exp += sign * q.exp;
    else parts.push({ ...q, exp: sign * q.exp });
  }
  const kept = parts.filter((p) => p.exp !== 0);
  return kept.length ? { parts: kept } : null;
}

export function powUnit(u: Unit | null, exp: number): Unit | null {
  if (!u) return null;
  const parts = u.parts.map((p) => ({ ...p, exp: p.exp * exp }));
  return parts.every((p) => Number.isInteger(p.exp)) ? { parts } : null;
}

const symLatex = (sym: string): string =>
  sym.replace(/µ|μ/g, "\\mu ").replace("Ω", "\\Omega").replace("€", "\\text{€}");

/** `\,\mathrm{km/h}`, `\,\mathrm{m/s^{2}}`, `\,\mathrm{kg\cdot m^{2}}`. */
export function unitLatex(u: Unit): string {
  const pow = (p: UnitPart, e: number) => symLatex(p.sym) + (e === 1 ? "" : `^{${e}}`);
  const num = u.parts.filter((p) => p.exp > 0).map((p) => pow(p, p.exp));
  const den = u.parts.filter((p) => p.exp < 0).map((p) => pow(p, -p.exp));
  let body = num.length ? num.join("\\cdot ") : "1";
  if (den.length === 1) body += "/" + den[0];
  else if (den.length > 1) body += "/(" + den.join("\\cdot ") + ")";
  // `\text{€}` alone reads better than wrapped in `\mathrm`.
  return body === "\\text{€}" ? "\\,\\text{€}" : `\\,\\mathrm{${body}}`;
}
