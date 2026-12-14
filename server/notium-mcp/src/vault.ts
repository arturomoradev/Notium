// What the MCP tools do with the vault: queries over the view and writes as
// ordinary sync ops (the same ones the web app makes), pushed to notium-sync.
import * as core from "../../../src/web/core.ts";
import {
  folderOp,
  localOp,
  newDoc,
  stitchDoc,
  type OpKind,
  type VaultState,
  type WebNote,
} from "../../../src/web/backend/state.ts";
import {
  extractTasks,
  formatMeta,
  setTaskChecked,
  type TaskMeta,
} from "../../../src/lib/tasks/taskMeta.ts";
import {
  catchUp,
  defaultFolderOf,
  denyFoldersOf,
  deviceIdOf,
  docOf,
  folderOfRel,
  getClock,
  inDeniedFolder,
  NOTES_DIR,
  saveClock,
  toWebNote,
  upsertStatements,
  vaultIdOf,
  type Env,
  type NoteRow,
} from "./view.ts";

/** A refusal Claude should read and act on (re-read, pick another note…). */
export class ToolError extends Error {}

/** Largest content one op may carry inline (notium-sync `MAX_OP_CONTENT_BYTES`). */
const MAX_OP_BYTES = 1_900_000;

const enc = new TextEncoder();
const nowSecs = () => Math.floor(Date.now() / 1000);
const iso = (secs: number) => new Date(secs * 1000).toISOString();
const tagsOfRow = (row: Pick<NoteRow, "tags">): string[] => JSON.parse(row.tags) as string[];

/** Visible to Claude: live, without a denied tag (SQL) and outside denied folders (here). */
const LIVE = `deleted = 0 AND hidden = 0`;
const visible = (env: Env, row: Pick<NoteRow, "folder">) =>
  !inDeniedFolder(row.folder, denyFoldersOf(env));

const inFolder = (rowFolder: string, folder: string) => {
  const f = folder.replace(/^\/+|\/+$/g, "").toLowerCase();
  const r = rowFolder.toLowerCase();
  return !f || r === f || r.startsWith(`${f}/`);
};

const hasTag = (row: Pick<NoteRow, "tags">, tag: string) => {
  const t = tag.replace(/^#/, "").toLowerCase();
  return tagsOfRow(row).some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(`${t}/`));
};

export interface NoteSummary {
  id: string;
  title: string;
  path: string;
  tags: string[];
  updated: string;
}

const summary = (r: NoteRow): NoteSummary => ({
  id: r.id,
  title: r.title,
  path: r.rel,
  tags: tagsOfRow(r),
  updated: iso(r.updated),
});

/** Find a visible note by id, path (with or without `.md`) or title. */
export async function resolve(env: Env, ref: string): Promise<NoteRow> {
  const raw = ref.trim();
  if (!raw) throw new ToolError("Indica la nota (id, ruta o título).");
  const byId = await env.MCP_DB.prepare(`SELECT * FROM notes WHERE id = ? AND ${LIVE}`)
    .bind(raw)
    .first<NoteRow>();
  if (byId && visible(env, byId)) return byId;
  let rel = raw.replace(/\\/g, "/").replace(/^\/+/, "").normalize("NFC");
  if (rel.startsWith(`${NOTES_DIR}/`)) rel = rel.slice(NOTES_DIR.length + 1);
  if (!/\.md$/i.test(rel)) rel += ".md";
  const { results: byPath } = await env.MCP_DB.prepare(
    `SELECT * FROM notes WHERE lower(rel) = lower(?) AND ${LIVE}`,
  )
    .bind(rel)
    .all<NoteRow>();
  const paths = byPath.filter((r) => visible(env, r));
  if (paths.length === 1) return paths[0];
  const { results: byTitle } = await env.MCP_DB.prepare(
    `SELECT * FROM notes WHERE lower(title) = lower(?) AND ${LIVE}`,
  )
    .bind(raw.replace(/\.md$/i, "").split("/").pop() ?? raw)
    .all<NoteRow>();
  const titles = byTitle.filter((r) => visible(env, r));
  if (titles.length === 1) return titles[0];
  const many = paths.length > 1 ? paths : titles;
  if (many.length > 1) {
    throw new ToolError(
      `Hay varias notas que encajan con "${raw}": ${many.map((r) => r.rel).join(", ")}. Usa la ruta completa o el id.`,
    );
  }
  throw new ToolError(`No encuentro la nota "${raw}". Búscala con search_notes o list_notes.`);
}

