// Run Notium's proofreader over a whole vault and count what each rule flags,
// to find rules with too many false positives (docs/SPELLCHECK_PLAN.md §6).
// Everything stays on this computer: it only prints to the terminal.
//
//   npm run proofread:vault -- "<vault folder>" [--examples 5] [--json out.json]
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { initSync, Speller } from "../src/web/wasm/pkg/notium_wasm.js";
import { proseLines } from "../src/lib/proofread/prose.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const vault = args.find((a) => !a.startsWith("--"));
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
if (!vault) {
  console.error(
    'Uso: npm run proofread:vault -- "<carpeta del vault>" [--examples 5] [--json salida.json]',
  );
  process.exit(1);
}
const examplesPerRule = Number(opt("examples", 5));

initSync({ module: readFileSync(join(root, "src/web/wasm/pkg/notium_wasm_bg.wasm")) });
const dict = (p) => readFileSync(join(root, "public/dictionaries", p), "utf8");
const speller = new Speller();
speller.add_language("es", dict("es/es.aff"), dict("es/es.dic"));
speller.add_language("en", dict("en/en_US.aff"), dict("en/en_US.dic"));
speller.add_word_list(dict("tech-terms.txt"));

function* notes(dir) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* notes(path);
    else if (name.endsWith(".md")) yield path;
  }
}

const rules = new Map(); // rule -> { count, examples: [] }
const words = new Map(); // misspelled word -> count
let files = 0;
let lineCount = 0;
const t0 = performance.now();
for (const path of notes(vault)) {
  files++;
  const doc = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const lines = proseLines(doc);
  lineCount += lines.length;
  const results = JSON.parse(
    speller.proofread_lines(JSON.stringify(lines.map((l) => l.text)), "[]", "[]"),
  );
  lines.forEach((l, k) => {
    const raw = doc.slice(l.from, l.from + l.text.length);
    for (const i of results[k]) {
      const text = raw.slice(i.from, i.to);
      if (i.rule === "spell") words.set(text, (words.get(text) ?? 0) + 1);
      const r = rules.get(i.rule) ?? { count: 0, examples: [] };
      r.count++;
      if (r.examples.length < examplesPerRule) {
        const ctx = raw.slice(Math.max(0, i.from - 30), i.to + 30);
        r.examples.push(`${relative(vault, path)}: …${ctx}…  [${text}]`);
      }
      rules.set(i.rule, r);
    }
  });
}
const ms = performance.now() - t0;

console.log(`\n${files} notas, ${lineCount} líneas de prosa, ${Math.round(ms)} ms\n`);
for (const [rule, r] of [...rules].sort((a, b) => b[1].count - a[1].count)) {
  console.log(`${String(r.count).padStart(6)}  ${rule}`);
  for (const e of r.examples) console.log(`          ${e.replace(/\n/g, " ")}`);
}
const top = [...words].sort((a, b) => b[1] - a[1]).slice(0, 40);
console.log(`\nPalabras desconocidas más frecuentes (candidatas al diccionario personal):`);
console.log(top.map(([w, n]) => `${w} (${n})`).join(", "));
const out = opt("json");
if (out) {
  writeFileSync(
    out,
    JSON.stringify(
      { files, lines: lineCount, rules: Object.fromEntries(rules), words: top },
      null,
      2,
    ),
  );
  console.log(`\nGuardado en ${out}`);
}
