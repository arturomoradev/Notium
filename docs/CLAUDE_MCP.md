# Notium MCP: usar Claude con tus notas (`docs/CLAUDE_MCP.md`)

El Worker `notium-mcp` (`server/notium-mcp`) es un servidor MCP remoto. Se añade en Claude como
conector personalizado y funciona en la web, el escritorio y el móvil de Claude. Claude puede
buscar, leer, crear y editar notas; los cambios llegan a Notium (PC, móvil y web) en su próxima
sincronización, como los de cualquier otro dispositivo. El diseño y las alternativas están en
[`CLAUDE_MCP_PLAN.md`](CLAUDE_MCP_PLAN.md).

## Cómo funciona

- **Lectura:** el Worker lee el journal de `notium-db` (solo lectura) y lo pliega con las mismas
  reglas que la web (`src/web/backend/state.ts`) en su propia D1, `notium-mcp-db`, con un índice
  FTS5 (sin tildes ni mayúsculas). Se pone al día en cada llamada y con un cron cada 10 minutos.
- **Escritura:** Claude es el dispositivo `dev_claude`. Cada cambio es una op normal
  (`create`/`update`/`delete`, con `base_hash` BLAKE3 y HLC) enviada a `notium-sync` por service
  binding. El merge de los dispositivos resuelve las ediciones simultáneas; si se pisan, queda una
  copia `(conflict dev_claude …)`, como entre el PC y el móvil.
- **Versión leída:** `read_note` devuelve un `hash`. `edit_note`, `append_to_note` y
  `replace_note` lo aceptan (en `replace_note` es obligatorio) y rechazan el cambio si la nota ha
  cambiado desde entonces.
- **Borrar** manda a la papelera (30 días). Claude nunca borra definitivamente.

## Herramientas

| Lectura | Escritura |
|---|---|
| `search_notes`, `list_notes`, `read_note` | `create_note` (por defecto en `Claude/`) |
| `list_folders`, `list_tags` | `append_to_note`, `edit_note`, `replace_note` |
| `get_backlinks`, `list_tasks` | `add_task`, `complete_task`, `move_note`, `delete_note` |

## Privacidad

- **`#noia`:** una nota con esa etiqueta (en el texto o en `tags:` del frontmatter, también
  `#noia/lo-que-sea`) no aparece en búsquedas, listados, etiquetas, enlaces ni tareas, no se puede
  leer y no se puede modificar. Se cambia en `MCP_DENY_TAGS` (`wrangler.jsonc`).
- **Carpetas vetadas:** `MCP_DENY_FOLDERS` (separadas por comas, relativas al vault).
- **Solo lectura:** `MCP_WRITE: "false"` quita todas las herramientas de escritura. O crea un
  segundo token `MCP_TOKEN_READONLY` para un conector que solo lea.
- Lo que Claude lee de una nota pasa por Anthropic, igual que si la pegaras en el chat.

## Instalación (una vez, desde el PC)

1. `npm run cloud:login` si Wrangler no tiene sesión.
2. `npm run cloud:setup:mcp` crea la base `notium-mcp-db`. Copia el `database_id` que muestra
   en `server/notium-mcp/wrangler.jsonc` (en lugar de `<your-d1-database-id>`).
3. Secretos (nunca en el repositorio):
   ```powershell
   cd server/notium-mcp
   npx wrangler secret put MCP_TOKEN    # token nuevo y largo, solo para Claude
   npx wrangler secret put SYNC_TOKEN   # el mismo valor que AUTH_TOKEN de notium-sync
   ```
   Para generar un token: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
4. `npm run cloud:deploy:mcp` (compila el WASM y despliega). La URL queda como
   `https://notium-mcp.<tu-subdominio>.workers.dev`.
5. En Claude (web): **Ajustes → Conectores → Añadir conector personalizado**.
   - URL: `https://notium-mcp.<tu-subdominio>.workers.dev/mcp`
   - Inicio de sesión: **API key**, enviada como `Authorization: Bearer`, con el valor de `MCP_TOKEN`.
   El conector aparece después también en el móvil.
6. En los permisos del conector, deja las herramientas de escritura en **pedir aprobación**, para
   que Claude te pregunte antes de cada cambio. Las de lectura pueden ir en "permitir siempre".

La primera vez el índice se construye desde todo el journal en tandas de 200 ops (unas pocas
llamadas o pasadas del cron). Mientras tanto las búsquedas pueden salir incompletas.

## Mantenimiento

- **Cambiar el token:** `npx wrangler secret put MCP_TOKEN` y actualizarlo en el conector.
- **Reconstruir el índice** (por ejemplo tras cambiar `MCP_DENY_TAGS`): vaciar la base y dejar que
  el cron la rehaga.
  ```powershell
  cd server/notium-mcp
  npx wrangler d1 execute notium-mcp-db --remote --command "DELETE FROM notes; DELETE FROM notes_fts; DELETE FROM folders; DELETE FROM meta;"
  ```
  Las notas no se tocan: viven en `notium-db`.
- **Ver qué escribe Claude:** `npx wrangler tail notium-mcp` muestra una línea `mcp write:` por
  cambio.
- **Otros clientes MCP:** es MCP estándar (Streamable HTTP, protocolos 2025 y 2026-07-28). Gemini
  CLI lo usa con `httpUrl` y la cabecera `Authorization: Bearer`. La app de Gemini necesitaría
  OAuth (ver el plan).

## Pruebas

`npm run test:mcp`: el servidor MCP de extremo a extremo (cliente MCP oficial incluido) contra el
Worker de sync real, con las dos D1 en memoria (`tools/mcp-server.test.mjs`).
