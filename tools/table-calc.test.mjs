import test from "node:test";
import assert from "node:assert/strict";
import {
  autoSumFormula,
  collectNamedTables,
  formulaRefs,
  shiftFormula,
  tableWithValues,
  evaluateTable,
  isFormula,
  parseCellNumber,
  columnIndex,
  columnName,
  detectTableLocale,
} from "../src/components/editors/calc/tableCalc.ts";

/** Display of every cell: formula results, or the raw text for plain cells. */
const shown = (grid, locale = "es") =>
  evaluateTable(grid, locale).map((row, r) => row.map((cell, c) => cell.display ?? grid[r][c]));
const at = (grid, r, c, locale = "es") => shown(grid, locale)[r][c];

const sales = [
  ["Mes", "Ventas", "Gastos", "Neto"],
  ["Enero", "1.200", "800", "=B2-C2"],
  ["Febrero", "1.500,50", "900", "=B3-C3"],
  ["Marzo", "980", "1.100", "=B4-C4"],
  ["Total", "=SUM(B2:B4)", "=SUMA(C2:C4)", "=SUM(D2:D4)"],
];

test("cell references and arithmetic", () => {
  assert.deepEqual(shown(sales)[1], ["Enero", "1.200", "800", "400"]);
  assert.equal(at(sales, 2, 3), "600,50");
  assert.equal(at(sales, 3, 3), "-120");
});

test("SUM over ranges, including other formulas", () => {
  assert.deepEqual(shown(sales)[4], ["Total", "3.680,50", "2.800", "880,50"]);
});

test("AVERAGE, MIN, MAX, COUNT and Spanish names", () => {
  const g = [
    ["A", "B"],
    ["2", "x"],
    ["4", ""],
    ["9", "=AVERAGE(A2:A4)"],
    ["=MIN(A2:A4)", "=MAX(A2:A4)"],
    ["=COUNT(A2:B4)", "=CONTARA(A2:B4)"],
    ["=PROMEDIO(A2:A4)", "=CONTAR(B2:B4)"],
  ];
  const s = shown(g);
  assert.equal(s[3][1], "5");
  assert.deepEqual(s[4], ["2", "9"]);
  // COUNT: numbers only (the AVERAGE formula in B4 counts); COUNTA: every non-empty cell.
  assert.deepEqual(s[5], ["4", "5"]);
  assert.deepEqual(s[6], ["5", "1"]);
});

test("operator precedence, parentheses, power, percent, unary minus", () => {
  const g = [["=2+3*4", "=(2+3)*4", "=2^3^2", "=-2^2", "=50%*A1", "=10/4", "=0.1+0.2"]];
  assert.deepEqual(shown(g), [["14", "20", "64", "4", "7", "2,5", "0,3"]]);
});

test("only ; separates arguments; , and . are decimal marks", () => {
  const g = [["2", "3", "=A1*1,5", "=A1*1.5", "=SUM(A1;B1;1,5)", "=SUM(A1,B1)"]];
  assert.deepEqual(shown(g)[0].slice(2), ["3", "3", "6,5", "=SUM(A1,B1)"]);
  const en = [["2", "3", "=A1*1.5", "=A1*1,5", "=SUM(A1;B1;1.5)"]];
  assert.deepEqual(shown(en, "en")[0].slice(2), ["3", "3", "6.5"]);
  // A comma between arguments is not a formula, and says why on hover.
  assert.deepEqual(evaluateTable(g, "es")[0][5].syntax, {
    code: "syntax-comma",
    params: undefined,
  });
});

test("absolute references and lowercase work", () => {
  const g = [["5", "=$A$1*2", "=a1+b1", "=sum(a1:b1)"]];
  assert.deepEqual(shown(g)[0].slice(1), ["10", "15", "15"]);
});

test("errors read like Excel", () => {
  const g = [
    ["texto", "0", "=A1+1", "=1/B1"],
    ["=C1", "=FOO(1)", "=Z9", "=D2"],
    ["=AVERAGE(C3:D3)", "=A3+1", "", ""],
  ];
  const s = shown(g);
  assert.equal(s[0][2], "#VALUE!");
  assert.equal(s[0][3], "#DIV/0!");
  assert.equal(s[1][0], "#VALUE!"); // errors propagate
  assert.equal(s[1][1], "#NAME?");
  assert.equal(s[1][2], "#REF!");
  assert.equal(s[1][3], "#CIRC!");
  assert.equal(s[2][0], "#DIV/0!"); // average of nothing
});

