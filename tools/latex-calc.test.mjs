import test from "node:test";
import Decimal from "decimal.js";
import assert from "node:assert/strict";
import {
  completeFormula,
  readDefinition,
  recalcFormula,
  evaluateLatex,
  findPendingFormula,
} from "../src/components/editors/calc/latexCalc.ts";

const pick = (o) => o && { expr: o.expr, insertFrom: o.insertFrom, insertTo: o.insertTo };
const value = (expr, locale = "es") => {
  const r = evaluateLatex(expr, locale);
  assert.ok(r.ok, `${expr} should evaluate, got ${JSON.stringify(r)}`);
  return r.latex;
};
const reason = (expr, locale = "es") => {
  const r = evaluateLatex(expr, locale);
  assert.ok(!r.ok, `${expr} should not evaluate, got ${r.ok && r.latex}`);
  return r.reason;
};

test("basic arithmetic follows operator precedence", () => {
  assert.equal(value("2+3\\cdot4"), "14");
  assert.equal(value("2+3\\times4"), "14");
  assert.equal(value("2+3*4"), "14");
  assert.equal(value("(2+3)\\cdot4"), "20");
  assert.equal(value("3 \\times 4 \\div 2"), "6");
  assert.equal(value("10/4"), "2{,}5");
  assert.equal(value("10-2-3"), "5");
  assert.equal(value("-2^2"), "-4");
  assert.equal(value("(-2)^2"), "4");
  assert.equal(value("2^{3^2}"), "512");
  assert.equal(value("-3+-2"), "-5");
});

test("decimals are exact and copy the user's separator", () => {
  assert.equal(value("0.1+0.2"), "0.3");
  assert.equal(value("0{,}1+0{,}2"), "0{,}3");
  assert.equal(value("1{,}5\\cdot2"), "3");
  assert.equal(value("1,5\\cdot3"), "4,5");
  assert.equal(value("1.5\\cdot3", "en"), "4.5");
  assert.equal(value("1,5\\cdot3", "en"), "4,5");
  // No separator in the formula: Spanish uses `{,}`, English a dot.
  assert.equal(value("7/2", "es"), "3{,}5");
  assert.equal(value("7/2", "en"), "3.5");
});

test("thousands groups are read and kept", () => {
  assert.equal(value("1\\,000+234"), "1\\,234");
  assert.equal(value("1,000+1", "en"), "1001".replace(/^(\d)(\d{3})$/, "$1\\,$2"));
  assert.equal(value("1\\,000\\,000\\cdot2"), "2\\,000\\,000");
});

test("fractions, roots and powers", () => {
  assert.equal(value("\\frac{1}{4}+0{,}5"), "0{,}75");
  assert.equal(value("\\frac12"), "0{,}5");
  assert.equal(value("\\dfrac{3}{4}"), "0{,}75");
  assert.equal(value("\\frac{1}{3}"), "\\frac{1}{3}");
  assert.equal(value("1/3"), "0{,}3333333333");
  assert.equal(value("\\frac{2}{3}\\cdot3"), "2");
  assert.equal(value("\\sqrt{16}"), "4");
  assert.equal(value("\\sqrt{2}"), "1{,}414213562");
  assert.equal(value("\\sqrt[3]{27}"), "3");
  assert.equal(value("\\sqrt[3]{-8}"), "-2");
  assert.equal(value("2^{10}"), "1024");
  assert.equal(value("4^{0{,}5}"), "2");
  // TeX reads a bare superscript as one character, as KaTeX draws it.
  assert.equal(value("2^10"), "0");
  assert.equal(value("2^3"), "8");
});

test("brackets, absolute value and implicit products", () => {
  assert.equal(value("\\left(1+2\\right)^2"), "9");
  assert.equal(value("[1+2]\\cdot\\{3\\}"), "9");
  assert.equal(value("\\left[2+\\left(3\\right)\\right]"), "5");
  assert.equal(value("|2-5|"), "3");
  assert.equal(value("\\left|2-5\\right|"), "3");
  assert.equal(value("\\lvert -4 \\rvert"), "4");
  assert.equal(value("2(3+1)"), "8");
  assert.equal(value("(1+2)(3+4)"), "21");
  assert.equal(value("2\\pi"), "6{,}283185307");
  assert.equal(value("3\\sqrt{4}"), "6");
});