/** FTS5 query from free text: every word as a prefix, all required (or any). */
function ftsQuery(text: string, any = false): string | null {
  const words = text.normalize("NFC").match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (!words.length) return null;
  return words.map((w) => `"${w}"*`).join(any ? " OR " : " ");
}

export interface SearchHit extends NoteSummary {
  snippet: string;
}

export async function searchNotes(
  env: Env,
  q: { query: string; folder?: string; tag?: string; limit?: number },
): Promise<SearchHit[]> {
  const limit = Math.min(Math.max(q.limit ?? 10, 1), 50);
  const run = async (match: string) => {
    const { results } = await env.MCP_DB.prepare(
      `SELECT n.*, snippet(notes_fts, 4, '«', '»', '…', 16) AS snippet
       FROM notes_fts JOIN notes n ON n.id = notes_fts.id
       WHERE notes_fts MATCH ? AND n.deleted = 0 AND n.hidden = 0
       ORDER BY bm25(notes_fts, 0.0, 8.0, 4.0, 4.0, 1.0)
       LIMIT ?`,
    )
      .bind(match, limit * 4)
      .all<NoteRow & { snippet: string }>();
    return results.filter(
      (r) =>
        visible(env, r) &&
        (!q.folder || inFolder(r.folder, q.folder)) &&
        (!q.tag || hasTag(r, q.tag)),
    );
  };
  const all = ftsQuery(q.query);
  if (!all) throw new ToolError("La búsqueda no tiene palabras.");
  let hits = await run(all);
  if (!hits.length) {
    const any = ftsQuery(q.query, true);
    if (any && any !== all) hits = await run(any);
  }
  return hits.slice(0, limit).map((r) => ({ ...summary(r), snippet: r.snippet }));
}

export async function listNotes(
  env: Env,
  q: { folder?: string; tag?: string; modified_since?: string; limit?: number },
): Promise<NoteSummary[]> {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
  const since = q.modified_since ? Math.floor(Date.parse(q.modified_since) / 1000) : 0;
  if (Number.isNaN(since))
    throw new ToolError("modified_since debe ser una fecha ISO (AAAA-MM-DD).");
  const { results } = await env.MCP_DB.prepare(
    `SELECT id, title, rel, folder, tags, updated FROM notes
     WHERE ${LIVE} AND updated >= ? ORDER BY updated DESC`,
  )
    .bind(since)
    .all<NoteRow>();
  return results
    .filter(
      (r) =>
        visible(env, r) &&
        (!q.folder || inFolder(r.folder, q.folder)) &&
        (!q.tag || hasTag(r, q.tag)),
    )
    .slice(0, limit)
    .map(summary);
}

export async function readNote(env: Env, ref: string) {
  const row = await resolve(env, ref);
  const doc = await docOf(env, row);
  const [frontmatter, body] = core.splitDoc(doc);
  return { ...summary(row), hash: row.hash, frontmatter: frontmatter.trim(), content: body };
}

export async function listFolders(env: Env): Promise<{ path: string; notes: number }[]> {
  const deny = denyFoldersOf(env);
  const counts = new Map<string, number>();
  const { results } = await env.MCP_DB.prepare(`SELECT folder FROM notes WHERE ${LIVE}`).all<{
    folder: string;
  }>();
  for (const { folder } of results) {
    if (!folder || inDeniedFolder(folder, deny)) continue;
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const f = parts.slice(0, i).join("/");
      counts.set(f, (counts.get(f) ?? 0) + (i === parts.length ? 1 : 0));
    }
  }
  const { results: empty } = await env.MCP_DB.prepare(`SELECT path FROM folders`).all<{
    path: string;
  }>();
  for (const { path } of empty) {
    if (!inDeniedFolder(path, deny) && !counts.has(path)) counts.set(path, 0);
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, notes]) => ({ path, notes }));
}

