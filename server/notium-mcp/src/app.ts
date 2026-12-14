// HTTP entry of the notium-mcp Worker (without the WASM import, so tests can
// load it in Node): token check, then the MCP endpoint at /mcp.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { buildServer } from "./tools.ts";
import { catchUp, type Env } from "./view.ts";

export type { Env };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Compare secrets in constant time (hashing first equalizes their lengths). */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/**
 * Which access the request's Bearer token grants: full, read-only or none.
 * Fails closed: without MCP_TOKEN the server answers nothing.
 */
async function accessOf(request: Request, env: Env): Promise<"full" | "read" | null> {
  const token =
    request.headers
      .get("Authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim() ?? "";
  if (!token) return null;
  if (env.MCP_TOKEN && (await sameSecret(token, env.MCP_TOKEN))) return "full";
  if (env.MCP_TOKEN_READONLY && (await sameSecret(token, env.MCP_TOKEN_READONLY))) return "read";
  return null;
}

export async function handle(request: Request, env: Env): Promise<Response> {
  if (!env.MCP_TOKEN) {
    return json(503, { error: "Server not configured: set the MCP_TOKEN secret" });
  }
  const access = await accessOf(request, env);
  if (!access) return json(401, { error: "Unauthorized" });

  const url = new URL(request.url);
  if (url.pathname !== "/mcp") return json(404, { error: "Not found" });
  const write = access === "full" && env.MCP_WRITE !== "false";
  const handler = createMcpHandler(() => buildServer(env, { write }), {
    onerror: (e) => console.log(`mcp: ${e.message}`),
  });
  return handler.fetch(request);
}

/** Cron: keep the view current between conversations (a first build takes several runs). */
export async function scheduled(env: Env): Promise<void> {
  const done = await catchUp(env, 5);
  if (!done) console.log("mcp: índice aún poniéndose al día");
}
