// Proofreader worker: loads the WASM speller (notium-core::proofread) and the
// Spanish and English dictionaries once, then answers the editor without
// blocking the UI thread (docs/SPELLCHECK_PLAN.md §3.1).
import init, { Speller } from "../../web/wasm/pkg/notium_wasm.js";
import type { Issue, WorkerRequest, WorkerResponse } from "./protocol";

let speller: Speller | null = null;
let ready: Promise<Speller> | null = null;

const DICTS: [code: string, aff: string, dic: string][] = [
  ["es", "es/es.aff", "es/es.dic"],
  ["en", "en/en_US.aff", "en/en_US.dic"],
];

async function text(path: string): Promise<string> {
  const res = await fetch(new URL(`/dictionaries/${path}`, self.location.origin));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

function load(words: string[]): Promise<Speller> {
  ready ??= (async () => {
    await init();
    const s = new Speller();
    const files = await Promise.all(
      DICTS.map(async ([code, aff, dic]) => [code, await text(aff), await text(dic)] as const),
    );
    for (const [code, aff, dic] of files) s.add_language(code, aff, dic);
    s.add_word_list(await text("tech-terms.txt").catch(() => ""));
    for (const w of words) s.add_personal(w);
    speller = s;
    return s;
  })();
  return ready;
}

async function handle(req: WorkerRequest): Promise<WorkerResponse["result"]> {
  switch (req.type) {
    case "init":
      await load(req.words);
      return null;
    case "check": {
      const s = await load([]);
      return JSON.parse(
        s.proofread_lines(
          JSON.stringify(req.lines),
          JSON.stringify(req.muted),
          JSON.stringify(req.langs),
        ),
      ) as Issue[][];
    }
    case "suggest": {
      const s = await load([]);
      return JSON.parse(s.suggest(req.word, req.max, req.lang)) as string[];
    }
    case "add":
      (await load([])).add_personal(req.word);
      return null;
    case "remove":
      (await load([])).remove_personal(req.word);
      return null;
    case "words": {
      const s = await load([]);
      s.clear_personal();
      for (const w of req.words) s.add_personal(w);
      return null;
    }
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    const result = await handle(data);
    self.postMessage({ id: data.id, result } satisfies WorkerResponse);
  } catch (e) {
    ready = speller ? ready : null;
    self.postMessage({ id: data.id, result: null, error: String(e) } satisfies WorkerResponse);
  }
};
