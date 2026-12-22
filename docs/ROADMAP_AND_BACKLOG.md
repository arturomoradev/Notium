# Hoja de Ruta y Backlog Técnico — Notium 1.0 (`docs/ROADMAP_AND_BACKLOG.md`)

Este documento sirve como referencia viva para todos los agentes y desarrolladores sobre qué sigue en la planificación de **Notium 1.0** y qué tareas técnicas, correcciones y mejoras de UX están en curso o pendientes.

> **Estado a la versión 0.1.9 (2026-12-11):** todo lo de las Fases 1 y 1.5 y los apartados A y B está publicado y probado en dispositivo (Windows y Android), incluidas las tareas con fecha y recordatorio y la exportación de notas. Lo que queda abierto está en la sección [4. Pendiente](#4-pendiente-después-de-la-019).

---

## 1. Planificación por Fases (Roadmap)

### Fase 1 — Cierre de MVP Local-First (✅ COMPLETADA — Cerrada formalmente)
- Editor Markdown estilo Obsidian (CodeMirror 6) con Live Preview, bloques LaTeX (renderizados con KaTeX, también las fórmulas en línea $…$)/Mermaid (renderizado con la librería oficial `mermaid`, cargada solo cuando una nota tiene un diagrama)/Callouts/Tablas (siempre al ancho del editor; el texto de las celdas se ajusta)/Código; diagramas Mermaid, fórmulas en bloque y tablas se quedan renderizados aunque el cursor pase por ellos (botón de lápiz abajo a la derecha para ver el código), los diagramas y fórmulas se abren a pantalla completa con zoom y tienen copiar código/exportar PNG arriba a la derecha, y las celdas de las tablas se editan en su sitio y admiten fórmulas tipo Excel que se calculan al mostrarlas sin escribir el valor en el archivo (`=B2-C2`, `=SUMA(B:B)`, `=SI(…)`, `=SUMAR.SI(…)`, fechas y `HOY()`, referencias entre tablas con nombre `^ventas` → `=ventas!D5`, también en LaTeX; el resultado copia el formato de sus operandos; `=MONEDA(500*1,5)` → `750,00 €` (sigue siendo número; símbolo y decimales opcionales, `€`/`$` también en literales `=500 €*1,5`, sumar monedas distintas da `#VALUE!`), Ajustes → General → Formato de números (Automático, `1.234,56`, `1,234.56`) y Moneda por defecto, sincronizados con el vault, ver `docs/TABLE_CURRENCY_FORMAT_PLAN.md`; autocompletado de funciones, resaltado de referencias, botón Σ y «copiar con valores»; asas de arrastre sobre la columna y a la izquierda de la fila bajo el ratón (en móvil, de la celda que se edita) para reordenarlas arrastrando, y con clic, toque o clic derecho un menú con ordenar A-Z/Z-A, añadir, mover, alinear, duplicar y eliminar filas/columnas; las fórmulas siguen a sus celdas al mover, ordenar o duplicar; fases 1–4 publicadas en la 0.1.7, ver `docs/TABLE_FORMULAS_PLAN.md`); las imágenes (adjuntos `![[...]]` y externas) también se quedan renderizadas junto al cursor, se borran con tres pulsaciones de Borrar/Supr (la imagen se marca en las dos primeras), se abren a pantalla completa con zoom, descarga y eliminar, y con clic derecho o pulsación larga ofrecen ver, descargar, reemplazar (abre el menú de adjuntos) o eliminar; las fórmulas (en línea, `$$` y bloques ```` ```math ````, también pasos `&=` de `aligned`) que terminan en `=` se calculan solas, con variables definidas antes en la nota (`$a = 3$`, `$v_0 := 12$`, `$\text{precio} = 20$`) y el comando de barra «Recalcular fórmulas» que rellena y corrige resultados; también unidades (`2\,\mathrm{m}+30\,\mathrm{cm}=2{,}3\,\mathrm{m}`, conversión escribiendo la unidad tras el `=`: `90\,\mathrm{km/h}=\mathrm{m/s}` → 25), grados (`30^\circ`) y fracciones exactas cuando hay `\frac` y el decimal sería periódico (`\approx` fuerza decimal), sumatorios/productos (`\sum_{i=1}^{n}`, `\prod`), integrales definidas (`\int_0^1 x^2\,dx`), conversión de temperaturas (`25\,^\circ\mathrm{C}=^\circ\mathrm{F}` → 77) y un «→ valor» rojo tras las fórmulas cuyo resultado escrito ya no cuadra (tocarlo lo corrige) (resultado en gris mientras se escribe, Tab o salir de la fórmula lo escribe; Ctrl+Z lo quita; Ajustes → General → Calcular fórmulas: Automático, Solo con Tab o Desactivado; motor propio con `decimal.js`, ver `docs/LATEX_AUTOCALC_PLAN.md`); transclusión `![[Nota]]`, enlaces a secciones `[[Nota#Sección]]`, autocompletado de notas/secciones/etiquetas. Las URL escritas o pegadas tal cual (`https://`, `www.`, `mailto:`, `tel:` y una lista cerrada de apps como `spotify:`) se ven como enlaces en el texto, tablas y callouts: clic o toque las abre, clic derecho o pulsación larga ofrece abrir, copiar o editar, y pegar una URL sobre texto seleccionado crea `[texto](url)`; el color de enlace es un azul que se adapta al fondo (`src/lib/links/`). Ajustes → Colores del editor: color por elemento (fondo, texto, headings 1–6, negrita, cursiva, enlaces…) para cada tema, guardado por dispositivo, e importación de un .json de colores o un .css propio. Interfaz en español e inglés (Ajustes → General → Idioma: Sistema, Español o English; con «Sistema» cualquier idioma que no sea español usa inglés), incluidas las notas de demostración y los mensajes de error de Rust y del servidor de sincronización.
- Gestión multi-vault (creación en primer arranque, cambio de Vault, borrado con confirmación, exportación/importación `.notium.json` con selector nativo y barra de progreso).
- Papelera con temporizador individual de 30 días por nota y auto-purga.
- Resolución de conflictos integrada en el panel lateral derecho.
- Tema oscuro/claro adaptativo y guía interactiva de Snippets en Ajustes.
- **Cierre formal completado:**
  - Verificación interactiva completa en hardware físico (`P1`–`P15`).
  - Acta de entrega definitiva generada: [`evidence/PHASE_1_SIGN_OFF.md`](evidence/PHASE_1_SIGN_OFF.md).

### Fase 1.5 — Pulido del Grafo de Enlaces y Sincronización Cloud v1 (✅ COMPLETADA)
1. **Gestor de Adjuntos (Attachments Browser — IMPLEMENTADO):**
   - Vista/modal para inspeccionar adjuntos del Vault, previsualizar imágenes/documentos con miniaturas, ver qué notas los referencian (con salto directo a la nota), copiar sintaxis `![[adjunto]]`, detectar adjuntos huérfanos y eliminarlos de forma individual o en lote (`attachment_list`, `attachment_delete`, `attachment_delete_orphans`). Acceso desde ribbon desktop, menú contextual y footer móvil.
   - **Rendimiento de imágenes (IMPLEMENTADO):** el editor muestra los adjuntos con Blob URLs (antes data URLs en base64), la lectura del archivo se hace fuera del lock del vault y las imágenes nuevas (cámara, galería o archivos) se reducen a WebP según el ajuste "Compresión de imágenes" (720p / 1080p / 1440p, por defecto 1080p). GIF y SVG se suben sin cambios.
   - **Reconcile incremental (IMPLEMENTADO, 2026-11-25):** las tablas `notes` y `attachments` guardan `mtime_ns`; al abrir el Vault (y tras cada operación que reconcilia) los archivos con la misma ruta, tamaño y mtime se reutilizan sin leerlos ni hashearlos. Un mtime de menos de 2 s no se da por bueno (precisión baja en FUSE/Android), y las notas en cuarentena, con colisión de id o recién adoptadas se siguen leyendo siempre. Índices antiguos migran solos (el primer arranque lee todo). Benchmark (2000 notas + 160 MB de adjuntos, PC): 626 ms → 158 ms.
   - **Copias "Nota note_…" duplicadas (CORREGIDO, 2026-11-25):** al restaurar una nota desde la papelera de otro dispositivo, si su archivo ya existía se creaba otro al lado ("Nota <id>" cuando la nota no tiene título), y el reconcile daba el id al que iba primero por orden alfabético, así que borrar la copia borraba la nota real en todos los dispositivos. Ahora la restauración actualiza el archivo en su sitio, ante un id repetido lo conserva el archivo de la ruta ya indexada, y borrar un archivo cuyo id sigue en otro archivo no manda un delete a la nube.
   - **Ediciones externas se sincronizan (IMPLEMENTADO, 2026-11-25):** antes solo se subían los cambios hechos desde la app; una nota editada desde fuera (otro editor, un script, Dropbox, o con la app cerrada) se reindexaba pero nunca se subía. Ahora cada ciclo de sync compara el hash de cada nota con el último sincronizado y journaliza un update (o un create con su ruta si sync no la conocía). Las copias de conflicto y archivos con un id ajeno se quedan locales. El editor recibe `vault-changed` para refrescar su rev y no dar un falso conflicto al guardar.
   - **Auditoría de robustez del sync (CORREGIDO, 2026-11-25):** cada fallo se reprodujo con un test antes de corregirlo (`src-tauri/src/sync_audit_tests.rs`, `tools/sync-server.test.mjs`, `npm run test:server`).
     - Un conflicto ya no mete marcadores con dos frontmatters en la nota (perdía su id y los dispositivos entraban en un bucle de ops). La versión más reciente se queda en la nota y la otra va a una copia de conflicto con su propio id, igual en todos los dispositivos.
     - La base del merge se busca por hash (`Op.base_hash`), porque los números de rev chocan entre dispositivos. El resultado del merge se journaliza para que la web converja. El campo `updated:` y los saltos de línea CRLF/LF ya no provocan conflictos.
     - Las ops re-entregadas se ignoran (`applied_ops`). Las que fallan al aplicarse, por ejemplo con un archivo bloqueado, se reintentan (`deferred_ops`) en vez de perderse.
     - Editar en un dispositivo y borrar en otro: gana la edición en ambos.
     - Servidor: cursor por secuencia de llegada (`seq`) en vez de `ts`, que perdía ops de un push lento. Las ops reenviadas no se difunden otra vez. Una op inválida o demasiado grande se rechaza sola sin tumbar el push. Un `vault_id` inválido da 400 en vez de mezclarse con `default`. La papelera caduca por el reloj del servidor.
     - Cliente: un push fallido no impide el pull, las ops rechazadas siguen pendientes y un blob perdido (404) no congela el cursor. El pull pagina hasta ponerse al día. Reloj HLC persistente (con tope de un día de adelanto). Orden del journal por inserción. El renombrado que solo cambia mayúsculas se aplica.
     - El `device_id` queda ligado a la instalación y la carpeta: un vault copiado obtiene uno nuevo. Ya no se puede editar en Ajustes.
     - Nombres en NFC (2026-11-25): la app normaliza con `icu_normalizer` (ya venía con Tauri) los títulos, las carpetas, el escaneo del vault (renombra en disco los nombres NFD) y las rutas recibidas; la web usa `String.normalize("NFC")`.
     - Poda de `sync.db` (2026-11-25), una vez al día al abrir el vault: borra los contenidos que no se han visto en 30 días (salvo el actual de cada nota), los cuerpos de las ops ya subidas con esa antigüedad y las copias por revisión heredadas. Una edición offline de más de 30 días acaba en copia de conflicto en lugar de fusionarse. `applied_ops` no se poda: al cambiar de servidor o de vault se vuelve a descargar todo, y es lo que evita reaplicar ops viejas.
     - Archivos grandes en R2 (2026-11-27, bucket `notium-attachments`): adjuntos de hasta 15 MB (antes 900 KB, y los mayores no se sincronizaban sin avisar) y notas de hasta 5 MB. Las notas de más de 1 MB se suben a `/sync/content/<nota>/<hash>` antes de la op, que solo lleva `content_ref`; el servidor rechaza la op si el contenido no está en R2 y lo borra al purgar la nota. Las imágenes copiadas a mano en `attachments/` se comprimen (WebP a la resolución de Ajustes, sustituyendo el original y reescribiendo los enlaces) antes de subirse.
     - Borrado de adjuntos sincronizado (2026-11-27): un adjunto ya sincronizado que desaparece del vault (desde la app o a mano) se borra en el servidor (`DELETE /sync/blob`), que lo quita de R2 si ninguna otra ruta usa esos bytes y lo anuncia como `deleted` en `/sync/pull`; los demás dispositivos y la web lo borran también. Si falta la carpeta `attachments/` entera no se borra nada.
2. **UX de Enlaces No Resueltos y Reparación de Enlaces (Link Repair — IMPLEMENTADO):**
   - Listar enlaces salientes (`note_get_outlinks`) y enlaces no resueltos (fantasmas) en el panel lateral de Enlaces y Backlinks, con botón `+ Crear nota` para crearlas instantáneamente.
   - Asistente de actualización de enlaces (`note_check_link_references`, `note_repair_links`): al renombrar una nota, detecta si otras notas la enlazan y ofrece actualizar automáticamente el texto de los `[[Enlaces]]` en todos los archivos Markdown o mantener la resolución por alias.
3. **Transporte de Sincronización en la Nube (Cloud Sync v1 — IMPLEMENTADO):**
   - Conexión del motor local (`SyncDb`, journal de operaciones HLC, revisiones y merge de 3 vías en `crates/notium-core/src/sync/mod.rs`) con transporte de red HTTP REST/JSON y blobs binarios (`POST /sync/push`, `GET /sync/pull`, `POST /sync/blob/<hash>`, `GET /sync/blob/<hash>`).
   - Sincronización en segundo plano adaptativa (polling periódico, refresco inmediato en guardado/creación/eliminación y reanudación en Android) con canal de eventos Tauri (`sync://status-changed` y `vault://reconciled`).
   - Sincronización con la app cerrada: Android con WorkManager (`SyncWorker`, cada 30 min, llama a Rust por JNI) y ajuste "Adjuntos solo con Wi-Fi"; Windows con bandeja del sistema, "Iniciar con Windows" (oculto) y ciclos cada 30 min mientras la ventana está oculta. iOS y web descartados por ahora.
   - Comandos IPC completos: `get_sync_status`, `sync_now`, `configure_sync_server`, `pause_sync`, `resume_sync`.
   - Pestaña de configuración de sincronización en `SettingsModal.svelte` con formulario completo (servidor, token, device ID, switches, log de estado y botones de acción manual).
   - Indicador visual reactivo en tiempo real con icono de nube (Synced, Syncing…, Offline, Error, Pausado) en cabecera desktop/móvil, barra de acciones desktop y footers.
   - **Cloudflare Workers + D1 (`notium-db`) + R2 (`notium-attachments`), sin Durable Objects:**
     - D1 guarda las operaciones de notas (`journal`) y el índice de adjuntos (`blobs`); los bytes de los adjuntos (≤ 15 MB) y las notas de más de 1 MB van en R2 desde el 2026-11-27. Entre el 2026-11-20 y el 2026-11-27 los adjuntos vivieron en D1 (`blobs.data`, ≤ 900 KB).
     - Seguimiento local de adjuntos subidos en `.app/sync.db` (`synced_blobs`) para evitar la resubida redundante cada 20 s, y descarga automática multi-dispositivo verificando integridad criptográfica `BLAKE3` y prevención de path traversal.
     - Aislamiento multi-vault mediante columna `vault_id` (por defecto `"default"`) en D1 y campo configurable en Ajustes de Cloud Sync.
4. **Notium Web (IMPLEMENTADO y desplegado; ver [`docs/WEB.md`](WEB.md)):**
   - La misma UI en el navegador, servida por el Worker `notium-sync` (`dist-web/`), con login por token, caché opcional en IndexedDB y sincronización contra D1 como un dispositivo más. Build separada (`web/`, `npm run build:web`): la app nativa no incluye nada de `src/web`.
   - `notium-core` compilado a WebAssembly (`crates/notium-wasm`, feature `native` por defecto en el core): títulos, etiquetas, enlaces, BLAKE3, frontmatter y rutas usan el mismo código Rust.
   - Funciones web: editar, crear, borrar, buscar, sugerencias `[[`, backlinks/outlinks/menciones, reparar enlaces, ver y subir adjuntos (≤ 15 MB, en R2), renombrar/mover notas y carpetas.
   - **Sync de rutas (también nativo):** las ops llevan un `path` opcional al crear, renombrar o mover; gana el cambio más reciente por HLC. Antes, renombrar o mover en el PC no llegaba al móvil.
   - Worker: columna opcional `journal.path` y corrección de la paginación de `/sync/pull` (no salta ops que comparten `ts` al final de una página llena).
   - Desplegado (2026-11-20): la web es el Worker `notium-web` (detrás de Cloudflare Access) y reenvía `/sync/*` a `notium-sync` por *service binding*; `notium-sync` exige `AUTH_TOKEN`. Fuera de alcance por ahora: papelera/restaurar entre dispositivos, borrar carpetas desde la web, varios vaults, alias en la resolución de enlaces.
   - **Papelera compartida (IMPLEMENTADO):** borrar, restaurar y eliminar definitivamente se sincronizan entre PC, móvil y web; a los 30 días la nota desaparece de todas las papeleras y el cron del Worker borra su historial en D1.
   - **R2 (retirado el 2026-11-20, reactivado el 2026-11-27):** el bucket `notium-attachments` se vació y se retiró el 2026-11-20, con los adjuntos solo en D1 (≤ 900 KB). El 2026-11-27 volvió a usarse para los adjuntos de hasta 15 MB y las notas de más de 1 MB (ver «Archivos grandes en R2» arriba). No borrar el bucket, y comprobar que ya no tiene la regla de ciclo de vida que expiraba todo en 1 día.

### Fase 2 — Inteligencia Artificial (Gemini RAG) y Almacenamiento Avanzado
1. **Pipeline RAG con Gemini / Embeddings Locales:**
   - Aprovechar la tabla `chunks` (ya poblada con IDs deterministas `blake3` en cada guardado) para generar embeddings (Gemini Embedding API o modelo local).
   - Búsqueda híbrida (FTS5 léxica + vectorial semántica + filtros de etiquetas) dentro de la app.
   - **Sin chat ni asistente dentro de Notium** (decisión de Arturo, 2026-12-12). Para hablar con IA sobre las notas: conector MCP para la app de Claude (Worker `notium-mcp`), ver [`CLAUDE_MCP_PLAN.md`](CLAUDE_MCP_PLAN.md). **Implementado** (`server/notium-mcp`, guía en [`CLAUDE_MCP.md`](CLAUDE_MCP.md)); pendiente de desplegar.
2. **Vista de Grafo (Graph View — IMPLEMENTADA, 2026-12-12):**
   - Visualización interactiva del grafo de notas y enlaces a partir de la tabla `links` (comando `graph_get`; en la web, `graph()` de `src/web/backend/links.ts`). Simulación de fuerzas propia con Barnes–Hut (`src/lib/graph/forceLayout.ts`) dibujada en canvas, sin dependencias: 3000 notas a 60 fps.
   - Se abre sobre el editor desde el ribbon (escritorio), el selector de vistas del cajón y el menú ⋮ (móvil). Modo Todo / Local (nota abierta y dos niveles de enlaces), filtro por título (Enter abre la mejor coincidencia), mostrar u ocultar huérfanas, zoom con rueda, pellizco o botones, arrastrar notas y clic o toque para abrir.
3. **Edición en vivo sobre carpetas SAF en Android (`SafVaultProvider`):**
   - Permitir operar directamente sobre un árbol de documentos SAF en Android además del almacenamiento rápido privado de la app.
   - Plan para elegir dónde se guarda el vault (Windows: mover el vault; Android: estado interno en privado y notas en el almacenamiento común con «Acceso a todos los archivos», con SAF como alternativa): [`docs/VAULT_LOCATION_PLAN.md`](VAULT_LOCATION_PLAN.md). Hecho (2026-12, falta probar en dispositivo): estado interno de cada vault fuera de su carpeta, en el almacenamiento privado, y «Mover este Vault a otra carpeta» en PC. Pendiente: selector de carpeta en Android y notas en la raíz del vault.

---

## 2. Correcciones y Nuevas Capacidades Prioritarias (Apartado A — En ejecución)

1. **[x] Restauración de Papelera conservando la subcarpeta original:**
   - Codificar la ruta relativa de la subcarpeta en el archivo de `.app/trash/` al eliminar (`delete_to_trash`) y restaurar la nota en su subcarpeta original (`restore_from_trash`).
2. **[x] Sanitización de consultas FTS5 y soporte Unicode en etiquetas:**
   - Evitar errores de sintaxis SQL en `notes_fts MATCH` cuando el usuario escribe caracteres especiales (`-`, `:`, `"`, `(`, `)`, `#`, etc.).
   - Permitir etiquetas con tildes y `ñ` (`#diseño`, `#matemáticas`) tanto en el buscador lateral como en `CommandPalette` (`Ctrl+K`).
3. **[x] Callouts plegables interactivos (`> [!note]-` y `> [!note]+`):**
   - Soportar colapso/expansión interactivo en `CalloutWidget` haciendo clic en el encabezado sin saltar forzosamente al modo código, y añadir botón para editar el bloque.
4. **[x] Invalidación inmediata de caché de notas incrustadas (`![[Nota]]`):**
   - Limpiar `embedExcerptCache` en cuanto se guarda o modifica cualquier nota, para que las vistas previas incrustadas se actualicen al instante.
5. **[x] Creación automática al hacer clic en un `[[Enlace]]` hacia una nota que no existe:**
   - Si el usuario pulsa sobre `[[Nueva Nota]]` (o `[[Nueva Nota#Sección]]`) y la nota no existe, crearla automáticamente, abrirla y (si incluye `#Sección`) añadir o saltar al encabezado.
6. **[x] Gestión avanzada de archivos y carpetas en el panel de navegación:**
   - **Arrastrar y soltar (Drag & Drop / Touch Drag):** Mover notas de una carpeta a otra (o a la raíz) arrastrándolas con el ratón o con el dedo.
   - **Menú contextual en notas (clic derecho / pulsación larga):** Renombrar nota, Mover de carpeta y Eliminar nota.
   - **Menú del texto de la nota (clic derecho con ratón, `widgets/noteMenu.ts`):** sustituye al del navegador: enlaces, submenús Formato / Párrafo / Insertar, cortar, copiar, pegar, pegar como texto sin formato (quita las marcas de Markdown) y seleccionar todo. En el título y las celdas de tabla ofrece lo que aplica; en modo lectura, copiar y seleccionar todo. La pulsación larga conserva la selección del sistema y Mayús + clic derecho abre el menú del navegador.
   - **Menú contextual en carpetas (clic derecho / pulsación larga):**
     - Renombrar carpeta.
     - Eliminar carpeta (eligiendo entre **conservar el contenido** moviéndolo a la raíz/carpeta padre, o **eliminar todo el contenido** enviándolo a la papelera).
     - Mover carpeta a otro Vault disponible.
7. **[x] Tareas con fecha, recordatorio y vista central (2026-12, publicado en la 0.1.6):**
   - Cada línea `- [ ]` lleva un menú ⋮ al final que abre "Fecha y recordatorio". Se guardan en la propia línea: `📅 AAAA-MM-DD [HH:mm]` (vencimiento, formato de Obsidian Tasks) y `⏰ AAAA-MM-DD HH:mm` (recordatorio, formato de obsidian-reminder); en el editor se ven como chips.
   - Vista **Tareas** en la barra lateral (pestaña en escritorio, selector de vista en móvil, botón en la cinta): tareas del Vault agrupadas por nota, marcar/desmarcar, editar fecha y saltar a la línea. Se construye en el frontend (`src/lib/tasks/`) con `note_list` + `note_read` y relee solo las notas cambiadas.
   - Notificaciones: Android las programa en el sistema (AlarmManager vía `tauri-plugin-notification`); escritorio y web usan temporizadores mientras la app está abierta y muestran al arrancar las perdidas en las últimas 12 h.
   - Arrastrar tareas (mantener pulsado el ⋮) para reordenarlas, tanto en el editor como en la vista Tareas.
   - Probado en Windows y Android: recordatorios, toque/clic en la notificación (también desde el centro de notificaciones de Windows) y arrastrar tareas.
   - Siguiente paso: tareas recurrentes (ver sección 4).
8. **[x] Exportar notas individuales a Markdown, PDF y JPG (2026-12, publicado en la 0.1.8):**
   - Menú ⋮ de la nota o menú contextual del árbol → «Exportar…»: vista previa a pantalla completa con la nota entera renderizada como en el modo lectura y botones MD, PDF y JPG (`src/lib/export/`, plan en [`docs/NOTE_EXPORT_PLAN.md`](NOTE_EXPORT_PLAN.md)).
   - `.md` sin claves `notium_*` y con los adjuntos como `[Archivo adjunto: nombre]`; PDF con la impresión del sistema, en papel blanco con los colores de acento del tema activo (Android vía `PrintManager`); JPG con `modern-screenshot`, partido en varias imágenes si la nota es muy larga.
   - Probado en Windows y Android: los tres formatos se exportan con buena calidad y en Android se guardan en la memoria del dispositivo.
9. **[~] Corrector ortográfico propio (2026-12, fases 1 a 5 de 6, falta probar en dispositivo):**
   - Motor offline bilingüe español + inglés en Rust (`notium-core::proofread`, Hunspell con `spellbook`), compilado a WASM y ejecutado en un Web Worker en escritorio, Android y web. Plan y fases en [`docs/SPELLCHECK_PLAN.md`](SPELLCHECK_PLAN.md).
   - Fase 1: subrayado de faltas en la prosa (salta código, LaTeX, enlaces, etiquetas, tablas y frontmatter), menú con sugerencias, «Añadir al diccionario» e «Ignorar», e interruptor en Ajustes › General. Sustituye al corrector del sistema.
   - Fase 2: reglas de puntuación (espacios, «¿» y «¡» en español, mayúscula tras punto, signos y palabras repetidas, paréntesis sin cerrar, coma antes de «pero»), subrayadas en azul con arreglos y opción de desactivar cada regla.
   - Fase 3: perfil de escritura sincronizado entre dispositivos (diccionario personal, reglas desactivadas y atajos de texto tipo «q» → «que» que se sustituyen al escribir), con la página Ajustes › Corrector. Viaja como op `profile:writing`: hay que actualizar todos los dispositivos y el servidor MCP a la vez.
   - Fase 4: tildes diacríticas (tú/tu, él/el, mí/mi, sí/si, sé/se, más/mas, qué/cómo/dónde en preguntas) y errores comunes (a ver/haber, porqué, hecho/echo, hay/ahí/ay, haya/halla, vaya/valla, dequeísmo y queísmo), subrayados en ámbar con su arreglo.
   - Fase 5: aprendizaje en el dispositivo. Las palabras que ignoras 3 veces pasan al diccionario y las reglas que descartas 5 veces se desactivan, ambas con «Deshacer». Las correcciones que repites se proponen como atajo y las sugerencias se ordenan según tu vocabulario.
   - Idioma por nota, párrafo o selección, como en Word: marca `<!-- lang: en -->` que el editor muestra como etiqueta. Sugerencias y reglas en ese idioma; se aceptan palabras de los dos.
   - Pendiente: probar en PC, Android y web. Más adelante, revisor opcional en una nube propia (fase 6) y, quizá, reglas de patrón de LanguageTool (LGPL).

---

## 3. Mejoras de UX y Arquitectura (Apartado B — Completado)

0. **[x] Abrir archivos `.md` con Notium (2026-12-02, PC y Android):** Notium aparece en "Abrir con" para archivos Markdown. En Windows lo registra el instalador NSIS (`fileAssociations` en `tauri.installer.conf.json`; el exe suelto no se registra) y, si Notium ya está abierto, `tauri-plugin-single-instance` pasa el archivo a la ventana existente (`src-tauri/src/opened_files.rs`). En Android, `MainActivity` acepta `ACTION_VIEW` de `text/markdown` y pasa el archivo por el puente JS. Si el archivo está dentro de un vault conocido se abre ese vault en esa nota. Si no, se edita en su sitio (guardado automático en el original; en PC solo rutas entregadas por el sistema, `opened_file_save`; en Android por el `content://` si el explorador da permiso de escritura, si no en solo lectura) y se ofrece importarlo al vault para tener todas las funciones: en Android con una notificación con acciones "Importar al vault" / "Editar aquí" (`src/lib/openedFileNotice.ts`), en PC (y en Android sin permiso de notificaciones) con una tarjeta en la esquina inferior derecha del editor. Importar el mismo archivo otra vez reabre la copia anterior (`importKey`, por contenido y vault). Atrás en Android o la ✕ cierran el archivo de fuera.
0. **[x] Aviso de nuevas versiones (2026-11-30, PC y Android):** la app consulta la última release de GitHub (diario, semanal, mensual o manual en Ajustes › General, con botón "Buscar ahora") y avisa con una notificación del sistema; al pulsarla abre la release en el navegador (`tauri-plugin-notification` + `tauri-plugin-opener`, que también abre ahora los enlaces externos de las notas). Windows solo muestra notificaciones de apps con acceso directo en el menú Inicio con su AppUserModelID: el instalador NSIS (`npm run build:installer`) lo crea y el exe suelto crea el suyo al arrancar (`src-tauri/src/win_shortcut.rs`). La web no comprueba (siempre está al día). Ajuste "Desplazar títulos largos" para parar el marquee.
0. **[x] Paneles laterales redimensionables (2026-11-28, PC y web):** el panel de archivos y el de enlaces se ensanchan o estrechan arrastrando su borde interior (200–600 px; doble clic vuelve a 280 px). El ancho se recuerda por dispositivo (`localStorage`). En el diseño compacto (móvil o ventana estrecha) no hay tirador y los cajones no cambian.

1. **[x] Reemplazar `window.prompt` y `window.confirm` restantes por modales propios de la UI:**
   - Unificar todos los diálogos de entrada y confirmación bajo el diseño visual de Notium:
     - `createFolder` ahora abre `TreeActionModal` con `{ kind: "create-folder" }` permitiendo crear carpetas y subcarpetas sin alertas nativas.
     - `TrashModal` ahora utiliza tarjetas de confirmación en línea integradas para eliminar notas individuales permanentemente o vaciar la papelera.
2. **[x] Selector nativo de carpetas en PC al abrir un Vault externo (`VaultModal.svelte`):**
   - Comando IPC `vault_pick_folder` respaldado por `rfd::AsyncFileDialog` en entornos de escritorio (cfg'd out para Android) con botón `"Examinar…"` en la interfaz de gestión de Vaults.
3. **[x] Gestión completa de carpetas en el árbol lateral:**
   - Opciones completas en el menú contextual de carpetas: *"Nueva subcarpeta…"*, *"Renombrar carpeta"*, *"Mover a otro Vault…"*, y *"Eliminar carpeta…"* (con elección de conservar o enviar a papelera su contenido).
4. **[x] Botón de "Reconstruir índice" en Ajustes (`SettingsModal.svelte`):**
   - Comando IPC `vault_rebuild_index` expuesto para ejecutar `Index::rebuild` sobre el vault activo y reportar notas escaneadas, actualizadas y adoptadas directamente en la sección de Ajustes.
5. **[x] Icono definitivo de la aplicación (Branding):**
   - Logo oficial `notium-icon.svg` en la raíz del proyecto (sustituye a `Notium.svg`/`Notium.jpg`); también como `public/favicon.svg`.
   - Generación de todos los assets de iconos (Windows `.ico`, PNGs 32 a 512, iOS y mipmaps de Android de alta resolución) mediante la herramienta oficial de Tauri. El icono adaptativo de Android usa solo el glifo sobre fondo `#3B3FE0`.
   - Favicon web enlazado en `index.html`.
6. **[x] Limpieza documental de referencias residuales al antiguo editor `.json`:**
   - Actualización de descripciones de paquetes en `Cargo.toml`, comentarios de resolución de enlaces en `index.rs` y unificación en torno al motor Markdown puro estilo Obsidian.
7. **[x] Modularización del Frontend (`App.svelte` y `markdownEngine.ts`):**
   - Extracción de `SidebarDrawer.svelte`, `RightInspectorPanel.svelte`, `TreeActionModal.svelte`, `LinkRepairModal.svelte` y `src/lib/stores/vault.svelte.ts`, reduciendo `src/App.svelte` de 2418 a `< 800` líneas.
   - Extracción de `caches.ts`, `listWidgets.ts`, `linkAndEmbedWidgets.ts`, `blockWidgets.ts` y `liveDecorations.ts` bajo `src/components/editors/widgets/`, reduciendo `src/components/editors/markdownEngine.ts` de 1667 a `< 650` líneas.
8. **[x] Datos de tema y adopción parcial del estilo Obsidian (`docs/THEME_DATA.md`):**
   - Referencia canónica de design tokens derivada de [`docs/Obsidian_UI_Style_Reference.md`](Obsidian_UI_Style_Reference.md): acento azul (`#76a7f5` / `#0050bf`), paleta neutra (`#1e1e1e`/`#262626`/`#191919`), tipografía Poppins conservada, radio base de `4px` y tokens semánticos nuevos (`--faint`, `--accent-hover`, `--code-bg`/`--code-fg`, `--highlight-bg`, scrollbar y focus).
   - Aplicación de los valores en `src/app.css` (bloques `:root` y `[data-theme="light"]`) junto con scrollbars sutiles y anillo de foco estilo Obsidian.
   - **Corrección (2026-11-16):** la referencia anterior era inexacta. `docs/THEME_DATA.md` se reescribió con los valores reales leídos del `app.css` de Obsidian 1.15.0 (escritorio y móvil): acento morado `#8a5cf5`, rampa de grises real (`#1c1c1c` editor / `#282828` paneles; en móvil oscuro `#000000` / `#1e1e1e`), radios `4/8/12/24px`, tipografía, iconos Lucide y medidas de componentes. Tokens de color y callouts actualizados en `src/app.css`, con overrides móviles. `Obsidian_UI_Style_Reference.md` queda marcado como obsoleto.
   - **[x] CSS de componentes adaptado (2026-11-16):** radios `4/8/12px`, enlaces subrayados con `--accent-text`, encabezados con tamaños/pesos de Obsidian, citas y embeds con borde de acento de `2px`, callouts sin borde con `--callout-color` por tipo y tema, y fondo de ventana Android a juego con el editor. Pendientes menores en "Known gaps" de `docs/THEME_DATA.md`.
   - **[x] Cierre del restilo (2026-11-16):** etiquetas `#tag` como píldoras en el editor, degradado en la barra superior para que el texto no se solape con el título, interruptores con medidas de Obsidian y barras del sistema Android sincronizadas con el tema y con los paneles abiertos (`NotiumAndroid.setSystemBarColor`).
9. **[x] Restilo móvil de Navegación y Backlinks según las referencias de Obsidian:**
   - Paneles móviles a pantalla completa, árbol con filas táctiles más amplias, texto de `17px`, iconografía simplificada y nota activa neutra con forma de píldora (`--panel-2` + `9999px`).
   - Selectores de vista Files/Search/Tags y Backlinks/Conflictos con menús propios, acciones inferiores reorganizadas y accesos rápidos de configuración conservados.
   - Filtro local funcional para Linked mentions, Unlinked mentions y enlaces salientes, conteos reactivos y estados vacíos coherentes con la referencia.
10. **[x] Barra de herramientas configurable estilo Obsidian (2026-11-22):**
   - Catálogo de ~50 comandos (`TOOLBAR_COMMANDS` en `src/components/editors/toolbar.ts`): títulos 1–6, comentario, matemáticas, callout, nota al pie, mover líneas, cursor, tabla, cortar/copiar/pegar, fecha/hora…
   - Panel «Configurar barra de herramientas» (llave inglesa y Ajustes → Barra de herramientas): quitar con X, reordenar arrastrando el asa y añadir desde «Más opciones». Orden guardado por dispositivo en `localStorage`.
   - Editor, motor Markdown y layout desktop sin cambios; reglas móvil documentadas en `docs/THEME_DATA.md`.
10. **[x] Navegación de Ajustes por páginas y animación de hoja inferior:**
    - Nueva portada de Ajustes con buscador funcional, título centrado y filas agrupadas para General, Cloud Sync, Adjuntos, Papelera y Snippets/Guía.
    - Accesos rápidos de sincronización, adjuntos y papelera retirados del footer móvil de navegación; cada herramienta tiene ahora una página propia dentro de Ajustes.
    - `AttachmentsModal` y `TrashModal` admiten modo embebido reutilizando toda su lógica y acciones, con retorno a la portada y apertura de notas conservada.
    - Entrada/salida de Ajustes con deslizamiento vertical (`160px`, `320ms`, `cubicOut`) y fade del overlay, respetando `prefers-reduced-motion`.
10. **[x] Sistema de motion único (M3 Expressive, 2026-12):**
    - Seis tokens en `src/app.css` (`--motion-{spatial,effects}-{fast,default,slow}`) con las curvas bezier publicadas por M3 y un multiplicador global `--motion-speed` (0.8). Espacial para posición/escala/tamaño (puede rebotar); efectos para color, opacidad y forma (nunca rebota).
    - Las animaciones JavaScript leen los mismos tokens con `src/lib/motion.ts` (`motion()`, `exitFade`).
    - Movimiento reducido en un solo bloque: espaciales a 0 ms y fundidos de 100 ms.
    - Menús, selectores de vista y el aviso de archivo abierto animan también al cerrarse.
    - El botón de nueva nota (FAB) usa los mismos tokens, sin la curva extra de rebote y con giro y escala más contenidos.
    - Pendiente: los paneles de escritorio siguen animando `margin`.
11. **[x] Revisión de buenas prácticas frente a la documentación oficial (Tauri 2, Svelte 5, Vite):**
    - **Android reproducible:** `src-tauri/gen/android` (MainActivity, manifiesto, Gradle) ahora está versionado; solo se ignoran `gen/schemas` y los logs de Kotlin. El APK release lo firma Gradle (`signingConfigs.release` + `keystore.properties` sin versionar) en lugar de `apksigner` manual.
    - **Sincronización sin bloqueos:** `run_sync_cycle` ya no retiene el mutex del Vault durante las peticiones HTTP; los ciclos se serializan con un mutex propio y se revalida la raíz del Vault en cada paso local.
    - **Durabilidad:** SQLite en modo WAL con `synchronous=NORMAL` y `busy_timeout`; `atomic_write` hace `fsync` antes del `rename` (la inyección masiva de identidad usa la variante sin `fsync`).
    - **Token de sincronización:** en escritorio se guarda en el almacén de credenciales del sistema (`keyring`) con migración automática desde `sync_config.json`; en móvil se conserva el archivo dentro del sandbox de la app.
    - **IPC binario:** adjuntos mediante `tauri::ipc::Response` / cuerpo crudo de `Request`; los bundles de copia usan base64 (se siguen importando los bundles antiguos con arrays numéricos).
    - **Configuración:** `vite.config.ts` según la guía de Tauri (`envPrefix`, `target` por plataforma, `minify`/`sourcemap` según `TAURI_ENV_DEBUG`), `verbatimModuleSyntax`, sin `vitePreprocess`, perfil release con `lto`/`codegen-units = 1`/`strip`, y `tauri-plugin-log` en lugar de `eprintln!`.
    - **Frontend:** mapa tipado de comandos en `src/lib/ipc/commands.ts` (`call(...)`) para todas las invocaciones IPC, atributos de evento de Svelte 5 en `<svelte:window>`, `lib/stores/vault.svelte.ts` movido a `lib/vault/tree.ts` y suscripción a eventos antes de inicializar el Vault.
    - **Herramientas:** ESLint + Prettier (`npm run lint`, `npm run format`, `npm run verify`), `cargo fmt` y `cargo clippy` sin avisos.
    - **Worker de sincronización:** `AUTH_TOKEN` obligatorio (falla cerrado), comparación en tiempo constante, `compatibility_date` actualizado; el cliente exige `https://` salvo en `localhost`.
    - **Pendiente (seguimiento, ver sección 4):** sustituir el puente `addJavascriptInterface` de exportación en Android por `tauri-plugin-dialog` + `tauri-plugin-fs`, y dividir `src/app.css` en estilos por componente.
12. **[x] Navegación "atrás" de Android por capas (2026-11-16):**
    - El botón/gesto atrás ya no cierra la app: cierra la capa superior (menús, modales, página de Ajustes → portada → cierre, paneles de Archivos/Backlinks y, por último, la nota abierta). Solo sin nada abierto sale de la app.
    - Pila de manejadores en `src/lib/backStack.ts`; `MainActivity` desactiva el manejo de historial de Wry y delega en `window.__notiumHandleBack()`.
13. **[x] Diseño responsive unificado (2026-11-16):**
    - Un único interruptor de layout (`is-compact` en `<html>`, `src/lib/layout.svelte.ts`) sustituye la mezcla de detección por user-agent en el marcado y `@media (max-width: 767px)` en el CSS, que se descuadraba en móvil apaisado, tablets y ventanas estrechas de PC.
    - UI compacta en móvil/tablet a cualquier tamaño y en ventanas de PC < 768px; paneles como hojas laterales (`min(84vw, 420px)`) en pantallas anchas; ajustes para pantallas bajas y de 320px.
    - Vista previa en navegador con backend simulado solo en desarrollo (`src/dev/mockBackend.ts`, `npm run dev`, `?mobile`).

---

## 4. Pendiente (después de la 0.1.9)

### 4.1 Nueva función: tareas recurrentes (prioridad alta — pedida por Arturo)
- **Qué:** una tarea puede repetirse cada día, cada semana, cada mes o cada año, o con un intervalo propio (cada 2 días, cada semana el lunes y el jueves, días laborables, el día 15 de cada mes…).
- **Formato en el archivo (propuesta):** la regla va en la propia línea, como el resto de metadatos, con el signo de Obsidian Tasks para que siga siendo compatible: `- [ ] Pagar el alquiler 🔁 every month on the 1st 📅 2027-01-01 ⏰ 2027-01-01 09:00`. En la UI se muestra traducida («Cada mes, el día 1») y como chip, igual que la fecha y el recordatorio.
- **Al completarla:** se marca como hecha (con `✅ AAAA-MM-DD`) y justo encima se crea la siguiente repetición con la fecha y el recordatorio movidos según la regla, igual que hace Obsidian Tasks. Así queda historial y se sincroniza como texto normal.
- **UI:** campo «Repetir» en la hoja «Fecha y recordatorio» (Nunca, Cada día, Días laborables, Cada semana, Cada mes, Cada año, Personalizado…). La vista Tareas muestra el icono 🔁 y solo la próxima repetición pendiente.
- **Recordatorios:** al crear la siguiente repetición se programa su recordatorio (AlarmManager en Android, temporizadores en escritorio y web) y se cancela el de la tarea completada.
- **A decidir antes de implementar:** si la siguiente fecha se calcula desde la fecha prevista o desde el día en que se completa (Obsidian Tasks permite `when done`), y qué pasa si se completa una repetición atrasada varias veces.
- Código previsto: `src/lib/tasks/taskMeta.ts` (parsear y escribir `🔁`), nuevo `src/lib/tasks/recurrence.ts` con tests en `tools/`.

### 4.2 Seguridad del sync (orden recomendado)
1. Excluir el token de sincronización de la copia de seguridad automática de Android (`android:allowBackup` / `dataExtractionRules`; hoy está en `.app/sync_config.json` y entra en el backup de Google).
2. TLS poscuántico en las apps: cambiar el proveedor de `rustls` de `ring` a `aws-lc-rs` para negociar `X25519MLKEM768` (el borde de Cloudflare ya lo ofrece).
3. Tokens por usuario, propiedad de cada vault y cuotas en el Worker (hoy hay un único `AUTH_TOKEN` compartido para todos los `vault_id`).
4. Guardar el token en el Android Keystore.
5. Cifrado de extremo a extremo opcional por vault (Argon2id, XChaCha20-Poly1305, clave del vault envuelta, código de recuperación y hashes con clave). El merge ya se hace en el cliente, así que cabe sin rehacer el sync. Pensado para ofrecer Notium a otros usuarios.

### 4.3 Funciones de la Fase 2
- Vista de grafo (Fase 2, punto 2).
- Búsqueda semántica y asistente con Gemini (Fase 2, punto 1).

### 4.4 Deuda técnica
- Android: sustituir el puente `addJavascriptInterface` (`NotiumAndroid`) de exportación y guardado por `tauri-plugin-dialog` + `tauri-plugin-fs`, y editar en vivo sobre carpetas SAF (`SafVaultProvider`, Fase 2, punto 3).
- Dividir `src/app.css` (unas 6900 líneas) en estilos por componente.
- Los paneles de escritorio siguen animando `margin` en lugar de usar los tokens de motion con `transform`.
