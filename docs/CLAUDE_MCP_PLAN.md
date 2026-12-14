# Plan: hablar con Claude sobre tus notas (conector MCP)

Estado (2026-12-12): implementado en `server/notium-mcp` con token (v1), escritura con aprobación, `#noia` excluida y notas nuevas en `Claude/`. Guía de instalación: [`CLAUDE_MCP.md`](CLAUDE_MCP.md). Pendiente: OAuth (v2) y búsqueda semántica.

## Qué se quiere y qué no

- **Sí:** desde la app de Claude (web, escritorio y móvil, con la suscripción, sin API de pago)
  pedirle a Claude que busque, lea, resuma, cree o edite notas, y ver luego esos cambios en
  Notium en cualquier dispositivo.
- **No:** un chat ni un asistente de IA dentro de Notium. El punto "asistente conversacional
  con citas" de la Fase 2 del roadmap se sustituye por este conector.

## Propuesta: un Worker `notium-mcp` que hace de servidor MCP remoto

Claude admite "conectores personalizados": un servidor MCP remoto por HTTPS al que Claude se
conecta desde la nube de Anthropic. Funciona en todos los clientes, móvil incluido, y está en
todos los planes (el gratuito, con un solo conector personalizado). Se añade en
Ajustes → Conectores → Añadir conector personalizado
([guía de Anthropic](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)).

```
App de Claude ──HTTPS──► notium-mcp (Worker nuevo)
                           │ lee   ─► D1 notium-db (journal) + R2 (notas grandes)
                           │ índice ─► D1 notium-mcp-db (vista de notas + FTS5)
                           │ escribe ─► service binding ─► notium-sync /sync/push
                           ▼
              PC / móvil / web aplican las ops en su próximo sync (como un dispositivo más)
```

### Por qué encaja con lo que ya hay

- El servidor de sync solo guarda y reparte ops; el merge (HLC + `base_hash` BLAKE3, 3-way
  Markdown, copias de conflicto) lo hacen los clientes. Claude será **un dispositivo más**
  (`device_id = dev_claude`) que escribe ops normales. No hay que tocar el merge.
- La web ya es exactamente eso: un cliente en TypeScript que reconstruye las notas desde el
  journal y empuja ops. El Worker reutiliza tal cual:
  - `src/web/backend/state.ts` (`applyRemote`, `localOp`, `tick`, `newDoc`, `stitchDoc`, `titleOf`),
  - `src/web/core.ts` con el WASM de `crates/notium-wasm` (hash BLAKE3, frontmatter, títulos,
    rutas seguras, extracción de etiquetas y enlaces),
  - `src/lib/tasks/taskMeta.ts` para tareas (`📅`, `⏰`, marcar hecha).
- Escribir a través de `/sync/push` (service binding, sin salir a internet) reutiliza la
  validación, el `seq` del cursor y los límites que ya existen, en vez de duplicarlos.

### Cómo lee

1. En cada llamada, el Worker trae del journal las ops con `seq` mayor que el último que
   procesó (normalmente pocas o ninguna) y las aplica con `applyRemote` a una vista
   materializada en su propia D1 (`notium-mcp-db`): `note_id, path, doc, hash, rev, hlc,
   deleted, updated`. La primera vez recorre el journal entero.
2. Una tabla FTS5 sobre título, ruta, etiquetas y texto plano da la búsqueda.
3. Notas con `content_ref` (más de 1,9 MB) se leen de R2 con la misma clave que usa el sync.

Va en una D1 aparte a propósito: D1 no exporta bases con tablas virtuales (FTS5), y así las
copias de `notium-db` siguen funcionando
([docs de D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/)).
Además, si el índice se rompe se borra y se reconstruye sin riesgo para las notas.

### Cómo escribe sin romper hashes ni el merge

- **Crear:** id `note_<uuidv7>`, contenido con el frontmatter de siempre (`newDoc`: `notium_id`,
  `created`, `updated`), op `create` con `path` bajo `notes/markdown/` (título saneado con el
  WASM y sin duplicar nombre). Las carpetas nuevas van con su op `folder:` como en la web.
- **Editar:** op `update` con `base_rev` = rev de la vista, `new_rev` = rev + 1 y
  `base_hash` = BLAKE3 del contenido que Claude leyó. Se conserva el frontmatter y se actualiza
  `updated` (`stitchDoc`).
- **Reloj:** HLC propio guardado en `notium-mcp-db`, avanzado con `tick` y con el mayor HLC
  visto en el journal.
- **Concurrencia en el servidor:** toda edición lleva el `hash` que Claude leyó. Si la vista ya
  tiene otro hash (Arturo cambió la nota entre medias), se rechaza y Claude vuelve a leer. Así
  Claude nunca escribe sobre una versión que no ha visto.