test("circular references through other cells", () => {
  const g = [["=B1+1", "=A1+1", "=5"]];
  const s = shown(g);
  assert.equal(s[0][0], "#CIRC!");
  assert.equal(s[0][1], "#CIRC!");
  assert.equal(s[0][2], "5");
});

test("empty cells count as zero; missing columns in short rows are empty", () => {
  const g = [["A", "B", "C"], ["1"], ["=A2+B2+C2"]];
  assert.equal(at(g, 2, 0), "1");
});

test("ROUND and ABS", () => {
  const g = [["=ROUND(2,345;2)", "=REDONDEAR(2,5)", "=ROUND(-2,5)", "=ABS(-3)", "=ROUND(1234;-2)"]];
  assert.deepEqual(shown(g)[0], ["2,35", "3", "-3", "3", "1200"]);
});

test("cells that are not formulas stay untouched", () => {
  assert.equal(isFormula("==resaltado=="), false);
  assert.equal(isFormula(" = 1+1"), true);
  const g = [["==mark==", "=)(", "= no es fórmula", "=1+"]];
  const r = evaluateTable(g, "es")[0];
  assert.ok(r.every((c) => !c.formula && c.display === null));
});

test("number literals in cells", () => {
  const n = (s, l = "es") => parseCellNumber(s, l)?.toString() ?? null;
  assert.equal(n("1.234,56"), "1234.56");
  assert.equal(n("1.234"), "1234");
  assert.equal(n("3.5"), "3.5");
  assert.equal(n("12 €"), "12");
  assert.equal(n("-3,5"), "-3.5");
  assert.equal(n("15 %"), "0.15");
  assert.equal(n("**42**"), "42");
  assert.equal(n("1,234.50", "en"), "1234.5");
  assert.equal(n("$1,234.50", "en"), "1234.5");
  assert.equal(n("1,5", "en"), "1.5");
  assert.equal(n("abc"), null);
  assert.equal(n("2024-01-05"), "45296"); // a date: Excel's serial day
  assert.equal(n("1.2.3"), null);
});

test("column names", () => {
  assert.equal(columnIndex("A"), 0);
  assert.equal(columnIndex("AA"), 26);
  assert.equal(columnName(0), "A");
  assert.equal(columnName(27), "AB");
});

test("the table's own number style wins over the app language", () => {
  // A Spanish note opened with the app in English.
  assert.deepEqual(shown(sales, "en")[4], ["Total", "3.680,50", "2.800", "880,50"]);
  assert.equal(detectTableLocale([["1,500.25", "3"]], "es"), "en");
  assert.equal(detectTableLocale([["3,5"]], "en"), "es");
  assert.equal(detectTableLocale([["1.200", "1,200"]], "en"), "en"); // nothing decides
});

test("no-break spaces around currency", () => {
  assert.equal(parseCellNumber("12\u00a0€", "es")?.toString(), "12");
});

// ---------------------------------------------------------------- phase 2

test("results look like their operands: thousands, decimals, currency, percent", () => {
  const g = [
    ["Concepto", "Importe"],
    ["Sueldo", "38.000 €"],
    ["Plan", "3.800,50 €"],
    ["IVA", "21 %"],
    ["Total", "=B2+B3"],
    ["Con IVA", "=B5*(1+B4)"],
    ["Cuota", "=B2*B4"],
    ["Mitad", "=B4/2"],
  ];
  const s = shown(g);
  assert.equal(s[4][1], "41.800,50 €");
  assert.equal(s[5][1], "50.578,61 €");
  assert.equal(s[6][1], "7.980 €");
  assert.equal(s[7][1], "10,5 %");
  assert.equal(at([["$1,234.50", "=A1*2"]], 0, 1, "en"), "$2,469.00");
});

test("whole columns and SUM() of the cells above", () => {
  const g = [
    ["Mes", "Importe"],
    ["Ene", "10"],
    ["Feb", "20"],
    ["Mar", "30"],
    ["Total", "=SUM(B:B)"],
    ["Media", "=AVERAGE(B:B)"],
    ["Arriba", "=SUM()"],
  ];
  const s = shown(g);
  assert.equal(s[4][1], "60");
  assert.equal(s[5][1], "20"); // the Total row isn't counted
  // SUM() takes everything above, totals included, like Excel's AutoSum would.
  assert.equal(s[6][1], "140");
});

