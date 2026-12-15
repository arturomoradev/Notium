// Phase 0 benchmark worker: loads the WASM speller and the dictionaries, then
// answers timing requests. Mirrors what the editor's Worker will do.
import init, { Speller } from "../../src/web/wasm/pkg/notium_wasm.js";

const now = () => performance.now();
let speller;

async function load() {
  const t0 = now();
  await init();
  const t1 = now();
  const get = (p) => fetch(`/dictionaries/${p}`).then((r) => r.text());
  const [esAff, esDic, enAff, enDic] = await Promise.all([
    get("es/es.aff"),
    get("es/es.dic"),
    get("en/en_US.aff"),
    get("en/en_US.dic"),
  ]);
  const t2 = now();
  speller = new Speller();
  speller.add_language("es", esAff, esDic);
  const t3 = now();
  speller.add_language("en", enAff, enDic);
  const t4 = now();
  return {
    wasmInit: t1 - t0,
    fetchDicts: t2 - t1,
    parseEs: t3 - t2,
    parseEn: t4 - t3,
    total: t4 - t0,
  };
}

function bench(text) {
  const paras = text.split(/\n\n+/);
  const t0 = now();
  let errors = [];
  for (const p of paras) errors = errors.concat(JSON.parse(speller.check_text(p)));
  const t1 = now();
  const sample = errors.slice(0, 10);
  const sugg = [];
  const times = [];
  for (const e of sample) {
    const s = now();
    sugg.push([e.word, JSON.parse(speller.suggest(e.word, 5, ""))]);
    times.push(now() - s);
  }
  times.sort((a, b) => a - b);
  return {
    paragraphs: paras.length,
    errors: errors.length,
    checkAll: t1 - t0,
    perParagraph: (t1 - t0) / paras.length,
    suggestMedian: times[Math.floor(times.length / 2)] ?? 0,
    suggestMax: times[times.length - 1] ?? 0,
    sample: sugg.slice(0, 5),
  };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") self.postMessage({ type: "load", result: await load() });
    else if (data.type === "bench") self.postMessage({ type: "bench", result: bench(data.text) });
  } catch (e) {
    self.postMessage({ type: "error", message: String(e) });
  }
};
