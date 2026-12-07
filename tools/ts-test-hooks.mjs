// Node module hooks for the plain-Node test runs (no Vite).
// - Resolves Vite-style imports without extension ("./i18n", "./calc/calcExtension").
// - Swaps the browser-only modules the toolbar pulls in (the calculator store uses Svelte
//   runes, the CodeMirror calc extension needs the full editor) for empty stand-ins, so
//   the toolbar's command list can be tested on its own.
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const STUBS = {
  "/src/components/editors/calc/calcExtension.ts": "export const recalcFormulas = () => false;",
  "/src/components/editors/calc/sciCalcStore.svelte.ts":
    "export const sciCalc = { open: false, setOpen() {} };",
};

const isFile = (p) => existsSync(p) && statSync(p).isFile();

export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL;
  if (parent?.startsWith("file:") && (specifier.startsWith("./") || specifier.startsWith("../"))) {
    const path = fileURLToPath(new URL(specifier, parent));
    for (const candidate of [path, `${path}.ts`, `${path}/index.ts`]) {
      if (isFile(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  for (const [suffix, source] of Object.entries(STUBS)) {
    if (url.endsWith(suffix)) return { format: "module", source, shortCircuit: true };
  }
  return nextLoad(url, context);
}