test("IF, AND, OR, NOT and comparisons", () => {
  const g = [
    ["Nota", "Resultado", "Ok"],
    ["7", '=SI(A2>=5;"Aprobado";"Suspenso")', "=Y(A2>5;A2<10)"],
    ["3", '=IF(A3>=5;"Aprobado";"Suspenso")', "=O(A3>5;A3=3)"],
    ["", '=IF(A4="";"vacío";"lleno")', "=NO(A2<5)"],
    ["abc", '=A5="ABC"', "=A2<>A3"],
  ];
  const s = shown(g);
  assert.deepEqual(s[1].slice(1), ["Aprobado", "VERDADERO"]);
  assert.deepEqual(s[2].slice(1), ["Suspenso", "VERDADERO"]);
  assert.deepEqual(s[3].slice(1), ["vacío", "VERDADERO"]);
  assert.deepEqual(s[4].slice(1), ["VERDADERO", "VERDADERO"]);
  assert.equal(at([["=1<2"]], 0, 0, "en"), "TRUE");
});

test("SUMIF, COUNTIF, AVERAGEIF with criteria and wildcards", () => {
  const g = [
    ["Estado", "Importe"],
    ["pagado", "100"],
    ["pendiente", "50"],
    ["pagado", "25"],
    ["pendiente", "x"],
    ['=SUMAR.SI(A2:A5;"pagado";B2:B5)', '=CONTAR.SI(A2:A5;"pend*")'],
    ['=SUMIF(B2:B5;">30")', '=COUNTIF(A2:A5;"<>pagado")'],
    ['=PROMEDIO.SI(A2:A5;"pagado";B2:B5)', "=CONTAR.SI(B2:B5;100)"],
  ];
  const s = shown(g);
  assert.deepEqual(s[5], ["125", "2"]);
  assert.deepEqual(s[6], ["150", "2"]);
  assert.deepEqual(s[7], ["62,5", "1"]);
});

test("MEDIAN, PRODUCT, MOD, POWER, SQRT, INT, ROUNDUP/DOWN, IFERROR", () => {
  const g = [
    ["1", "5", "3", "8"],
    ["=MEDIANA(A1:D1)", "=PRODUCTO(A1:C1)", "=RESIDUO(-3;2)", "=POTENCIA(2;10)"],
    ["=RAIZ(16)", "=ENTERO(-2,5)", "=REDONDEAR.MAS(2,11;1)", "=REDONDEAR.MENOS(2,99;1)"],
    ['=SI.ERROR(1/0;"n/d")', "=IFERROR(A1*2;0)", "=RAIZ(-1)", "=SUM()"],
  ];
  const s = shown(g);
  assert.deepEqual(s[1], ["4", "15", "1", "1024"]);
  assert.deepEqual(s[2], ["4", "-3", "2,2", "2,9"]);
  assert.deepEqual(s[3], ["n/d", "2", "#NUM!", "1026,9"]); // the header row is left out
});

test("text and & concatenation", () => {
  const g = [["Ana", "García", '=A1&" "&B1', '=CONCAT(A1;"-";2,5)', '="Total: "&SUM(1;2)']];
  assert.deepEqual(shown(g)[0].slice(2), ["Ana García", "Ana-2,5", "Total: 3"]);
});

// ---------------------------------------------------------------- phase 3

test("named tables are found by their ^name and can be referred to", () => {
  const lines = [
    "| Mes | Ventas |",
    "| --- | --- |",
    "| Ene | 100 |",
    "| Feb | 200 |",
    "",
    "^ventas",
    "",
    "| Concepto | Valor |",
    "| --- | --- |",
    "| Total ventas | =ventas!B2+ventas!B3 |",
    "| Suma | =SUM(Ventas!B2:B3) |",
    "| Columna | =SUM(ventas!B:B) |",
    "| Nada | =otra!A1 |",
  ];
  const tables = collectNamedTables(lines);
  assert.deepEqual([...tables.keys()], ["ventas"]);
  const grid = [
    ["Concepto", "Valor"],
    ...lines.slice(9).map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    ),
  ];
  const r = evaluateTable(grid, "es", { tables });
  assert.deepEqual(
    r.slice(1).map((row) => row[1].display),
    ["300", "300", "300", "#REF!"],
  );
});

test("references between tables can't loop forever", () => {
  const tables = new Map([
    ["a", [["x"], ["=b!A2"]]],
    ["b", [["y"], ["=a!A2"]]],
  ]);
  const r = evaluateTable(tables.get("a"), "es", { tables, name: "a" });
  assert.equal(r[1][0].display, "#CIRC!");
});

