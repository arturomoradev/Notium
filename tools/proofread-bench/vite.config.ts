// Phase 0 benchmark of the own spell checker (docs/SPELLCHECK_PLAN.md).
// `npm run bench:proofread` serves it on the LAN (or through `adb reverse`) so
// a phone can open it. Opening `/?auto` runs it at once; every run is printed
// here and saved to tools/proofread-bench/results.json (not committed).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));

const collectResults: Plugin = {
  name: "proofread-bench-results",
  configureServer(server) {
    server.middlewares.use("/__results", (req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        console.log(`\n[proofread-bench] ${body}\n`);
        writeFileSync(`${here}results.json`, body);
        res.end("ok");
      });
    });
  },
};

export default defineConfig({
  root: here,
  publicDir: "../../public",
  plugins: [collectResults],
  server: { port: 4180, strictPort: true, host: true, fs: { allow: ["../.."] } },
});