export async function listTags(env: Env): Promise<{ tag: string; notes: number }[]> {
  const { results } = await env.MCP_DB.prepare(
    `SELECT folder, tags FROM notes WHERE ${LIVE} AND tags != '[]'`,
  ).all<NoteRow>();
  const counts = new Map<string, number>();
  for (const r of results) {
    if (!visible(env, r)) continue;
    for (const t of tagsOfRow(r)) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([tag, notes]) => ({ tag, notes }));
}

/** Visible notes whose links point at `ref` (`[[Title]]`, embeds or Markdown links). */
export async function getBacklinks(env: Env, ref: string): Promise<NoteSummary[]> {
  const target = await resolve(env, ref);
  const title = core.normalizeTitle(target.title);
  const relNoExt = target.rel.replace(/\.md$/i, "").toLowerCase();
  const { results } = await env.MCP_DB.prepare(
    `SELECT id, title, rel, folder, tags, updated, links FROM notes WHERE ${LIVE} AND links != '[]' AND id != ?`,
  )
    .bind(target.id)
    .all<NoteRow>();
  const points = (t: string) => {
    let s = t.split("#")[0].split("|")[0].trim();
    try {
      s = decodeURIComponent(s);
    } catch {
      // Keep it as written.
    }
    s = s.replace(/\.md$/i, "").replace(/^\.?\//, "");
    const name = s.split("/").pop() ?? s;
    return core.normalizeTitle(name) === title || s.toLowerCase() === relNoExt;
  };
  return results
    .filter((r) => visible(env, r))
    .filter((r) => (JSON.parse(r.links) as { target: string }[]).some((l) => points(l.target)))
    .map(summary);
}

export interface TaskHit {
  note: string;
  path: string;
  line: number;
  done: boolean;
  text: string;
  due: string | null;
  remind: string | null;
}

export async function listTasks(
  env: Env,
  q: { status?: "open" | "done" | "all"; due_before?: string; folder?: string; limit?: number },
): Promise<TaskHit[]> {
  const status = q.status ?? "open";
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
  const { results } = await env.MCP_DB.prepare(
    `SELECT * FROM notes WHERE ${LIVE} AND (doc LIKE '%[ ]%' OR doc LIKE '%[x]%' OR doc LIKE '%[X]%' OR doc_ref IS NOT NULL)
     ORDER BY updated DESC`,
  ).all<NoteRow>();
  const out: TaskHit[] = [];
  for (const r of results) {
    if (!visible(env, r) || (q.folder && !inFolder(r.folder, q.folder))) continue;
    for (const t of extractTasks(await docOf(env, r))) {
      if (status === "open" && t.checked) continue;
      if (status === "done" && !t.checked) continue;
      if (q.due_before && (!t.meta.due || t.meta.due > q.due_before)) continue;
      out.push({
        note: r.title,
        path: r.rel,
        line: t.line + 1,
        done: t.checked,
        text: t.text,
        due: t.meta.due ? `${t.meta.due}${t.meta.dueTime ? ` ${t.meta.dueTime}` : ""}` : null,
        remind: t.meta.remind,
      });
    }
  }
  out.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return out.slice(0, limit);
}

// ---------- Writes ----------

async function pushOps(env: Env, state: VaultState): Promise<void> {
  if (!env.SYNC_TOKEN) {
    throw new ToolError("El servidor no tiene SYNC_TOKEN configurado: no puede guardar cambios.");
  }
  const res = await env.SYNC.fetch("https://notium-sync/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.SYNC_TOKEN}` },
    body: JSON.stringify({
      vault_id: vaultIdOf(env),
      device_id: deviceIdOf(env),
      ops: state.pending,
    }),
  });
  if (!res.ok)
    throw new ToolError(`El servidor de sync respondió ${res.status}; no se guardó nada.`);
  const out = (await res.json()) as { accepted_op_ids?: string[] };
  const accepted = new Set(out.accepted_op_ids ?? []);
  const missing = state.pending.filter((o) => !accepted.has(o.op_id));
  if (missing.length) throw new ToolError("El servidor de sync rechazó el cambio; no se guardó.");
}