test("inserting and deleting rows keeps formulas on the same cells", () => {
  const self = { row: 4, col: 1 };
  const row = (at, delta) => ({ axis: "row", at, delta });
  // Insert a row at index 2 (A1 row 3): references below move down, ranges grow.
  assert.equal(shiftFormula("=SUM(B2:B4)+B4", row(2, 1), self), "=SUM(B2:B5)+B5");
  // Insert right below the range, above the Total: the range grows into the new row.
  assert.equal(shiftFormula("=SUM(B2:B4)", row(4, 1), self), "=SUM(B2:B5)");
  // Delete row index 2: the range shrinks; a reference to it is #REF!.
  assert.equal(shiftFormula("=SUM(B2:B4)", row(2, -1), self), "=SUM(B2:B3)");
  assert.equal(shiftFormula("=B3*2", row(2, -1), self), "=#REF!*2");
  // Strings, other tables and function names are left alone.
  assert.equal(
    shiftFormula('=IF(B4>0;"B4";ventas!B4)+LOG10(1)', row(1, 1), self),
    '=IF(B5>0;"B4";ventas!B4)+LOG10(1)',
  );
  // Columns, including whole-column ranges and $.
  const col = (at, delta) => ({ axis: "col", at, delta });
  assert.equal(shiftFormula("=$C$2+SUM(B:C)", col(1, 1), self), "=$D$2+SUM(C:D)");
  assert.equal(shiftFormula("=C2-B2", col(1, -1), self), "=B2-#REF!");
});

// ---------------------------------------------------------------- phase 4

test("dates: TODAY, differences in days, DATE, YEAR/MONTH/DAY", () => {
  const today = new Date(2026, 11, 9);
  const g = [
    ["Inicio", "Fin", "Días"],
    ["01/12/2026", "2026-12-25", "=B2-A2"],
    ["=HOY()", "=A2+30", "=DIAS(B2;A3)"],
    ["=FECHA(2026;13;1)", '=AÑO(B2)&"-"&MES(B2)&"-"&DIA(B2)', "=HOY()-A2"],
  ];
  const s = evaluateTable(g, "es", { today }).map((r) => r.map((c) => c.display));
  assert.equal(s[1][2], "24");
  assert.deepEqual(s[2], ["09/12/2026", "31/12/2026", "16"]);
  assert.deepEqual(s[3], ["01/01/2027", "2026-12-25", "8"]);
});

test("copy with values: formulas become their results, the rest stays", () => {
  const rows = ["| A | B |", "| --- | ---: |", "| 2 | =A2*3 |", "| x \\| y | =1/0 |"];
  assert.equal(
    tableWithValues(rows, "es"),
    "| A | B |\n| --- | ---: |\n| 2 | 6 |\n| x \\| y | #DIV/0! |",
  );
});

test("Σ sums the numbers above, else to the left", () => {
  const g = [
    ["Mes", "Importe", "Extra"],
    ["Ene", "10", "1"],
    ["Feb", "20", "2"],
    ["Total", "", ""],
    ["5", "6", ""],
  ];
  assert.equal(autoSumFormula(g, 3, 1, "es"), "=SUMA(B2:B3)");
  assert.equal(autoSumFormula(g, 4, 2, "en"), "=SUM(A5:B5)");
  assert.equal(autoSumFormula(g, 1, 0, "en"), "=SUM()");
});

test("refs of a formula being typed, for highlighting", () => {
  assert.deepEqual(formulaRefs("=SUM(B2:B4)+C1", "es"), [
    { from: { row: 1, col: 1 }, to: { row: 3, col: 1 } },
    { from: { row: 0, col: 2 }, to: { row: 0, col: 2 } },
  ]);
  assert.deepEqual(formulaRefs("=A1+ventas!B2+(", "es"), [
    { from: { row: 0, col: 0 }, to: { row: 0, col: 0 } },
  ]);
});

