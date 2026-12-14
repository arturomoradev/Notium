// MCP server (server/notium-mcp) end to end: MCP requests over HTTP, the real
// sync Worker (server/cloudflare-sync) behind the service binding, and both
// D1 databases as in-memory node:sqlite stand-ins (FTS5 included).
// Needs `npm run build:wasm` and `npm --prefix server/notium-mcp install`.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import syncWorker from "../server/cloudflare-sync/src/index.ts";
import { handle } from "../server/notium-mcp/src/app.ts";
import { resetSchemaFlag } from "../server/notium-mcp/src/view.ts";
import { initCore, contentHash } from "../src/web/core.ts";
import { newDoc } from "../src/web/backend/state.ts";

// Workers-only API the sync Worker uses for its token check.
crypto.subtle.timingSafeEqual ??= (a, b) => {
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

await initCore(readFileSync(new URL("../src/web/wasm/pkg/notium_wasm_bg.wasm", import.meta.url)));

/** The subset of the D1 API both Workers use. */
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, params = []) => ({
    sql,
    params,
    bind: (...p) => stmt(sql, p),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...params) }),
    first: async () => db.prepare(sql).get(...params) ?? null,
  });
  return {
    db,
    prepare: (sql) => stmt(sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => {
          const p = db.prepare(s.sql);
          return p.reader
            ? { results: p.all(...s.params) }
            : { results: [], meta: { changes: Number(p.run(...s.params).changes) } };
        });
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

function fakeR2() {
  const objects = new Map();
  const obj = (key) => {
    const data = objects.get(key);
    return (
      data && {
        key,
        size: data.byteLength,
        body: data.slice(),
        arrayBuffer: async () =>
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        text: async () => new TextDecoder().decode(data),
      }
    );
  };
  return {
    async put(key, value) {
      objects.set(
        key,
        new Uint8Array(
          value instanceof ArrayBuffer ? value : await new Response(value).arrayBuffer(),
        ),
      );
    },
    get: async (key) => obj(key) ?? null,
    head: async (key) => obj(key) ?? null,
    async delete(keys) {
      for (const k of [keys].flat()) objects.delete(k);
    },
    async list({ prefix }) {
      return {
        objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
        truncated: false,
      };
    },
  };
}

const SYNC_TOKEN = "sync-test-token";
const MCP_TOKEN = "mcp-test-token";
let journal, syncEnv, env;

beforeEach(() => {
  journal = fakeD1();
  // The sync Worker creates its tables once per isolate; each test gets a fresh database.
  journal.db.exec(
    readFileSync(new URL("../server/cloudflare-sync/schema.sql", import.meta.url), "utf8"),
  );
  const bucket = fakeR2();
  syncEnv = { DB: journal, BUCKET: bucket, AUTH_TOKEN: SYNC_TOKEN };
  resetSchemaFlag();
  env = {
    DB: journal,
    MCP_DB: fakeD1(),
    BUCKET: bucket,
    SYNC: { fetch: (url, init) => syncWorker.fetch(new Request(url, init), syncEnv) },
    MCP_TOKEN,
    MCP_TOKEN_READONLY: "mcp-readonly-token",
    SYNC_TOKEN,
    MCP_DENY_TAGS: "noia",
    MCP_DEFAULT_FOLDER: "Claude",
  };
});

const bytes = (s) => Array.from(new TextEncoder().encode(s));
let hlc = 1_700_000_000;

/** A device pushes ops, like the PC or the phone. */
async function devicePush(ops, device = "dev_pc") {
  const res = await syncWorker.fetch(
    new Request("https://sync/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${SYNC_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ vault_id: "default", device_id: device, ops }),
    }),
    syncEnv,
  );
  const out = await res.json();
  assert.equal(out.rejected_op_ids.length, 0, JSON.stringify(out));
}

/** A note as a device creates it. */
async function deviceNote(id, path, body, extra = {}) {
  const doc = newDoc(id, 100) + body;
  await devicePush([
    {
      op_id: `op_${id}_${hlc}`,
      device_id: "dev_pc",
      note_id: id,
      kind: "create",
      base_rev: 0,
      new_rev: 0,
      content: bytes(doc),
      hlc: { ts: ++hlc, cnt: 0 },
      ts: hlc,
      path: `notes/markdown/${path}`,
      ...extra,
    },
  ]);
  return doc;
}

async function pullAll() {
  const res = await syncWorker.fetch(
    new Request("https://sync/sync/pull?since=0&vault_id=default", {
      headers: { Authorization: `Bearer ${SYNC_TOKEN}` },
    }),
    syncEnv,
  );
  return (await res.json()).ops;
}