/** One write: a note op (plus any folder ops), pushed and then reflected in the view. */
async function commit(
  env: Env,
  row: NoteRow | null,
  write: {
    id: string;
    kind: OpKind;
    doc: string | null;
    path?: string;
    folders?: string[];
  },
): Promise<WebNote> {
  if (write.doc !== null && enc.encode(write.doc).byteLength > MAX_OP_BYTES) {
    throw new ToolError("La nota quedaría demasiado grande (más de 1,9 MB).");
  }
  const deviceId = deviceIdOf(env);
  const state: VaultState = {
    cursor: "0",
    notes: {},
    blobs: {},
    pending: [],
    clock: await getClock(env),
    pathStamps: {},
    folders: {},
  };
  if (row) {
    state.notes[row.id] = toWebNote(row, await docOf(env, row));
    if (row.path_stamp) state.pathStamps[row.id] = row.path_stamp;
  }
  for (const f of write.folders ?? []) folderOp(state, deviceId, f, "create");
  const note = localOp(state, deviceId, write.id, write.kind, write.doc, row?.rev ?? 0, write.path);
  await pushOps(env, state);
  await env.MCP_DB.batch([
    ...upsertStatements(env, note, state.pathStamps[write.id] ?? row?.path_stamp ?? null, null),
    ...(write.folders ?? []).map((f) =>
      env.MCP_DB.prepare(`INSERT OR IGNORE INTO folders (path) VALUES (?)`).bind(f),
    ),
    saveClock(env, state.clock),
  ]);
  console.log(
    `mcp write: ${write.kind} ${write.id} ${write.path ?? row?.rel ?? ""} rev ${note.rev}`,
  );
  return note;
}

/** Refuse a write built on a version Claude has not read. */
function checkHash(row: NoteRow, hash: string | undefined): void {
  if (hash && hash !== row.hash) {
    throw new ToolError(
      "La nota ha cambiado desde que la leíste. Vuelve a leerla con read_note y repite el cambio.",
    );
  }
}

async function writable(env: Env, ref: string, hash?: string): Promise<NoteRow> {
  await catchUp(env);
  const row = await resolve(env, ref);
  checkHash(row, hash);
  return row;
}

const writtenSummary = async (env: Env, id: string) => {
  const row = await env.MCP_DB.prepare(`SELECT * FROM notes WHERE id = ?`)
    .bind(id)
    .first<NoteRow>();
  return row ? { ...summary(row), hash: row.hash } : { id };
};