test("MONEDA formats a result as money and keeps it a number", () => {
  const grid = (f) => [
    ["A", "B"],
    ["x", "750 €"],
    ["y", f],
    ["z", "=B3+1"],
  ];
  const s = (f, ctx) => {
    const r = evaluateTable(grid(f), "es", ctx);
    return [r[2][1].display, r[3][1].display];
  };
  assert.deepEqual(s("=MONEDA(500*1,5)"), ["750,00 €", "751,00 €"]);
  assert.equal(s("=MONEDA(500*1,5; 0)")[0], "750 €");
  assert.equal(s('=MONEDA(500*1,5; "$")')[0], "750,00 $");
  assert.equal(s('=MONEDA(1234,5; 2; "USD")')[0], "1.234,50 USD");
  assert.equal(s("=CURRENCY(10/3)")[0], "3,33 €");
  assert.equal(s("=DOLLAR(1)")[0], "1,00 €");
  assert.equal(s('=MONEDA(1; "$"; 2)')[0], "#VALUE!");
  assert.equal(s("=MONEDA(1; -1)")[0], "#VALUE!");
  // Default currency from Ajustes, and the English position.
  assert.equal(s("=MONEDA(750)", { currency: "$" })[0], "750,00 $");
  const en = evaluateTable([["A"], ["1,500.50"], ["=MONEDA(A2*2)"], ['=CURRENCY(5; "€")']], "en");
  assert.equal(en[2][0].display, "$3,001.00");
  assert.equal(en[3][0].display, "€5.00");
});

test("currency signs written in a formula", () => {
  const at1 = (f, locale = "es") => evaluateTable([["A"], [f]], locale)[1][0].display;
  assert.equal(at1("=500 €*1,5"), "750 €");
  assert.equal(at1("=500€+1"), "501€");
  assert.equal(at1("=€500*1,5"), "€750");
  assert.equal(at1("=$10*3", "en"), "$30");
  assert.equal(at1("=1200 €"), "1.200 €");
  // `$A$1` is still a reference.
  assert.equal(evaluateTable([["7"], ["=$A$1*2"]], "es")[1][0].display, "14");
});

test("mixed currencies follow the meaning, not the order", () => {
  const grid = (f) => [
    ["A", "B", "C"],
    ["x", "2 €", "5 $"],
    ["y", "750 €", "250 €"],
    ["z", f, ""],
  ];
  const v = (f) => evaluateTable(grid(f), "es")[3][1].display;
  assert.equal(v("=B2+C2"), "#VALUE!");
  assert.equal(v("=SUMA(B2:C2)"), "#VALUE!");
  assert.equal(v("=B3+C3"), "1.000 €");
  assert.equal(v("=B2/C2"), "0,4");
  assert.equal(v("=C2/B2"), "2,5");
  assert.equal(v("=B3/C3"), "3");
  assert.equal(v("=B2*C2"), "10");
  assert.equal(v("=1/B2"), "0,5");
  assert.equal(v("=B3*2"), "1.500 €");
  assert.equal(v("=2*B3"), "1.500 €");
  assert.equal(v('=MONEDA(B3/C2; "$")'), "150,00 $");
});

test("a fixed number style shows every result in it", () => {
  const grid = [
    ["A", "B"],
    ["x", "1.200"],
    ["y", "750 €"],
    ["s", "=A2"],
  ];
  const at2 = (f, ctx) => evaluateTable([...grid, ["z", f]], "es", ctx)[4][1].display;
  assert.equal(at2("=B2*2"), "2.400");
  assert.equal(at2("=B2*2", { display: "en" }), "2,400");
  assert.equal(at2("=B3*2", { display: "en" }), "€1,500");
  assert.equal(at2("=B2/7", { display: "en" }), "171.4285714");
  assert.equal(at2("=B2*2", { display: "es" }), "2.400");
  // Plain results group their thousands in a fixed style.
  assert.equal(
    evaluateTable([["A"], ["1500"], ["=A2*2"]], "es", { display: "es" })[2][0].display,
    "3.000",
  );
});

test("errors say why, and where they come from", () => {
  const g = [
    ["A", "B", "C"],
    ["2 €", "5 $", "texto"],
    ["=A2+B2", "=A3*2", "=C2+1"],
    ["=FOO(1)", "=Z99", "=MONEDA()"],
    ["=1/0", "=B4", "=SUMA(A2"],
  ];
  const r = evaluateTable(g, "es");
  const why = (row, col) => r[row][col].value.info;
  assert.deepEqual(why(2, 0), { code: "currency-mix", params: { a: "€", b: "$" } });
  assert.deepEqual(why(2, 1), { code: "currency-mix", params: { a: "€", b: "$" }, at: "A3" });
  assert.deepEqual(why(2, 2), { code: "not-number", params: { text: "texto" } });
  assert.deepEqual(why(3, 0), { code: "unknown-function", params: { name: "FOO" } });
  assert.deepEqual(why(3, 1), { code: "out-of-table", params: { cell: "Z99" } });
  assert.equal(why(3, 2).code, "arg-count");
  assert.equal(why(4, 0).code, "div-zero");
  assert.equal(why(4, 1).at, "B4");
  assert.equal(r[4][2].syntax.code, "syntax-paren");
});