- **Si Arturo está editando en ese momento y aún no ha subido el cambio:** su dispositivo recibe
  la op de Claude con un `base_hash` que conoce y hace el 3-way merge de siempre. Si tocan líneas
  distintas se combinan; si se pisan, gana el más reciente y el otro queda en
  `(conflict dev_claude …)`, el mecanismo actual. No se pierde nada.
- **Borrar:** op `delete` normal (va a la papelera 30 días). Nunca `purge` desde Claude.

### Herramientas MCP

Lectura (siempre disponibles):

| Herramienta | Qué hace |
|---|---|
| `search_notes(query, folder?, tag?, limit?)` | FTS5 con fragmentos y ruta |
| `list_notes(folder?, tag?, modified_since?, limit?)` | listado por carpeta, etiqueta o fecha |
| `read_note(path_or_id)` | contenido completo + `hash` para editar |
| `list_folders()` / `list_tags()` | estructura del vault |
| `get_backlinks(path_or_id)` | notas que la enlazan (`[[...]]`) |
| `list_tasks(status?, due_before?, folder?)` | tareas `- [ ]` con `📅`/`⏰` |

Escritura (desactivables):

| Herramienta | Qué hace |
|---|---|
| `create_note(title, body, folder?)` | nota nueva |
| `append_to_note(path_or_id, text, under_heading?)` | añadir al final o bajo un encabezado |
| `edit_note(path_or_id, hash, old_text, new_text)` | reemplazo exacto y único, estilo `str_replace` |
| `replace_note(path_or_id, hash, body)` | reescribir el cuerpo (frontmatter intacto) |
| `add_task(path_or_id, text, due?, remind?)` / `complete_task(path_or_id, line_text)` | tareas |
| `move_note(path_or_id, new_path)` | renombrar o mover (op con `path`) |
| `delete_note(path_or_id)` | a la papelera |

Las herramientas llevan las anotaciones MCP `readOnlyHint` / `destructiveHint`, de modo que
Claude pide confirmación en las que escriben o borran según tus ajustes del conector.

## Autenticación

Claude admite en conectores personalizados OAuth, clave de API (`Authorization: Bearer`) o sin
inicio de sesión. Solo funciona por el puerto 443 y el servidor tiene que ser público (Claude
llama desde la nube de Anthropic), así que **no puede ir detrás de Cloudflare Access** como la
web.

- **v1 (recomendado para empezar): token propio del conector.** Secreto nuevo `MCP_TOKEN`
  (`wrangler secret put`), distinto del `AUTH_TOKEN` del sync, que se pega en el campo "API key"
  del conector. Si se filtra, se cambia sin tocar los dispositivos. Comparación en tiempo
  constante como ya hace el sync. Opcional: un segundo `MCP_TOKEN_READONLY` para un conector solo
  de lectura.
- **v2 (opcional): OAuth** con `workers-oauth-provider` de Cloudflare, usando Cloudflare Access
  (tu login actual) como pantalla de inicio de sesión. Tokens que caducan y se revocan; más
  trabajo (KV para los tokens, pantalla de consentimiento). El spec MCP 2026-07-28 prefiere CIMD
  ("Claude's OAuth client") a DCR, que está en desuso.

En el código no va ningún secreto: todo por `wrangler secret put`.

## Seguridad

- Las notas ya están en claro en D1 (no hay E2EE). El conector no cambia eso, pero sí hace que
  Anthropic reciba el texto de las notas que Claude lea en cada conversación (igual que si las
  pegaras en el chat).
- **Modo solo lectura** por variable (`MCP_WRITE=false`): las herramientas de escritura ni se
  registran.
- **Carpetas:** `MCP_ALLOW_FOLDERS` (solo estas) y `MCP_DENY_FOLDERS` (nunca estas), más una
  marca en frontmatter `notium_ai: false` o la etiqueta `#privado` para excluir notas sueltas
  (las mismas exclusiones que propone el plan de búsqueda semántica, para no tener dos reglas).
- Sin `purge`, sin adjuntos en v1, límite de tamaño por escritura y de ops por minuto.
- Registro (`console.log` con `wrangler tail`) de cada escritura: herramienta, nota y hash.
- Prompt injection: una nota con texto malicioso podría pedirle a Claude que edite otras. Lo
  mitigan la confirmación de herramientas que escriben, el rechazo por hash y la papelera.

## Búsqueda

- **v1:** FTS5 en `notium-mcp-db` con el tokenizador `unicode61 remove_diacritics 2` (que
  "cancion" encuentre "canción"). Para Claude esto suele bastar: él mismo reformula y repite
  búsquedas.
- **Mejora opcional:** Vectorize + Workers AI (embeddings en Cloudflare, sin claves externas)
  para búsqueda semántica, y fusión con FTS (RRF). Se decide después de usar la v1.

