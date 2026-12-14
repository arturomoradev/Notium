# Plan: búsqueda semántica y asistente con Gemini (`docs/SEMANTIC_SEARCH_PLAN.md`)

> Estado: **propuesta, sin implementar** (2026-12-12). Corresponde a la Fase 2, punto 1 de [`ROADMAP_AND_BACKLOG.md`](ROADMAP_AND_BACKLOG.md). Hay decisiones abiertas al final; el plan sigue la opción recomendada en cada una.

## 1. Objetivo

1. **Búsqueda por significado:** escribir «cuánto pagué de luz en verano» y encontrar la nota «Facturas 2026 → Iberdrola julio» aunque no comparta palabras. Se combina con la búsqueda actual (FTS5), no la sustituye.
2. **Asistente:** hacer preguntas sobre las notas («¿qué dije de la reunión con el gestor?») y recibir una respuesta corta con citas que abren la nota en la sección exacta.
3. **Privado por defecto:** nada sale del dispositivo hasta que el usuario lo activa, pone su propia clave y acepta qué se envía.

## 2. Lo que ya existe (comprobado en el código)

- `index.db` (`.app/index.db`, local por dispositivo, no se sincroniza) tiene la tabla `chunks` con un id determinista BLAKE3 por bloque (`crates/notium-core/src/hash.rs::chunk_id`), `heading_path` y `content_hash`. Se rellena en cada reindexado (`index.rs`, ~línea 750).
- Los chunks actuales son **por bloque** (párrafo, título, lista, código, tabla). Son demasiado pequeños para embeddings: un párrafo de una línea no da contexto. Hay que agruparlos (ver §4.2).
- Búsqueda actual: `Index::search` → FTS5 `notes_fts` con `bm25`, límite 500, filtro por etiqueta y formato. La UI es `src/components/search/CommandPalette.svelte`.
- HTTP en Rust: `ureq` 2 + rustls (el mismo cliente que usa el sync, `src-tauri/src/sync.rs`).
- Secretos: escritorio guarda el token de sync con `keyring` (`sync.rs::os_store`). En Android el token sigue en un archivo dentro del sandbox (ver `notium-security-e2ee`); para la clave de Gemini no vale eso.
- La web no tiene `index.db` (usa `notium-core` en WASM + IndexedDB).

## 3. Proveedor y modelos (documentación vigente, diciembre 2026)

| Uso | Modelo | Precio de pago | Nivel gratuito |
|---|---|---|---|
| Embeddings | `gemini-embedding-2` (estable, 8192 tokens de entrada, 128–3072 dimensiones, recomendadas 768/1536/3072) | 0,20 $ / 1M tokens (0,10 $ con Batch API) | Sí, pero **Google usa los datos para mejorar sus productos** |
| Respuestas del asistente | `gemini-2.5-flash-lite` por defecto (0,10 $ entrada / 0,40 $ salida por 1M); opción `gemini-3.6-flash` para más calidad | — | Igual: gratis = datos usados para entrenar |