test("constants and functions", () => {
  assert.equal(value("\\pi"), "3{,}141592654");
  assert.equal(value("e"), "2{,}718281828");
  assert.equal(value("\\sin(\\pi/6)"), "0{,}5");
  assert.equal(value("\\sin\\pi"), "0");
  assert.equal(value("\\cos 0"), "1");
  assert.equal(value("\\sin^2(1)+\\cos^2(1)"), "1");
  assert.equal(value("\\ln\\left(e^2\\right)"), "2");
  assert.equal(value("\\log 1000"), "3");
  assert.equal(value("\\log_2 8"), "3");
  assert.equal(value("\\log_{2}{1024}"), "10");
  assert.equal(value("\\exp(0)"), "1");
  assert.equal(value("\\operatorname{sin}(0)"), "0");
  assert.equal(value("\\arctan 1 \\cdot 4"), "3{,}141592654");
});

test("factorial and percent", () => {
  assert.equal(value("5!"), "120");
  assert.equal(value("0!"), "1");
  assert.equal(value("10\\%\\cdot50"), "5");
  assert.equal(value("200\\cdot 15\\%"), "30");
});

test("spacing commands are ignored", () => {
  assert.equal(value("2 \\, + \\; 3 \\quad \\cdot 4"), "14");
  assert.equal(value("2~+~2"), "4");
});

test("big and small results use scientific notation", () => {
  assert.equal(value("10^{20}"), "1\\times10^{20}");
  assert.equal(value("2^{64}"), "1{,}844674407\\times10^{19}");
  assert.equal(value("10^{-9}"), "1\\times10^{-9}");
  assert.equal(value("0.000123", "en"), "0.000123");
});

test("formulas that aren't calculations or have no result", () => {
  assert.equal(reason("x+1"), "unknown");
  assert.equal(reason("2a"), "unknown");
  assert.equal(reason("\\lim_{x\\to 0} x"), "unsupported");
  assert.equal(reason("\\det(2)"), "unsupported");
  assert.equal(reason("2+"), "syntax");
  assert.equal(reason("(2+3"), "syntax");
  assert.equal(reason("\\frac{1}"), "syntax");
  assert.equal(reason("1/0"), "divzero");
  assert.equal(reason("\\frac{1}{2-2}"), "divzero");
  assert.equal(reason("\\sqrt{-1}"), "domain");
  assert.equal(reason("\\ln 0"), "domain");
  assert.equal(reason("(-8)^{0{,}5}"), "domain");
  assert.equal(reason("(-1)!"), "domain");
  assert.equal(reason("10^{10^{10}}"), "overflow");
  assert.equal(reason("5000!"), "overflow");
});

test("findPendingFormula only answers formulas that end asking for a result", () => {
  assert.deepEqual(pick(findPendingFormula("2+3\\cdot4=")), {
    expr: "2+3\\cdot4",
    insertFrom: 10,
    insertTo: 10,
  });
  assert.deepEqual(pick(findPendingFormula("2+3 = ")), {
    expr: "2+3 ",
    insertFrom: 5,
    insertTo: 5,
  });
  assert.equal(findPendingFormula("2+3=5"), null);
  assert.equal(findPendingFormula("2+3"), null);
  assert.equal(findPendingFormula("="), null);
  assert.equal(findPendingFormula("a:="), null);
  assert.equal(findPendingFormula("a=="), null);
  assert.equal(findPendingFormula("x \\leq"), null);
  // Only the last step of a chain is evaluated.
  assert.equal(findPendingFormula("a = 2+3 =").expr, " 2+3 ");
  assert.equal(findPendingFormula("x \\leq 2+3 =").expr, " 2+3 ");
  assert.equal(findPendingFormula("A &= 2+3=").expr, " 2+3");
  // `= ?` replaces the question mark.
  assert.deepEqual(pick(findPendingFormula("2+3 = ?")), {
    expr: "2+3 ",
    insertFrom: 6,
    insertTo: 7,
  });
  // `\approx` asks too.
  assert.deepEqual(pick(findPendingFormula("\\pi\\approx")), {
    expr: "\\pi",
    insertFrom: 10,
    insertTo: 10,
  });
  // A factorial before the `=` is not `!=`.
  assert.equal(findPendingFormula("5!=").expr, "5!");
});

test("completeFormula returns the text and where it goes", () => {
  assert.deepEqual(completeFormula("2+3\\cdot4="), {
    ok: true,
    insertFrom: 10,
    insertTo: 10,
    text: "14",
  });
  assert.deepEqual(completeFormula("1/0="), {
    ok: false,
    insertFrom: 4,
    insertTo: 4,
    reason: "divzero",
  });
  assert.equal(completeFormula("x+1=").ok, false);
  assert.equal(completeFormula("2+3=5"), null);
  const pi = completeFormula("\\pi\\approx");
  assert.equal(pi.text, "3{,}141592654");
});