## Despliegue (manual, desde tu PC)

1. `npx wrangler d1 create notium-mcp-db` (una vez) y anotar su id en
   `server/notium-mcp/wrangler.jsonc`.
2. `npx wrangler secret put MCP_TOKEN --config server/notium-mcp/wrangler.jsonc`.
3. `npm run cloud:deploy:mcp` (script nuevo: compila el WASM y despliega).
4. En Claude: Ajustes → Conectores → Añadir conector personalizado → URL
   `https://notium-mcp.<tu-subdominio>.workers.dev/mcp` → API key = el token.

Coste: dentro del plan gratuito de Workers/D1 para un uso personal.

## ¿Y Gemini? (y otros clientes MCP)

El servidor será MCP estándar (transporte Streamable HTTP en `/mcp`, sin nada propio de
Claude), así que cualquier cliente MCP con soporte remoto puede usarlo. Comprobado en
diciembre de 2026:

| Cliente | ¿MCP remoto? | Autenticación | Notas |
|---|---|---|---|
| App de Claude (web, escritorio, móvil) | Sí, conector personalizado | OAuth (CIMD o DCR), API key o ninguna | Todos los planes; el gratuito, 1 conector |
| App de Gemini (gemini.google.com) | Sí, "custom apps" | Solo OAuth (DCR, o client id/secret a mano) | Se añade en la web y luego sirve en el móvil. **Hoy solo en EE. UU., mayores de 18, cuenta personal, en inglés** ([ayuda de Google](https://support.google.com/gemini/answer/17209137)) |
| Gemini CLI (terminal) | Sí (`httpUrl` en `settings.json`) | Cabecera `Authorization: Bearer` o OAuth | Solo ordenador ([docs](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)) |

Consecuencias para el plan:

- Con el **token (v1)** funcionan Claude (todas sus apps) y Gemini CLI, pero no la app de
  Gemini, que no acepta claves de API.
- Para la **app de Gemini** hace falta la fase de **OAuth (v2)** con registro dinámico (DCR),
  y además que Google la abra fuera de EE. UU. `workers-oauth-provider` soporta CIMD y DCR, así
  que la misma v2 sirve a Claude y a Gemini.
- Cada cliente sería un "dispositivo" distinto (`dev_claude`, `dev_gemini`) para que las copias
  de conflicto digan de dónde vienen, con su propio token.

## Alternativa comparada: servidor MCP local sobre la carpeta del vault

| | Worker remoto (propuesto) | MCP local (Claude Desktop) |
|---|---|---|
| Móvil y web de Claude | Sí | No, solo el PC con Claude Desktop encendido |
| Cambios llegan a Notium | Por el sync normal, con merge | Escribe archivos; el watcher del PC los sube |
| Conflictos | Merge 3-way existente | Igual, pero el riesgo es editar un archivo abierto en Notium |
| Seguridad | Endpoint público con token | Nada expuesto a internet |
| Trabajo | Medio | Bajo (o un MCP de sistema de archivos ya hecho) |

El local no cumple lo de "también desde el móvil", así que queda como plan B o complemento.

## Estimación

| Fase | Contenido | Esfuerzo |
|---|---|---|
| 1 | Worker, vista + FTS, herramientas de lectura, token, despliegue | 1,5-2 días |
| 2 | Escritura (crear, anexar, editar, mover, borrar) con hash y pruebas contra el merge del core | 1,5-2 días |
| 3 | Tareas, filtros de carpetas y exclusiones, solo lectura, límites | 1 día |
| 4 (opcional) | OAuth con Access; búsqueda semántica con Vectorize | 1-2 días cada una |

Pruebas: tests de Node como `tools/web-*.test.mjs` para la vista y las ops, y una simulación
con `notium-core` (`sim.rs`) aplicando ops de `dev_claude` mientras otro dispositivo edita.

## Decisiones abiertas

1. **Escritura desde el principio o solo lectura primero.** Recomiendo lectura + escritura con
   confirmación desde la v1, con `MCP_WRITE` para apagarla.
2. **Token (v1) u OAuth desde el principio.** Recomiendo token y OAuth más adelante, cuando
   quieras revocar sesiones o la app de Gemini esté disponible en España.
3. **Carpetas excluidas por defecto.** ¿Hay alguna carpeta o etiqueta que Claude no deba ver
   nunca?
4. **Dónde van las notas que crea Claude** si no se indica carpeta: la raíz o una carpeta
   `Claude/`.
5. **Plan de búsqueda semántica (Gemini):** su parte de "asistente dentro de Notium" sobra con
   este enfoque; los embeddings para la búsqueda dentro de la app siguen siendo otra decisión.
