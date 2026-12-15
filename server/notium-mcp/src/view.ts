// The vault as Claude sees it: a copy of every note, folded from the sync
// journal (notium-db) with the web client's own rules (src/web/backend/state.ts),
// kept in this Worker's own D1 (notium-mcp-db) with an FTS5 index.
//
// It lives in a separate database on purpose: D1 cannot export a database that
// holds virtual tables (FTS5), and an index that breaks can be dropped and
// rebuilt from the journal without touching the notes.
import * as core from "../../../src/web/core.ts";
import {
  applyRemote,
  FOLDER_OP_PREFIX,
  PROFILE_OP_PREFIX,
  pathStamp,
  titleOf,
  type Hlc,
  type VaultState,
  type WebNote,
  type WireOp,
} from "../../../src/web/backend/state.ts";

export interface Env {
  /** notium-db: read-only use of the sync journal. */
  DB: D1Database;
  /** notium-mcp-db: this Worker's view of the notes and its search index. */
  MCP_DB: D1Database;
  /** notium-attachments: contents of notes too big for a D1 value. */
  BUCKET: R2Bucket;
  /** notium-sync, reached through a service binding to push ops. */
  SYNC: Fetcher;
  /** Token Claude sends (`Authorization: Bearer`), full access. Secret. */
  MCP_TOKEN?: string;
  /** Optional token for a read-only connector. Secret. */
  MCP_TOKEN_READONLY?: string;
  /** The sync server's AUTH_TOKEN, to push ops through the service binding. Secret. */
  SYNC_TOKEN?: string;
  /** "false" turns every write tool off. */
  MCP_WRITE?: string;
  /** Comma-separated tags whose notes Claude never sees (default "noia"). */
  MCP_DENY_TAGS?: string;
  /** Comma-separated folders (relative to the vault) Claude never sees. */
  MCP_DENY_FOLDERS?: string;
  /** Folder for new notes when Claude names none (default "Claude"). */
  MCP_DEFAULT_FOLDER?: string;
  /** Sync partition (default "default"). */
  MCP_VAULT_ID?: string;
  /** Device id of Claude's ops (default "dev_claude"). */
  MCP_DEVICE_ID?: string;
}

export const NOTES_DIR = "notes/markdown";
/** Journal rows folded per round (one request or cron run may do several). */
export const FOLD_BATCH = 200;
/** D1 refuses values over 2 MB: bigger notes stay in R2 and are read from there. */
const MAX_VIEW_DOC_BYTES = 1_800_000;
/** Text indexed per note. */
const MAX_FTS_CHARS = 200_000;

export const vaultIdOf = (env: Env) => (env.MCP_VAULT_ID || "default").trim().toLowerCase();
export const deviceIdOf = (env: Env) => env.MCP_DEVICE_ID || "dev_claude";
export const defaultFolderOf = (env: Env) => env.MCP_DEFAULT_FOLDER ?? "Claude";