test("variables defined earlier in the note", () => {
  const scope = new Map();
  const define = (body) => {
    const d = readDefinition(body, "es", scope);
    assert.ok(d, `${body} should define a variable`);
    scope.set(d.name, d.value);
    return d.name;
  };
  assert.equal(define("a = 3"), "a");
  assert.equal(define("v_{0} := 12"), "v_0");
  assert.equal(define("\\alpha=2a"), "\\alpha");
  assert.equal(define("\\text{precio} = 20\\cdot1{,}21"), "precio");
  assert.equal(define("t = 2+3 = 5"), "t");
  assert.equal(evaluateLatex("2a+1", "es", scope).latex, "7");
  assert.equal(evaluateLatex("v_0/4", "es", scope).latex, "3");
  assert.equal(evaluateLatex("v_{0}\\cdot a", "es", scope).latex, "36");
  assert.equal(evaluateLatex("\\alpha^2", "es", scope).latex, "36");
  assert.equal(evaluateLatex("\\text{precio}\\cdot 2", "es", scope).latex, "48{,}4");
  assert.equal(evaluateLatex("ta", "es", scope).latex, "15");
  assert.equal(evaluateLatex("e", "es", scope).latex, "2{,}718281828");
  assert.equal(evaluateLatex("b+1", "es", scope).reason, "unknown");
  assert.equal(completeFormula("x = 2a =", "es", scope).text, "6");
  // Not definitions.
  assert.equal(readDefinition("2+3=5"), null);
  assert.equal(readDefinition("f(x) = 2x"), null);
  assert.equal(readDefinition("a ="), null);
  assert.equal(readDefinition("y = 2x"), null);
});

test("blocks: aligned steps and closing environments", () => {
  assert.equal(findPendingFormula("x &= 2+3 \\\\\n  &=").expr, " 2+3 ");
  const aligned = "\\begin{aligned}\nx &= 2+3\\cdot4 \\\\\n&=\n\\end{aligned}";
  const c = completeFormula(aligned);
  assert.equal(c.text, "14");
  assert.equal(aligned.slice(0, c.insertFrom).endsWith("&="), true);
  assert.equal(completeFormula("2+2=\n").text, "4");
});

test("recalcFormula fills asks and corrects stale results only", () => {
  assert.deepEqual(recalcFormula("2+3="), { from: 4, to: 4, text: "5" });
  assert.deepEqual(recalcFormula("2+3=6"), { from: 4, to: 5, text: "5" });
  assert.deepEqual(recalcFormula("10/4 = 2{,}4"), { from: 7, to: 12, text: "2{,}5" });
  assert.equal(recalcFormula("2+3=5"), null);
  assert.equal(recalcFormula("10/4 = 2.4").text, "2.5");
  assert.equal(recalcFormula("10/4 = 2,4").text, "2,5");
  assert.equal(recalcFormula("1/2=0,5"), null);
  assert.equal(recalcFormula("x+1=5"), null);
  assert.equal(recalcFormula("1/0="), null);
  // A definition keeps its value even if the note defined the name before.
  assert.equal(recalcFormula("a = 3", "es", new Map([["a", 2]])), null);
  assert.equal(recalcFormula("5 = 5"), null);
});

test("degrees", () => {
  assert.equal(value("\\sin(30^\\circ)"), "0{,}5");
  assert.equal(value("\\cos 60^{\\circ}"), "0{,}5");
  assert.equal(value("\\tan(45°)"), "1");
  assert.equal(value("180^\\circ"), "3{,}141592654");
});

test("periodic results of fractions stay fractions; \\approx asks for decimals", () => {
  assert.equal(value("\\frac{1}{3}+\\frac{1}{4}"), "\\frac{7}{12}");
  assert.equal(value("\\frac{1}{4}+\\frac{1}{4}"), "0{,}5");
  assert.equal(value("\\frac{2}{3}-1"), "-\\frac{1}{3}");
  assert.equal(value("\\frac{1}{3}\\cdot 3"), "1");
  assert.equal(value("\\frac{\\pi}{3}"), "1{,}047197551");
  assert.equal(completeFormula("\\frac{1}{3}\\approx").text, "0{,}3333333333");
  assert.equal(completeFormula("\\frac{1}{3}=").text, "\\frac{1}{3}");
});