let rpcId = 0;
async function rpc(method, params = {}, token = MCP_TOKEN) {
  const res = await handle(
    new Request("https://notium-mcp.example.workers.dev/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    }),
    env,
  );
  const ct = res.headers.get("Content-Type") ?? "";
  const raw = await res.text();
  assert.equal(res.status, 200, raw);
  const body = ct.includes("event-stream")
    ? JSON.parse(
        raw
          .split("\n")
          .find((l) => l.startsWith("data:"))
          .slice(5),
      )
    : JSON.parse(raw);
  assert.equal(body.error, undefined, JSON.stringify(body.error));
  return body.result;
}

async function call(name, args = {}, token) {
  const r = await rpc("tools/call", { name, arguments: args }, token);
  const text = r.content[0].text;
  if (r.isError) return { error: text };
  return JSON.parse(text);
}

test("without a valid token nothing is served", async () => {
  const req = (h) => new Request("https://x/mcp", { method: "POST", headers: h, body: "{}" });
  assert.equal((await handle(req({}), env)).status, 401);
  assert.equal((await handle(req({ Authorization: "Bearer nope" }), env)).status, 401);
  assert.equal(
    (await handle(req({ Authorization: "Bearer x" }), { ...env, MCP_TOKEN: undefined })).status,
    503,
  );
});

test("tools/list: the read-only token gets no write tools", async () => {
  const full = (await rpc("tools/list")).tools.map((t) => t.name);
  assert.ok(full.includes("create_note") && full.includes("search_notes"));
  const ro = (await rpc("tools/list", {}, "mcp-readonly-token")).tools.map((t) => t.name);
  assert.ok(ro.includes("search_notes"));
  assert.ok(!ro.some((n) => ["create_note", "edit_note", "delete_note"].includes(n)));
  const off = { ...env, MCP_WRITE: "false" };
  const saved = env;
  env = off;
  assert.ok(!(await rpc("tools/list")).tools.some((t) => t.name === "create_note"));
  env = saved;
  const edit = full.length && (await rpc("tools/list")).tools.find((t) => t.name === "edit_note");
  assert.equal(edit.annotations.readOnlyHint, false);
});

test("search, list and read see device notes; accents and case do not matter", async () => {
  await deviceNote("note_a", "Recetas/Paella.md", "# Paella\nArroz con azafrán y #cocina\n");
  await deviceNote("note_b", "Trabajo/Reunión.md", "Hablar del presupuesto de la canción.\n");
  const hits = await call("search_notes", { query: "cancion" });
  assert.deepEqual(
    hits.map((h) => h.path),
    ["Trabajo/Reunión.md"],
  );
  assert.match(hits[0].snippet, /«canción»/);
  assert.deepEqual(
    (await call("search_notes", { query: "AZAFRAN" })).map((h) => h.id),
    ["note_a"],
  );
  const listed = await call("list_notes", { folder: "Recetas" });
  assert.deepEqual(
    listed.map((n) => n.title),
    ["Paella"],
  );
  assert.deepEqual(listed[0].tags, ["cocina"]);
  const read = await call("read_note", { note: "Recetas/Paella" });
  assert.equal(read.content, "# Paella\nArroz con azafrán y #cocina\n");
  assert.equal(
    read.hash,
    contentHash(new TextEncoder().encode(newDoc("note_a", 100) + read.content)),
  );
  assert.equal((await call("read_note", { note: "Paella" })).id, "note_a");
});

test("#noia notes are invisible everywhere and cannot be written", async () => {
  await deviceNote("note_p", "Diario/Privado.md", "Secreto sobre el presupuesto #noia\n");
  await deviceNote("note_q", "Diario/Fm.md", "Otro presupuesto\n");
  // A frontmatter tag hides it too.
  await devicePush([
    {
      op_id: "op_fm",
      device_id: "dev_pc",
      note_id: "note_q",
      kind: "update",
      base_rev: 0,
      new_rev: 1,
      content: bytes("---\nnotium_id: note_q\ntags: [NoIA]\n---\nOtro presupuesto\n"),
      hlc: { ts: ++hlc, cnt: 0 },
      ts: hlc,
    },
  ]);
  await deviceNote("note_l", "Enlaces.md", "Ver [[Privado]] y [[Fm]]\n");
  assert.deepEqual(await call("search_notes", { query: "presupuesto" }), []);
  assert.deepEqual(
    (await call("list_notes", {})).map((n) => n.id),
    ["note_l"],
  );
  assert.match((await call("read_note", { note: "note_p" })).error, /No encuentro/);
  assert.match((await call("read_note", { note: "Diario/Privado.md" })).error, /No encuentro/);
  assert.ok(!(await call("list_tags")).some((t) => /noia/i.test(t.tag)));
  assert.ok(!(await call("list_folders")).some((f) => f.path === "Diario"));
  assert.match((await call("append_to_note", { note: "note_p", text: "x" })).error, /No encuentro/);
  assert.match((await call("delete_note", { note: "Diario/Fm.md" })).error, /No encuentro/);
  assert.equal((await pullAll()).filter((o) => o.device_id === "dev_claude").length, 0);
});

test("create_note goes to Claude/ as an ordinary create op, with a folder op", async () => {
  const made = await call("create_note", { title: "Ideas: viaje", content: "- Japón\n" });
  assert.equal(made.path, `Claude/${made.title}.md`);
  assert.ok(!made.title.includes(":"), "title sanitized like the apps do");
  const ops = await pullAll();
  const folder = ops.find((o) => o.note_id === "folder:Claude");
  assert.ok(folder, "folder op announced");
  const create = ops.find((o) => o.note_id === made.id);
  assert.equal(create.kind, "create");
  assert.equal(create.device_id, "dev_claude");
  assert.equal(create.path, `notes/markdown/${made.path}`);
  const doc = new TextDecoder().decode(new Uint8Array(create.content));
  assert.match(
    doc,
    new RegExp(`^---\\nnotium_id: ${made.id}\\ncreated: \\d+\\nupdated: \\d+\\n---\\n- Japón\\n$`),
  );
  // A second one with the same title is deduplicated, and the folder is not announced again.
  const again = await call("create_note", { title: made.title });
  assert.equal(again.path, `Claude/${made.title} 2.md`);
  assert.equal((await pullAll()).filter((o) => o.note_id === "folder:Claude").length, 1);
  // Explicit folder and root.
  assert.equal((await call("create_note", { title: "Raíz", folder: "" })).path, "Raíz.md");
});

test("edits are update ops on the version Claude read (base_hash), and stale hashes are refused", async () => {
  const doc = await deviceNote("note_e", "Lista.md", "# Compra\n- pan\n\n# Otros\n- nada\n");
  const read = await call("read_note", { note: "Lista" });
  const edited = await call("edit_note", {
    note: "Lista",
    old_text: "- pan",
    new_text: "- pan\n- leche",
    hash: read.hash,
  });
  assert.notEqual(edited.hash, read.hash);
  let ops = (await pullAll()).filter((o) => o.device_id === "dev_claude");
  assert.equal(ops.length, 1);
  assert.equal(ops[0].kind, "update");
  assert.equal(ops[0].base_rev, 0);
  assert.equal(ops[0].new_rev, 1);
  assert.equal(ops[0].base_hash, contentHash(new TextEncoder().encode(doc)));
  const after = new TextDecoder().decode(new Uint8Array(ops[0].content));
  assert.match(after, /notium_id: note_e/);
  assert.match(after, /# Compra\n- pan\n- leche\n\n# Otros/);

  // The PC edits meanwhile: Claude's old hash is refused.
  await devicePush([
    {
      op_id: "op_pc2",
      device_id: "dev_pc",
      note_id: "note_e",
      kind: "update",
      base_rev: 1,
      new_rev: 2,
      content: bytes(after + "- PC\n"),
      hlc: { ts: hlc + 1000, cnt: 0 },
      ts: hlc + 1000,
      base_hash: contentHash(new TextEncoder().encode(after)),
    },
  ]);
  const stale = await call("replace_note", {
    note: "Lista",
    content: "todo nuevo\n",
    hash: edited.hash,
  });
  assert.match(stale.error, /ha cambiado/);
  const fresh = await call("read_note", { note: "Lista" });
  assert.match(fresh.content, /- PC\n$/);

  // Append under a heading, ambiguous and missing fragments.
  await call("append_to_note", { note: "Lista", text: "- huevos", under_heading: "Compra" });
  assert.match(
    (await call("read_note", { note: "Lista" })).content,
    /- leche\n- huevos\n\n# Otros/,
  );
  await call("append_to_note", { note: "Lista", text: "- pan" });
  assert.match(
    (await call("edit_note", { note: "Lista", old_text: "- pan", new_text: "x" })).error,
    /varias veces/,
  );
  assert.match(
    (await call("edit_note", { note: "Lista", old_text: "zzz", new_text: "x" })).error,
    /No encuentro/,
  );
  ops = (await pullAll()).filter((o) => o.device_id === "dev_claude");
  assert.deepEqual(
    ops.map((o) => o.new_rev),
    [1, 3, 4],
  );
});

test("tasks: list across the vault, add with dates, complete by text", async () => {
  await deviceNote(
    "note_t",
    "Tareas.md",
    "- [ ] Pagar alquiler 📅 2026-12-20\n- [x] Hecha\n- [ ] Sin fecha\n",
  );
  const open = await call("list_tasks", {});
  assert.deepEqual(
    open.map((t) => t.text),
    ["Pagar alquiler", "Sin fecha"],
  );
  assert.equal(open[0].due, "2026-12-20");
  assert.deepEqual(
    (await call("list_tasks", { due_before: "2026-12-31" })).map((t) => t.text),
    ["Pagar alquiler"],
  );
  await call("add_task", {
    note: "Tareas",
    text: "Llamar al banco",
    due: "2026-12-15",
    due_time: "10:00",
    remind: "2026-12-15 09:00",
  });
  assert.match(
    (await call("read_note", { note: "Tareas" })).content,
    /- \[ \] Llamar al banco 📅 2026-12-15 10:00 ⏰ 2026-12-15 09:00\n$/,
  );
  await call("complete_task", { note: "Tareas", task: "pagar alquiler" });
  assert.match(
    (await call("read_note", { note: "Tareas" })).content,
    /^- \[x\] Pagar alquiler 📅 2026-12-20$/m,
  );
  assert.match(
    (await call("add_task", { note: "Tareas", text: "x", due: "15/12" })).error,
    /AAAA-MM-DD/,
  );
});

test("move, backlinks and delete to the trash", async () => {
  await deviceNote("note_m", "Proyecto.md", "Plan\n");
  await deviceNote("note_n", "Índice.md", "Ver [[Proyecto]] y [otro](Proyecto.md)\n");
  assert.deepEqual(
    (await call("get_backlinks", { note: "Proyecto" })).map((n) => n.id),
    ["note_n"],
  );
  const moved = await call("move_note", {
    note: "Proyecto",
    folder: "Archivo",
    new_title: "Proyecto 2025",
  });
  assert.equal(moved.path, "Archivo/Proyecto 2025.md");
  const ops = (await pullAll()).filter((o) => o.device_id === "dev_claude");
  assert.equal(ops.at(-1).path, "notes/markdown/Archivo/Proyecto 2025.md");
  assert.ok(ops.some((o) => o.note_id === "folder:Archivo"));
  const del = await call("delete_note", { note: "Archivo/Proyecto 2025.md" });
  assert.equal(del.trashed, true);
  const last = (await pullAll()).at(-1);
  assert.equal(last.kind, "delete");
  assert.equal(last.purge, undefined);
  assert.ok(last.base_hash);
  assert.deepEqual(await call("search_notes", { query: "plan" }), []);
});

test("Claude's own ops coming back from the journal do not change the view", async () => {
  const made = await call("create_note", { title: "Eco", content: "uno\n" });
  await call("append_to_note", { note: made.id, text: "dos" });
  const before = await call("read_note", { note: made.id });
  // Next call folds the journal, which now holds Claude's two ops.
  const again = await call("read_note", { note: made.id });
  assert.equal(again.hash, before.hash);
  assert.equal(again.content, "uno\ndos\n");
});

test("the official MCP client connects, lists and calls tools (2026 and 2025 protocols)", async () => {
  const { Client, StreamableHTTPClientTransport } =
    await import("../server/notium-mcp/node_modules/@modelcontextprotocol/client/dist/index.mjs");
  await deviceNote("note_c", "Cliente.md", "Probando el cliente oficial\n");
  const seen = new Set();
  for (const options of [
    {},
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    { versionNegotiation: { mode: "legacy" } },
  ]) {
    const client = new Client({ name: "test", version: "1.0.0" }, options);
    const transport = new StreamableHTTPClientTransport(
      new URL("https://notium-mcp.example.workers.dev/mcp"),
      {
        fetch: (url, init) => (
          seen.add(new Headers(init?.headers).get("mcp-protocol-version")),
          handle(
            new Request(url, {
              ...init,
              headers: {
                ...Object.fromEntries(new Headers(init?.headers)),
                Authorization: `Bearer ${MCP_TOKEN}`,
              },
            }),
            env,
          )
        ),
      },
    );
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some((t) => t.name === "read_note"));
    const r = await client.callTool({ name: "search_notes", arguments: { query: "oficial" } });
    assert.equal(JSON.parse(r.content[0].text)[0].id, "note_c");
    await client.close();
  }
  assert.ok(seen.has("2026-07-28"), [...seen].join());
  assert.ok(
    [...seen].some((v) => v?.startsWith("2025-")),
    [...seen].join(),
  );
});
