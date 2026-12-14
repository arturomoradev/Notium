// Worker entry: loads notium-core's WASM (titles, tags, hashes, frontmatter)
// once per isolate, then serves app.ts.
import wasmModule from "../../../src/web/wasm/pkg/notium_wasm_bg.wasm";
import { initCore } from "../../../src/web/core.ts";
import { handle, scheduled, type Env } from "./app.ts";

let ready: Promise<void> | null = null;
const core = () => (ready ??= initCore(wasmModule as unknown as BufferSource));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    await core();
    return handle(request, env);
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await core();
    await scheduled(env);
  },
};