test("units", () => {
  assert.equal(value("2\\,\\mathrm{m}+30\\,\\mathrm{cm}"), "2{,}3\\,\\mathrm{m}");
  assert.equal(value("30\\,\\mathrm{cm}+2\\,\\mathrm{m}"), "230\\,\\mathrm{cm}");
  assert.equal(value("\\frac{100\\,\\mathrm{km}}{2\\,\\mathrm{h}}"), "50\\,\\mathrm{km/h}");
  assert.equal(value("3\\,\\mathrm{m}\\cdot 4\\,\\mathrm{m}"), "12\\,\\mathrm{m^{2}}");
  assert.equal(value("\\sqrt{16\\,\\mathrm{m}^2}"), "4\\,\\mathrm{m}");
  assert.equal(value("\\frac{1\\,\\mathrm{km}}{1\\,\\mathrm{m}}"), "1000");
  assert.equal(value("20\\,\\text{€}\\cdot 3"), "60\\,\\text{€}");
  assert.equal(
    value("5\\,\\mathrm{kg}\\cdot 9{,}8\\,\\mathrm{m/s^2}"),
    "49\\,\\mathrm{kg\\cdot m/s^{2}}",
  );
  assert.equal(
    value("1{,}5\\,\\mathrm{kWh}\\cdot 0{,}2\\,\\text{€}/\\mathrm{kWh}"),
    "0{,}3\\,\\text{€}",
  );
  assert.equal(reason("2\\,\\mathrm{m}+3\\,\\mathrm{s}"), "units");
  assert.equal(reason("2+3\\,\\mathrm{m}"), "units");
  assert.equal(reason("\\sin(2\\,\\mathrm{m})"), "units");
  assert.equal(reason("\\mathrm{xyz}+1"), "unknown");
});

test("converting to the unit written after the `=`", () => {
  assert.equal(completeFormula("90\\,\\mathrm{km/h}=\\mathrm{m/s}").text, "25\\,");
  const c = completeFormula("5\\,\\mathrm{km} = \\,\\mathrm{m}");
  assert.equal(c.text, "5000");
  assert.equal(c.insertFrom, "5\\,\\mathrm{km} =".length);
  assert.equal(completeFormula("1\\,\\mathrm{h}=?\\,\\mathrm{min}").text, "60");
  assert.equal(completeFormula("2\\,\\mathrm{m}=\\mathrm{s}").reason, "units");
  assert.equal(completeFormula("1\\,\\mathrm{ha}=\\mathrm{m}^2").text, "10000\\,");
});

test("variables keep their units, and recalculation handles them", () => {
  const scope = new Map();
  for (const body of ["d = 150\\,\\mathrm{km}", "t = 2\\,\\mathrm{h}"]) {
    const def = readDefinition(body, "es", scope);
    scope.set(def.name, def.value);
  }
  assert.equal(completeFormula("\\frac{d}{t}=", "es", scope).text, "75\\,\\mathrm{km/h}");
  assert.equal(completeFormula("d/t = \\mathrm{m/s}", "es", scope).text, "20{,}83333333\\,");
  assert.deepEqual(recalcFormula("2\\,\\mathrm{m}+1\\,\\mathrm{m}=4\\,\\mathrm{m}"), {
    from: 28,
    to: 29,
    text: "3",
  });
  assert.equal(recalcFormula("2\\,\\mathrm{m}+1\\,\\mathrm{m}=3\\,\\mathrm{m}"), null);
  assert.deepEqual(recalcFormula("\\frac{1}{3}+\\frac{1}{3}=\\frac{1}{3}"), {
    from: 24,
    to: 35,
    text: "\\frac{2}{3}",
  });
});

test("sums, products and definite integrals", () => {
  assert.equal(value("\\sum_{i=1}^{10} i"), "55");
  assert.equal(value("\\sum_{i=1}^{4} i^2 + 1"), "31");
  assert.equal(value("\\sum\\limits_{k=0}^{3} 2^k"), "15");
  assert.equal(value("\\prod_{k=1}^{5} k"), "120");
  assert.equal(value("2\\sum_{i=1}^{3} i"), "12");
  assert.equal(value("\\sum_{i=1}^{3}\\sum_{j=1}^{2} ij"), "18");
  assert.equal(value("\\sum_{i=5}^{1} i"), "0");
  assert.equal(value("\\int_0^1 x^2\\,dx"), "0{,}3333333333");
  assert.equal(value("\\int_{0}^{\\pi}\\sin(x)\\,\\mathrm{d}x"), "2");
  assert.equal(value("\\int_1^{e} \\frac{1}{t}\\, dt"), "1");
  assert.equal(value("\\int_0^2 3\\,dx + 1"), "7");
  const scope = new Map([["n", { si: new Decimal(4), unit: null }]]);
  assert.equal(evaluateLatex("\\sum_{i=1}^{n} i", "es", scope).latex, "10");
  assert.equal(reason("\\sum_{i=1}^{2{,}5} i"), "domain");
  assert.equal(reason("\\int_0^1 x^2"), "syntax");
});