const list = (s: string | undefined, fallback: string): string[] =>
  (s ?? fallback)
    .split(",")
    .map((x) => x.trim().replace(/^#/, "").toLowerCase())
    .filter(Boolean);

export const denyTagsOf = (env: Env) => list(env.MCP_DENY_TAGS, "noia");
export const denyFoldersOf = (env: Env) =>
  list(env.MCP_DENY_FOLDERS, "").map((f) => f.replace(/^\/+|\/+$/g, ""));

/** A tag hides a note when it is a denied tag or nested under one (`noia/x`). */
export function hasDeniedTag(tags: string[], deny: string[]): boolean {
  return tags.some((t) => {
    const tag = t.replace(/^#/, "").toLowerCase();
    return deny.some((d) => tag === d || tag.startsWith(`${d}/`));
  });
}

export function inDeniedFolder(folder: string, deny: string[]): boolean {
  const f = folder.toLowerCase();
  return deny.some((d) => f === d || f.startsWith(`${d}/`));
}

/** A note row as stored in notium-mcp-db. */
export interface NoteRow {
  id: string;
  doc: string;
  /** R2 key when the content is too big for D1 (`doc` is then empty). */
  doc_ref: string | null;
  rev: number;
  updated: number;
  deleted: number;
  deleted_at: number | null;
  path: string | null;
  path_stamp: string | null;
  hash: string;
  title: string;
  /** Path relative to notes/markdown, e.g. `Trabajo/Ideas.md`. */
  rel: string;
  /** Folder of `rel` ("" at the root). */
  folder: string;
  /** JSON array of tags. */
  tags: string;
  /** JSON array of `{kind, target}` out-links. */
  links: string;
  /** Has a denied tag (default `#noia`): never shown to Claude. */
  hidden: number;
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    doc TEXT NOT NULL,
    doc_ref TEXT,
    rev INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    deleted INTEGER NOT NULL,
    deleted_at INTEGER,
    path TEXT,
    path_stamp TEXT,
    hash TEXT NOT NULL,
    title TEXT NOT NULL,
    rel TEXT NOT NULL,
    folder TEXT NOT NULL,
    tags TEXT NOT NULL,
    links TEXT NOT NULL,
    hidden INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notes_live ON notes(deleted, hidden, updated)`,
  `CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    id UNINDEXED, title, rel, tags, body,
    tokenize = 'unicode61 remove_diacritics 2'
  )`,
];

let schemaReady = false;

export async function ensureSchema(env: Env): Promise<void> {
  if (schemaReady) return;
  await env.MCP_DB.batch(SCHEMA.map((s) => env.MCP_DB.prepare(s)));
  schemaReady = true;
}

/** Test hook: a fresh in-memory database needs its tables again. */
export function resetSchemaFlag(): void {
  schemaReady = false;
}

export async function getMeta(env: Env, key: string): Promise<string | null> {
  const row = await env.MCP_DB.prepare(`SELECT value FROM meta WHERE key = ?`)
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

const setMeta = (env: Env, key: string, value: string) =>
  env.MCP_DB.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).bind(key, value);

export async function getClock(env: Env): Promise<Hlc> {
  const raw = await getMeta(env, "clock");
  return raw ? (JSON.parse(raw) as Hlc) : { ts: 0, cnt: 0 };
}

export const saveClock = (env: Env, clock: Hlc) => setMeta(env, "clock", JSON.stringify(clock));

const utf8 = new TextEncoder();
const byteLen = (s: string) => utf8.encode(s).byteLength;

/** Rel path (under notes/markdown) of a note, like the web's `pathOf`. */
export function relOf(note: WebNote): string {
  const full = note.path ?? `${NOTES_DIR}/${titleOf(note)}.md`;
  return full.startsWith(`${NOTES_DIR}/`) ? full.slice(NOTES_DIR.length + 1) : full;
}

export const folderOfRel = (rel: string) =>
  rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";

export function toWebNote(row: NoteRow, doc = row.doc): WebNote {
  return {
    id: row.id,
    doc,
    rev: row.rev,
    updated: row.updated,
    deleted: !!row.deleted,
    ...(row.path ? { path: row.path } : {}),
    ...(row.deleted_at != null ? { deletedAt: row.deleted_at } : {}),
  };
}

/** The note's full text (frontmatter included), from D1 or, for big notes, R2. */
export async function docOf(env: Env, row: NoteRow): Promise<string> {
  if (!row.doc_ref) return row.doc;
  const obj = await env.BUCKET.get(row.doc_ref);
  return obj ? await obj.text() : "";
}

/** Statements that store `note` (and its search entry) in the view. */
export function upsertStatements(
  env: Env,
  note: WebNote,
  stamp: string | null,
  docRef: string | null,
): D1PreparedStatement[] {
  const db = env.MCP_DB;
  const info = core.extractMarkdown(note.id, note.doc);
  const title = titleOf(note);
  const rel = relOf(note);
  const tags = info.tags;
  const hidden = hasDeniedTag(tags, denyTagsOf(env)) ? 1 : 0;
  const big = byteLen(note.doc) > MAX_VIEW_DOC_BYTES;
  const links = info.out_links.map((l) => ({ kind: l.kind, target: l.target }));
  const stmts = [
    db
      .prepare(
        `INSERT INTO notes (id, doc, doc_ref, rev, updated, deleted, deleted_at, path, path_stamp, hash, title, rel, folder, tags, links, hidden)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           doc = excluded.doc, doc_ref = excluded.doc_ref, rev = excluded.rev,
           updated = excluded.updated, deleted = excluded.deleted, deleted_at = excluded.deleted_at,
           path = excluded.path, path_stamp = COALESCE(excluded.path_stamp, notes.path_stamp),
           hash = excluded.hash, title = excluded.title, rel = excluded.rel, folder = excluded.folder,
           tags = excluded.tags, links = excluded.links, hidden = excluded.hidden`,
      )
      .bind(
        note.id,
        big ? "" : note.doc,
        big ? docRef : null,
        note.rev,
        note.updated,
        note.deleted ? 1 : 0,
        note.deletedAt ?? null,
        note.path ?? null,
        stamp,
        core.contentHash(utf8.encode(note.doc)),
        title,
        rel,
        folderOfRel(rel),
        JSON.stringify(tags),
        JSON.stringify(links),
        hidden,
      ),
    db.prepare(`DELETE FROM notes_fts WHERE id = ?`).bind(note.id),
  ];
  // Hidden and deleted notes are never searchable.
  if (!note.deleted && !hidden) {
    stmts.push(
      db
        .prepare(`INSERT INTO notes_fts (id, title, rel, tags, body) VALUES (?, ?, ?, ?, ?)`)
        .bind(
          note.id,
          title,
          rel.replace(/\.md$/i, ""),
          tags.join(" "),
          info.plain_text.slice(0, MAX_FTS_CHARS),
        ),
    );
  }
  return stmts;
}

interface JournalRow {
  op_id: string;
  device_id: string;
  note_id: string;
  kind: string;
  base_rev: number;
  new_rev: number;
  content: ArrayBuffer | number[] | null;
  hlc_ts: number;
  hlc_cnt: number;
  ts: number;
  path: string | null;
  purge: number;
  base_hash: string | null;
  content_ref: string | null;
  seq: number;
}

const bytesOf = (c: ArrayBuffer | number[] | Uint8Array): number[] =>
  Array.from(c instanceof Uint8Array ? c : new Uint8Array(c as ArrayBuffer));

/**
 * Fold up to `maxOps` new journal rows into the view. Returns how many were
 * read; fewer than the batch means the view is up to date.
 */
export async function foldOnce(env: Env, maxOps = FOLD_BATCH): Promise<number> {
  await ensureSchema(env);
  const vaultId = vaultIdOf(env);
  const cursor = Number((await getMeta(env, "seq")) ?? 0);
  let results: JournalRow[];
  try {
    ({ results } = await env.DB.prepare(
      `SELECT op_id, device_id, note_id, kind, base_rev, new_rev, content, hlc_ts, hlc_cnt, ts, path, purge, base_hash, content_ref, seq
       FROM journal WHERE vault_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
    )
      .bind(vaultId, cursor, maxOps)
      .all<JournalRow>());
  } catch (e) {
    // A sync server that never received an op has no journal yet.
    if (String(e).includes("no such table")) return 0;
    throw e;
  }
  if (!results.length) return 0;

  const ops: WireOp[] = [];
  const refs = new Map<string, string>();
  for (const r of results) {
    let content = r.content ? bytesOf(r.content) : null;
    if (!content && r.content_ref) {
      const key = `note/${vaultId}/${r.note_id}/${r.content_ref}`;
      const obj = await env.BUCKET.get(key);
      if (!obj) continue; // Purged: nothing to show.
      content = bytesOf(new Uint8Array(await obj.arrayBuffer()));
      refs.set(r.note_id, key);
    }
    ops.push({
      op_id: r.op_id,
      device_id: r.device_id,
      note_id: r.note_id,
      kind: r.kind as WireOp["kind"],
      base_rev: r.base_rev,
      new_rev: r.new_rev,
      content,
      hlc: { ts: r.hlc_ts, cnt: r.hlc_cnt },
      ts: r.ts,
      ...(r.path ? { path: r.path } : {}),
      ...(r.purge ? { purge: true } : {}),
      ...(r.base_hash ? { base_hash: r.base_hash } : {}),
    });
  }

  // Load the notes these ops touch, so the web's rules see their current state.
  const ids = [
    ...new Set(
      ops
        .filter(
          (o) =>
            !o.note_id.startsWith(FOLDER_OP_PREFIX) && !o.note_id.startsWith(PROFILE_OP_PREFIX),
        )
        .map((o) => o.note_id),
    ),
  ];
  const state: VaultState = {
    cursor: "0",
    notes: {},
    blobs: {},
    pending: [],
    clock: await getClock(env),
    pathStamps: {},
    folders: {},
  };
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const { results: rows } = await env.MCP_DB.prepare(
      `SELECT * FROM notes WHERE id IN (${chunk.map(() => "?").join(",")})`,
    )
      .bind(...chunk)
      .all<NoteRow>();
    for (const row of rows) {
      state.notes[row.id] = toWebNote(row, await docOf(env, row));
      if (row.path_stamp) state.pathStamps[row.id] = row.path_stamp;
    }
  }

  const stmts: D1PreparedStatement[] = [];
  // Folder ops are applied here in order (the state only holds this batch's folders).
  for (const op of ops) {
    if (!op.note_id.startsWith(FOLDER_OP_PREFIX)) continue;
    const folder = op.note_id.slice(FOLDER_OP_PREFIX.length).normalize("NFC");
    stmts.push(
      op.kind.toLowerCase() === "delete"
        ? env.MCP_DB.prepare(`DELETE FROM folders WHERE path = ?`).bind(folder)
        : env.MCP_DB.prepare(`INSERT OR IGNORE INTO folders (path) VALUES (?)`).bind(folder),
    );
  }
  const changed = new Set(applyRemote(state, ops, deviceIdOf(env)));
  for (const id of changed) {
    const note = state.notes[id];
    if (!note || id.startsWith(FOLDER_OP_PREFIX) || id.startsWith(PROFILE_OP_PREFIX)) continue;
    stmts.push(...upsertStatements(env, note, state.pathStamps[id] ?? null, refs.get(id) ?? null));
  }
  stmts.push(setMeta(env, "seq", String(results[results.length - 1].seq)));
  stmts.push(saveClock(env, state.clock));
  // The cursor goes in the last batch, so it only moves once the notes it
  // covers are stored. A failure halfway re-folds the same ops next time,
  // which is harmless: `applyRemote` skips what the view already has.
  for (let i = 0; i < stmts.length; i += 90) await env.MCP_DB.batch(stmts.slice(i, i + 90));
  return results.length;
}

/**
 * Bring the view up to date, folding at most `rounds` batches (a first build of
 * a big vault finishes over several requests or cron runs). True when current.
 */
export async function catchUp(env: Env, rounds = 3): Promise<boolean> {
  for (let i = 0; i < rounds; i++) {
    if ((await foldOnce(env)) < FOLD_BATCH) return true;
  }
  return false;
}

export { pathStamp };