Fuentes: [modelo Gemini Embedding 2](https://ai.google.dev/gemini-api/docs/models/gemini-embedding-2), [guía de embeddings](https://ai.google.dev/gemini-api/docs/embeddings), [precios](https://aistudio.google.com/docs/pricing). Comprobar de nuevo antes de implementar: los ids de modelo cambian a menudo.

Detalles de `gemini-embedding-2` que afectan al diseño:
- **No admite `task_type`.** La tarea va en el propio texto: consultas como `task: search result | query: {texto}` y documentos como `title: {título} | text: {contenido}` (`title: none` si no hay).
- Con 768 dimensiones los vectores ya vienen normalizados (no hace falta normalizar a mano).
- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents` con cabecera `x-goog-api-key`. **Nunca** la clave en la URL (`?key=`), para que no acabe en logs.

El modelo de embeddings va detrás de un trait `EmbeddingProvider` para poder añadir más tarde un modelo local (ver decisión D1) sin tocar el resto.

## 4. Diseño

### 4.1 Dónde vive el índice: local por dispositivo

Tabla nueva en `index.db` (no en `sync.db`, no se sincroniza):

```sql
CREATE TABLE IF NOT EXISTS passage_embeddings (
  passage_id   TEXT PRIMARY KEY,   -- blake3(note_id, heading_path, texto)
  note_id      TEXT NOT NULL,
  heading_path TEXT NOT NULL,
  text_hash    TEXT NOT NULL,      -- para saber si hay que reenviar
  model        TEXT NOT NULL,      -- "gemini-embedding-2@768"
  vector       BLOB NOT NULL       -- 768 × f16 = 1,5 KB
);
CREATE INDEX IF NOT EXISTS idx_pe_note ON passage_embeddings(note_id);
```

- **Por qué local y no sincronizado:** el índice es derivado (como FTS5), sincronizarlo añadiría vectores al servidor (que filtran información sobre el contenido) y conflictos sin valor. El coste de que cada dispositivo calcule el suyo es de céntimos (§6).
- **Por qué no `sqlite-vec`:** compilar una extensión nativa para Android añade riesgo. Con búsqueda por fuerza bruta en Rust, 20 000 pasajes × 768 dimensiones son ~15 M multiplicaciones, unos milisegundos. Si un vault crece mucho más, se revisa.
- f16 en el BLOB (crate `half`) deja 20 000 pasajes en ~30 MB; se cargan en memoria al abrir la búsqueda semántica, no al arrancar.

### 4.2 Pasajes (qué se embebe)

Se agrupan los `chunks` existentes por sección (`heading_path`) hasta ~1 500 caracteres, partiendo secciones largas con un solapamiento de un párrafo. Cada pasaje lleva delante el título de la nota y la ruta de títulos, para que «julio» sepa que está dentro de «Facturas 2026». Se omiten: bloques de código largos, imágenes, el frontmatter y las claves `notium_*`.

### 4.3 Cuándo se envía

- **Al activar:** indexado inicial en segundo plano, en lotes de hasta 100 pasajes por petición, con barra de progreso en Ajustes, cancelable, y reanudable (lo ya enviado queda guardado).
- **Después:** tras guardar una nota se marca como pendiente; un temporizador con 30 s de calma vuelve a enviar **solo los pasajes cuyo `text_hash` cambió**. Escribir en una nota no envía nada en cada pulsación.
- **En Android**, solo con la app abierta (nada de trabajos en segundo plano) y, por defecto, solo con Wi-Fi para el indexado inicial.
- Errores 429/5xx: reintento con espera exponencial; sin conexión, la cola espera.

### 4.4 Búsqueda híbrida

1. FTS5 como hoy (top 50) + vector (top 50 pasajes por coseno).
2. Fusión con Reciprocal Rank Fusion (k = 60), agrupando por nota y quedándose el mejor pasaje como fragmento.
3. En la paleta de búsqueda: un interruptor «Por significado» (o prefijo `?`) y, en cada resultado, el fragmento y la sección. Al pulsarlo se abre la nota en ese título.
4. **Sin conexión:** la consulta también necesita un embedding (una llamada corta). Sin red se usa solo FTS5 y se avisa con un chip «Sin conexión: búsqueda por palabras». Se guarda en caché el embedding de las últimas 50 consultas.

### 4.5 Asistente (preguntas sobre las notas)

- Panel lateral (escritorio) u hoja (móvil) «Preguntar a tus notas».
- Flujo: búsqueda híbrida → los 8 mejores pasajes (máx. ~6 000 tokens) → `generateContent` con instrucciones de responder solo con lo que hay en los pasajes, en el idioma de la interfaz, y citar como `[1]`, `[2]`.
- Las citas se convierten en enlaces `note://<note_id>#<sección>` que abren la nota. Si no hay pasajes relevantes responde «No lo encuentro en tus notas» sin llamar al modelo.
- **Antes de enviar se muestra qué notas van a salir** (lista plegable «Se enviarán fragmentos de: …»). Sin historial guardado en la primera versión; la conversación se pierde al cerrar.

### 4.6 Clave de API (cada usuario pone la suya)

- Nunca en el repo, en el build ni en `settings.json`. La pone cada usuario en **Ajustes → IA**, con enlace a Google AI Studio para crearla.
- **Escritorio:** `keyring` (mismo módulo que el token de sync, cuenta `gemini-api-key`).
- **Android:** clave AES-GCM no exportable en el **Android Keystore** (Kotlin, en `MainActivity` o un plugin pequeño) que cifra la clave de API; el texto cifrado se guarda en el almacenamiento privado y se excluye de la copia de seguridad (`dataExtractionRules` / `fullBackupContent`). Esto sirve también para el token de sync (paso 4 del plan de seguridad).
- La clave solo la lee Rust; el frontend nunca la recibe de vuelta (Ajustes muestra «••••1234» y un botón «Probar»). Las llamadas a Gemini se hacen desde Rust con `ureq`, no desde el WebView.
- **Web:** fuera de la primera versión. Guardar la clave en el navegador (localStorage) es mucho más débil; si se hace, solo en memoria de la sesión.

### 4.7 Opt-in y qué se envía

- Desactivado por defecto. Al activarlo, una pantalla explica: qué se envía (texto de las notas en fragmentos), a quién (Google, Gemini API), que **con una clave del nivel gratuito Google puede usar ese texto para mejorar sus productos** y con facturación activada no, y el coste estimado del vault actual (tokens contados en local).
- Exclusiones (decisión D2): las notas con `notium_ai: false` en el frontmatter, la etiqueta `#privado` o dentro de carpetas marcadas como excluidas no se envían nunca, ni en el indexado ni en el asistente. El menú ⋮ de la nota tiene «Excluir de la IA».
- Desactivar la función borra `passage_embeddings` y la clave guardada (con confirmación).
- Por vault: activar la IA en un vault no la activa en otro.

## 5. Cambios por capa

| Capa | Cambio |
|---|---|
| `notium-core` | `semantic/passages.rs` (agrupar chunks), `semantic/store.rs` (tabla, f16, top-k), RRF en `index.rs`. Sin red: todo testeable. |
| `src-tauri` | `ai/gemini.rs` (cliente `ureq`, lotes, reintentos), `ai/secret.rs` (keyring / puente Keystore), comandos `ai_status`, `ai_set_key`, `ai_test_key`, `ai_enable`, `ai_disable`, `ai_reindex`, `semantic_search`, `ai_ask`. Recordar las tres listas de permisos de comandos de Tauri. |
| Android | Puente Keystore en Kotlin, reglas de backup. |
| Frontend | Ajustes → IA, interruptor en `CommandPalette`, panel «Preguntar», i18n es/en. |
| Tests | Pasajes deterministas, top-k y RRF en core; cliente Gemini con servidor falso (nunca llamadas reales en CI); la clave nunca aparece en logs ni en errores. |

## 6. Coste estimado

Un vault de 2 000 notas con ~500 palabras cada una ≈ 1,3 M tokens.
- Indexado inicial: ~0,26 $ por dispositivo (0,13 $ con Batch API). Después, céntimos al mes.
- Cada búsqueda: una consulta de ~20 tokens, despreciable.
- Cada pregunta al asistente con Flash-Lite: ~6 000 tokens de entrada + 300 de salida ≈ 0,0007 $ (unas 1 400 preguntas por dólar).
- Con el nivel gratuito no cuesta nada, a cambio de que Google pueda usar el texto (ver D3).

## 7. Fases de implementación

1. **Core sin red:** pasajes, tabla, top-k, RRF, tests.
2. **Clave y Ajustes → IA:** keyring/Keystore, pantalla de opt-in, botón «Probar clave».
3. **Indexado + búsqueda por significado** en la paleta (escritorio y Android).
4. **Asistente** con citas.
5. (Opcional) Proveedor local de embeddings, web.

## 8. Seguridad (checklist antes de publicar en el repo público)

- `git grep -nE 'AIza[0-9A-Za-z_-]{35}'` vacío (formato de las claves de Google) y ningún `.env` versionado.
- La clave no aparece en logs (`tauri-plugin-log`), mensajes de error ni en la URL.
- Tests con servidor falso; ninguna clave real en CI.

## 9. Decisiones abiertas

- **D1 – Gemini o modelo local.** Recomendado: Gemini con opt-in, detrás de un trait para poder añadir uno local después. Un modelo local (p. ej. multilingual-e5-small en ONNX) es privado y funciona sin red, pero añade ~120 MB a la app, va lento en móviles modestos y no da asistente.
- **D2 – Qué notas se envían.** Recomendado: todas salvo las excluidas (frontmatter, `#privado`, carpetas). Alternativa: solo carpetas que el usuario elija.
- **D3 – Nivel gratuito.** Recomendado: permitirlo pero avisando claramente en el opt-in de que Google usa esos datos; para uso propio con notas personales, recomendar una clave con facturación.