/** Live paths under `dir`, to deduplicate a new file name (`Title 2.md`…). */
async function dedupPath(env: Env, dir: string, title: string, exceptId?: string): Promise<string> {
  const { results } = await env.MCP_DB.prepare(
    `SELECT id, path, rel FROM notes WHERE deleted = 0`,
  ).all<NoteRow>();
  const taken = new Set(
    results.filter((r) => r.id !== exceptId).map((r) => `${NOTES_DIR}/${r.rel}`.toLowerCase()),
  );
  let path = `${dir}/${title}.md`;
  for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${dir}/${title} ${n}.md`;
  return path;
}

/** Clean folder (relative to notes/markdown) and the ancestors that do not exist yet. */
async function prepareFolder(
  env: Env,
  folder: string,
): Promise<{ dir: string; missing: string[] }> {
  let clean: string;
  try {
    clean = core.sanitizeFolderPath(folder);
  } catch {
    throw new ToolError(`Nombre de carpeta no válido: "${folder}".`);
  }
  if (clean && inDeniedFolder(clean, denyFoldersOf(env))) {
    throw new ToolError("No tengo acceso a esa carpeta.");
  }
  const known = new Set((await listFolders(env)).map((f) => f.path));
  const { results } = await env.MCP_DB.prepare(
    `SELECT DISTINCT folder FROM notes WHERE deleted = 0`,
  ).all<{
    folder: string;
  }>();
  for (const { folder: f } of results) {
    const parts = f.split("/");
    for (let i = 1; i <= parts.length; i++) known.add(parts.slice(0, i).join("/"));
  }
  const missing: string[] = [];
  if (clean) {
    const parts = clean.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const f = parts.slice(0, i).join("/");
      if (!known.has(f)) missing.push(f);
    }
  }
  return { dir: clean ? `${NOTES_DIR}/${clean}` : NOTES_DIR, missing };
}

const withBody = (doc: string, body: string, id: string) => stitchDoc(doc, body, id, nowSecs());

export async function createNote(
  env: Env,
  a: { title: string; content?: string; folder?: string },
) {
  await catchUp(env);
  const name = core.sanitizeTitle(a.title.trim());
  if (!name) throw new ToolError("El título está vacío.");
  const { dir, missing } = await prepareFolder(env, a.folder ?? defaultFolderOf(env));
  const path = await dedupPath(env, dir, name);
  const id = `note_${crypto.randomUUID().replaceAll("-", "")}`;
  const ts = nowSecs();
  const body = a.content ? (a.content.endsWith("\n") ? a.content : `${a.content}\n`) : "";
  await commit(env, null, {
    id,
    kind: "create",
    doc: newDoc(id, ts) + body,
    path,
    folders: missing,
  });
  return writtenSummary(env, id);
}

/** Lines of `body` with `text` added at the end, or at the end of the `heading` section. */
function insertText(body: string, text: string, heading?: string): string {
  const add = text.replace(/\s+$/, "");
  if (!heading) {
    const base = body.replace(/\s+$/, "");
    return base ? `${base}\n${add}\n` : `${add}\n`;
  }
  const lines = body.split("\n");
  const want = heading
    .replace(/^#+\s*/, "")
    .trim()
    .toLowerCase();
  const start = lines.findIndex((l) => {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    return m && m[2].trim().toLowerCase() === want;
  });
  if (start < 0) throw new ToolError(`No hay ningún encabezado "${heading}" en la nota.`);
  const level = /^(#+)/.exec(lines[start])![1].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s/.exec(lines[i]);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === "") at--;
  lines.splice(at, 0, ...add.split("\n"));
  return lines.join("\n");
}

export async function appendToNote(
  env: Env,
  a: { note: string; text: string; under_heading?: string; hash?: string },
) {
  const row = await writable(env, a.note, a.hash);
  const doc = await docOf(env, row);
  const body = insertText(core.splitDoc(doc)[1], a.text, a.under_heading);
  await commit(env, row, { id: row.id, kind: "update", doc: withBody(doc, body, row.id) });
  return writtenSummary(env, row.id);
}

export async function editNote(
  env: Env,
  a: { note: string; old_text: string; new_text: string; hash?: string },
) {
  const row = await writable(env, a.note, a.hash);
  const doc = await docOf(env, row);
  const body = core.splitDoc(doc)[1];
  if (!a.old_text) throw new ToolError("old_text está vacío.");
  const first = body.indexOf(a.old_text);
  if (first < 0) {
    throw new ToolError(
      "No encuentro ese texto exacto en la nota. Léela otra vez y copia el fragmento tal cual.",
    );
  }
  if (body.indexOf(a.old_text, first + 1) >= 0) {
    throw new ToolError("Ese texto aparece varias veces; añade más contexto para que sea único.");
  }
  const next = body.slice(0, first) + a.new_text + body.slice(first + a.old_text.length);
  await commit(env, row, { id: row.id, kind: "update", doc: withBody(doc, next, row.id) });
  return writtenSummary(env, row.id);
}

export async function replaceNote(env: Env, a: { note: string; content: string; hash: string }) {
  const row = await writable(env, a.note, a.hash);
  const doc = await docOf(env, row);
  await commit(env, row, { id: row.id, kind: "update", doc: withBody(doc, a.content, row.id) });
  return writtenSummary(env, row.id);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

export async function addTask(
  env: Env,
  a: {
    note: string;
    text: string;
    due?: string;
    due_time?: string;
    remind?: string;
    under_heading?: string;
  },
) {
  if (a.due && !DATE_RE.test(a.due)) throw new ToolError("due debe ser AAAA-MM-DD.");
  if (a.due_time && (!a.due || !TIME_RE.test(a.due_time))) {
    throw new ToolError("due_time necesita due y el formato HH:mm.");
  }
  if (a.remind && !/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/.test(a.remind)) {
    throw new ToolError("remind debe ser 'AAAA-MM-DD HH:mm'.");
  }
  const meta: TaskMeta = {
    due: a.due ?? null,
    dueTime: a.due_time ?? null,
    remind: a.remind ?? null,
  };
  const tail = formatMeta(meta);
  const text = a.text.replace(/\s+/g, " ").trim();
  if (!text) throw new ToolError("La tarea está vacía.");
  return appendToNote(env, {
    note: a.note,
    text: `- [ ] ${text}${tail ? ` ${tail}` : ""}`,
    under_heading: a.under_heading,
  });
}

export async function completeTask(env: Env, a: { note: string; task: string; done?: boolean }) {
  const row = await writable(env, a.note);
  const doc = await docOf(env, row);
  const done = a.done ?? true;
  const want = a.task.replace(/\s+/g, " ").trim().toLowerCase();
  const tasks = extractTasks(doc);
  const exact = tasks.filter((t) => t.text.toLowerCase() === want);
  const matches = exact.length ? exact : tasks.filter((t) => t.text.toLowerCase().includes(want));
  if (!matches.length) throw new ToolError(`No hay ninguna tarea "${a.task}" en la nota.`);
  if (matches.length > 1) {
    throw new ToolError(
      `Varias tareas encajan: ${matches.map((t) => `"${t.text}"`).join(", ")}. Sé más concreto.`,
    );
  }
  const t = matches[0];
  if (t.checked === done) return { ...(await writtenSummary(env, row.id)), unchanged: true };
  const lines = doc.split("\n");
  const eol = lines[t.line].endsWith("\r") ? "\r" : "";
  lines[t.line] = setTaskChecked(t.raw.replace(/\r$/, ""), done) + eol;
  const body = core.splitDoc(lines.join("\n"))[1];
  await commit(env, row, { id: row.id, kind: "update", doc: withBody(doc, body, row.id) });
  return writtenSummary(env, row.id);
}

export async function moveNote(env: Env, a: { note: string; new_title?: string; folder?: string }) {
  const row = await writable(env, a.note);
  if (a.new_title === undefined && a.folder === undefined) {
    throw new ToolError("Indica new_title, folder o ambos.");
  }
  const { dir, missing } =
    a.folder !== undefined
      ? await prepareFolder(env, a.folder)
      : { dir: `${NOTES_DIR}${row.folder ? `/${row.folder}` : ""}`, missing: [] };
  const title = core.sanitizeTitle((a.new_title ?? core.titleFromPath(row.rel)).trim());
  if (!title) throw new ToolError("El título está vacío.");
  const path = await dedupPath(env, dir, title, row.id);
  if (path === `${NOTES_DIR}/${row.rel}`) return writtenSummary(env, row.id);
  const doc = await docOf(env, row);
  await commit(env, row, { id: row.id, kind: "update", doc, path, folders: missing });
  return writtenSummary(env, row.id);
}

export async function deleteNote(env: Env, a: { note: string }) {
  const row = await writable(env, a.note);
  await commit(env, row, { id: row.id, kind: "delete", doc: null });
  return { id: row.id, path: row.rel, trashed: true };
}

export { folderOfRel };