test("temperatures convert to the unit written after the `=`", () => {
  assert.equal(completeFormula("25\\,^\\circ\\mathrm{C}=^\\circ\\mathrm{F}").text, "77\\,");
  assert.equal(completeFormula("98{,}6\\,^\\circ\\mathrm{F} = \\,^\\circ\\mathrm{C}").text, "37");
  assert.equal(completeFormula("0\\,\\mathrm{°C}=\\mathrm{K}").text, "273{,}15\\,");
  assert.equal(completeFormula("300\\,\\mathrm{K}=°\\mathrm{C}").text, "26{,}85\\,");
  assert.equal(completeFormula("20\\,^\\circ\\mathrm{C}+5\\,^\\circ\\mathrm{C}=").reason, "units");
  assert.equal(completeFormula("25\\,^\\circ\\mathrm{C}=\\mathrm{m}").reason, "units");
});

test("an `=` inside braces is not a step of the chain", () => {
  assert.equal(completeFormula("\\sum_{i=1}^{10} i^2=").text, "385");
  assert.equal(completeFormula("S = \\prod_{k=1}^{6} k =").text, "720");
  const def = readDefinition("S = \\sum_{i=1}^{3} i");
  assert.equal(def.name, "S");
  assert.equal(def.value.si.toString(), "6");
});

test("calculator extras: combinatorics, lists, floor, mod, hyperbolic inverses", () => {
  assert.equal(value("\\binom{5}{2}"), "10");
  assert.equal(value("{}^{5}\\mathrm{P}_{2}"), "20");
  assert.equal(value("2\\cdot{}^{5}\\mathrm{P}_{2}"), "40");
  assert.equal(value("\\gcd(12,\\,18)"), "6");
  assert.equal(value("\\operatorname{lcm}(4,\\,6)"), "12");
  assert.equal(value("\\max(1,\\,5,\\,3)"), "5");
  assert.equal(value("\\lfloor 2{,}7\\rfloor"), "2");
  assert.equal(value("\\lceil 2{,}1\\rceil"), "3");
  assert.equal(value("17\\bmod 5"), "2");
  assert.equal(value("-1\\bmod 5"), "4");
  assert.equal(value("\\operatorname{arsinh}(0)"), "0");
  assert.equal(reason("\\binom{2}{5}"), "domain");
});

test("calculator angle units and degrees-minutes-seconds", () => {
  const deg = (expr) => {
    const r = evaluateLatex(expr, "es", undefined, { angle: "deg" });
    assert.ok(r.ok, expr);
    return r.latex;
  };
  assert.equal(deg("\\sin(30)"), "0{,}5");
  assert.equal(deg("\\sin(180)"), "0");
  assert.equal(deg("\\tan(45)"), "1");
  assert.equal(deg("\\arcsin(0{,}5)"), "30");
  assert.equal(deg("2^\\circ30'"), "2{,}5");
  assert.equal(deg("2^\\circ30'36''"), "2{,}51");
  assert.equal(value("\\sin(90^\\circ)"), "1");
  assert.equal(value("\\sin(30^\\circ)"), "0{,}5");
  const tan90 = evaluateLatex("\\tan(90)", "es", undefined, { angle: "deg" });
  assert.equal(tan90.ok, false);
});

test("a written fraction equal to the decimal result isn't stale", () => {
  assert.equal(recalcFormula("\\frac{1}{4}+\\frac{1}{4}=\\frac{1}{2}"), null);
  assert.equal(recalcFormula("1/2=0{,}5"), null);
});

test("cells of named tables can be used in formulas", async () => {
  const { plainQuantity } = await import("../src/components/editors/calc/latexCalc.ts");
  const scope = new Map([["ventas!D5", plainQuantity("1234.5")]]);
  const r = completeFormula("\\text{Ventas!$d$5}\\cdot2=", "es", scope);
  assert.ok(r && r.ok, JSON.stringify(r));
  assert.equal(evaluateLatex("\\text{ventas!D5}+0{,}5", "es", scope).latex, "1235");
});
