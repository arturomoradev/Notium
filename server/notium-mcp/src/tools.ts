// The MCP surface: one tool per thing Claude may do with the vault. Standard
// MCP (no client-specific features), so any MCP client can use it.
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { catchUp, type Env } from "./view.ts";
import * as vault from "./vault.ts";

export interface Access {
  /** Write tools are registered only when true. */
  write: boolean;
}

const INSTRUCTIONS = `Notium es la app de notas Markdown de Arturo. Estas herramientas leen y cambian su vault; los cambios llegan a Notium (PC, móvil y web) en su próxima sincronización.
- Busca con search_notes o list_notes antes de suponer que algo no existe.
- Para editar, lee la nota con read_note y pasa el hash que devuelve: si la nota cambió entre medias, la edición se rechaza y debes volver a leerla.
- Prefiere edit_note (cambio exacto) o append_to_note a reescribir la nota entera con replace_note.
- Las notas nuevas van a la carpeta "Claude" salvo que Arturo diga otra.
- Las rutas son relativas al vault (p. ej. "Trabajo/Ideas.md").
- Tareas: "- [ ] texto 📅 AAAA-MM-DD ⏰ AAAA-MM-DD HH:mm".`;

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

/** Run a tool with an up-to-date view; refusals go back to Claude as tool errors. */
async function run(env: Env, fn: () => Promise<unknown>) {
  try {
    await catchUp(env);
    return text(await fn());
  } catch (e) {
    if (e instanceof vault.ToolError) {
      return { content: [{ type: "text" as const, text: e.message }], isError: true };
    }
    console.log(`mcp tool error: ${e instanceof Error ? e.stack : e}`);
    return {
      content: [{ type: "text" as const, text: "Error interno del servidor de Notium." }],
      isError: true,
    };
  }
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const noteRef = z
  .string()
  .describe('La nota: su id, su ruta ("Carpeta/Título.md") o su título si es único.');
const hash = z
  .string()
  .describe("El hash que devolvió read_note: si la nota cambió desde entonces, no se edita.");

export function buildServer(env: Env, access: Access): McpServer {
  const server = new McpServer(
    { name: "notium", version: "1.0.0" },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "search_notes",
    {
      title: "Buscar notas",
      description:
        "Búsqueda de texto completo (título, ruta, etiquetas y contenido; sin tildes ni mayúsculas). Devuelve las notas más relevantes con un fragmento.",
      inputSchema: z.object({
        query: z.string().describe("Palabras a buscar."),
        folder: z.string().optional().describe("Limitar a esta carpeta (y subcarpetas)."),
        tag: z.string().optional().describe("Limitar a notas con esta etiqueta."),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      annotations: READ,
    },
    (a) => run(env, () => vault.searchNotes(env, a)),
  );

  server.registerTool(
    "list_notes",
    {
      title: "Listar notas",
      description: "Notas ordenadas de la más reciente a la más antigua, con filtros opcionales.",
      inputSchema: z.object({
        folder: z.string().optional(),
        tag: z.string().optional(),
        modified_since: z.string().optional().describe("Fecha ISO, p. ej. 2026-12-01."),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      annotations: READ,
    },
    (a) => run(env, () => vault.listNotes(env, a)),
  );

  server.registerTool(
    "read_note",
    {
      title: "Leer nota",
      description:
        "Contenido completo de una nota, con sus etiquetas, su ruta y el hash para editarla.",
      inputSchema: z.object({ note: noteRef }),
      annotations: READ,
    },
    (a) => run(env, () => vault.readNote(env, a.note)),
  );

  server.registerTool(
    "list_folders",
    {
      title: "Listar carpetas",
      description: "Carpetas del vault y cuántas notas tiene cada una.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () => run(env, () => vault.listFolders(env)),
  );

  server.registerTool(
    "list_tags",
    {
      title: "Listar etiquetas",
      description: "Etiquetas usadas en el vault y en cuántas notas aparece cada una.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () => run(env, () => vault.listTags(env)),
  );

  server.registerTool(
    "get_backlinks",
    {
      title: "Enlaces entrantes",
      description: "Notas que enlazan a esta ([[Título]], incrustaciones o enlaces Markdown).",
      inputSchema: z.object({ note: noteRef }),
      annotations: READ,
    },
    (a) => run(env, () => vault.getBacklinks(env, a.note)),
  );

  server.registerTool(
    "list_tasks",
    {
      title: "Listar tareas",
      description:
        "Tareas (- [ ]) de todo el vault con su fecha (📅) y recordatorio (⏰), ordenadas por fecha.",
      inputSchema: z.object({
        status: z.enum(["open", "done", "all"]).optional().describe("Por defecto, open."),
        due_before: z
          .string()
          .optional()
          .describe("Solo tareas con fecha hasta este día (AAAA-MM-DD)."),
        folder: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      annotations: READ,
    },
    (a) => run(env, () => vault.listTasks(env, a)),
  );

  if (!access.write) return server;

  server.registerTool(
    "create_note",
    {
      title: "Crear nota",
      description: 'Crea una nota nueva. Sin carpeta, va a "Claude".',
      inputSchema: z.object({
        title: z.string().describe("Título; también es el nombre del archivo."),
        content: z.string().optional().describe("Contenido Markdown (sin frontmatter)."),
        folder: z.string().optional().describe('Carpeta relativa al vault; "" para la raíz.'),
      }),
      annotations: WRITE,
    },
    (a) => run(env, () => vault.createNote(env, a)),
  );

  server.registerTool(
    "append_to_note",
    {
      title: "Añadir a una nota",
      description: "Añade texto al final de la nota o al final de la sección de un encabezado.",
      inputSchema: z.object({
        note: noteRef,
        text: z.string(),
        under_heading: z.string().optional().describe("Texto del encabezado, sin #."),
        hash: hash.optional(),
      }),
      annotations: WRITE,
    },
    (a) => run(env, () => vault.appendToNote(env, a)),
  );

  server.registerTool(
    "edit_note",
    {
      title: "Editar nota",
      description:
        "Sustituye un fragmento exacto y único del contenido por otro. Copia old_text tal cual de read_note.",
      inputSchema: z.object({
        note: noteRef,
        old_text: z.string(),
        new_text: z.string(),
        hash: hash.optional(),
      }),
      annotations: CHANGE,
    },
    (a) => run(env, () => vault.editNote(env, a)),
  );

  server.registerTool(
    "replace_note",
    {
      title: "Reescribir nota",
      description:
        "Sustituye todo el contenido de la nota (el frontmatter se conserva). Exige el hash.",
      inputSchema: z.object({ note: noteRef, content: z.string(), hash }),
      annotations: CHANGE,
    },
    (a) => run(env, () => vault.replaceNote(env, a)),
  );

  server.registerTool(
    "add_task",
    {
      title: "Añadir tarea",
      description: "Añade una tarea - [ ] a una nota, con fecha y recordatorio opcionales.",
      inputSchema: z.object({
        note: noteRef,
        text: z.string(),
        due: z.string().optional().describe("AAAA-MM-DD"),
        due_time: z.string().optional().describe("HH:mm (necesita due)"),
        remind: z.string().optional().describe("'AAAA-MM-DD HH:mm'"),
        under_heading: z.string().optional(),
      }),
      annotations: WRITE,
    },
    (a) => run(env, () => vault.addTask(env, a)),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Completar tarea",
      description:
        "Marca (o desmarca con done=false) una tarea de una nota, buscándola por su texto.",
      inputSchema: z.object({
        note: noteRef,
        task: z.string().describe("Texto de la tarea, sin la fecha."),
        done: z.boolean().optional(),
      }),
      annotations: CHANGE,
    },
    (a) => run(env, () => vault.completeTask(env, a)),
  );

  server.registerTool(
    "move_note",
    {
      title: "Renombrar o mover nota",
      description: "Cambia el título (nombre de archivo), la carpeta o ambos.",
      inputSchema: z.object({
        note: noteRef,
        new_title: z.string().optional(),
        folder: z.string().optional().describe('Carpeta de destino; "" para la raíz.'),
      }),
      annotations: CHANGE,
    },
    (a) => run(env, () => vault.moveNote(env, a)),
  );

  server.registerTool(
    "delete_note",
    {
      title: "Borrar nota",
      description: "Manda la nota a la papelera (se puede restaurar desde Notium durante 30 días).",
      inputSchema: z.object({ note: noteRef }),
      annotations: { ...CHANGE, idempotentHint: true },
    },
    (a) => run(env, () => vault.deleteNote(env, a)),
  );

  return server;
}
