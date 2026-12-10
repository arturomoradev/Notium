# Exportar notas individuales: PDF, Markdown y JPG (estudio de viabilidad)

Estado (10-12-2026): `.md`, vista de lectura, PDF y JPG implementados; falta probarlos en Android y Windows.

## 0. Lo implementado

- **Entrada:** menú ⋮ de la nota y menú contextual del árbol → «📤 Exportar…». Abre una vista previa a pantalla
  completa (`src/lib/export/exportView.ts`) con los botones MD, PDF y JPG y un botón de tema claro/oscuro.
- **Vista de lectura:** es el propio editor en modo lectura (un segundo CodeMirror de solo lectura), con el modo
  "impresión" de CodeMirror fijado para que pinte la nota entera y no solo lo visible. Así tablas con fórmulas,
  LaTeX, Mermaid, callouts, tareas e imágenes salen igual que en pantalla. Se ocultan los controles de edición y el
  frontmatter. Espera a fuentes, imágenes y diagramas antes de exportar.
- **.md:** los adjuntos (imágenes o archivos) se sustituyen por `[Archivo adjunto: foto.png]` (decisión de Arturo).
- **PDF:** siempre en papel blanco. Desde el tema oscuro sale con texto oscuro y los colores del editor del tema oscuro (títulos, negritas, enlaces, etiquetas…) oscurecidos hasta un contraste 4,5:1 (`printColors.ts`). Web y Windows: `window.print()` (WebView2 lo soporta sin permisos) con CSS de impresión
  que deja solo la nota; tablas, fórmulas, diagramas e imágenes no se parten entre páginas. Android:
  `NotiumAndroid.printDocument` abre la pantalla de impresión del sistema (Guardar como PDF).
- **JPG:** `modern-screenshot` (~14 KB gz, se carga solo al usarlo), escala 2 cuando cabe. Notas muy largas se
  bajan a escala 1 y, si aun así pasan de 16 384 px, se guardan en varias imágenes cortando entre líneas.
- Probado en Chromium (escritorio y móvil emulado): nota completa de 147 líneas, PDF claro con saltos de página
  correctos y JPG de 1600×10052 px; corte en dos JPG con una nota de ~23 000 px.


## 1. Conclusión

Los tres formatos son viables en Android, Windows (Tauri/WebView2) y web, pero no cuestan lo mismo:

| Formato | Dificultad | Dependencias nuevas | Fidelidad |
| --- | --- | --- | --- |
| `.md` | Baja (prototipo hecho) | Ninguna (opcional `fflate` ~9 KB gz para `.zip`) | Exacta: es el propio texto |
| PDF | Media | Ninguna en JS; código nativo pequeño en Android | Alta y vectorial (texto seleccionable) usando la impresión del sistema |
| JPG | Media | `modern-screenshot` (~20 KB gz) o similar | Alta, pero hay que vigilar fuentes, imágenes y tamaño de lienzo |

La pieza cara no es guardar el archivo, sino **renderizar la nota completa fuera del editor**. Hoy la vista
previa vive dentro de CodeMirror (decoraciones y widgets) y CodeMirror solo pinta lo que está en pantalla, además de mostrar
Markdown crudo en la línea del cursor. PDF y JPG necesitan una "vista de lectura" estática de la nota entera.
Esa vista se hace una vez y sirve a los dos formatos (y a un futuro modo lectura o compartir).

Recomendación: **Fase 1 `.md` → Fase 2 vista de lectura → Fase 3 PDF → Fase 4 JPG.**

## 2. Lo que ya existe y se reutiliza

- Guardado en Android: `MainActivity.kt` expone `NotiumAndroid.saveJsonDocument` y `saveImageDocument` (diálogo
  "Guardar en" del sistema, SAF) y devuelve el resultado con el evento `notium:android-export-result`.
  El prototipo añade `saveDocument(nombre, mime, base64)`, que sirve para cualquier tipo.
- Guardado en Windows y Chrome/Edge: `showSaveFilePicker` (diálogo "Guardar como" de Windows en WebView2).
- Otros navegadores: descarga con `<a download>`.
- Renderizado: `renderLatexToHtml` (KaTeX), `renderMermaid`, `MarkdownTableWidget` (con fórmulas de tabla),
  `CalloutWidget`, `CodeBlockWidget`, `AttachmentWidget` (lee bytes con `readAttachment`) y `blockViewer.ts`,
  que ya exporta PNG de diagramas y fórmulas.

Todo esto ya está unificado en `src/lib/export/saveFile.ts` (`saveExportedFile`).

## 3. Markdown (`.md`)

**Qué se exporta:** el texto de la nota con tres cambios (`src/lib/export/portableMarkdown.ts`):

1. Se quitan las claves propias de Notium del frontmatter (`notium_id`, `notium_kind`…). Las del usuario
   (`tags`, etc.) se quedan tal cual; si el bloque queda vacío, se borra.
2. Los adjuntos `![[attachments/x.png]]` pasan a Markdown estándar. Para las imágenes hay tres opciones:

   | Opción | Ventaja | Inconveniente |
   | --- | --- | --- |
   | **A. Incrustadas en base64** (`data:`) — *prototipo* | Un solo archivo que funciona sin conexión en Obsidian, VS Code, Typora | Archivo grande (+33 %); GitHub no muestra `data:` |
   | **B. Enlace relativo** (`attachments/x.png`) | Archivo pequeño | Las imágenes se rompen si no se copian aparte |
   | **C. `.zip`** con `nota.md` + `attachments/` | Lo más portable y limpio | Añade `fflate` (~9 KB gz) y el usuario tiene que descomprimir |

   **Decidido (10-12-2026):** ninguna de las tres; los adjuntos se sustituyen por el texto `[Archivo adjunto: nombre]`.
3. Wikilinks `[[Nota]]` y notas incrustadas `![[Nota]]` se dejan igual (Obsidian y la mayoría de apps de notas los
   entienden). Opción futura: convertirlos en texto plano o en enlaces `Nota.md`.

El código (bloques ``` y `en línea`) nunca se toca. Las fórmulas de tabla (`=SUM(...)`) y LaTeX se exportan como
texto, igual que están en el archivo; es lo correcto para `.md`.

**Por plataforma:** igual en las tres; solo cambia el guardado (puente Android / "Guardar como" / descarga).

**Prototipo (esta rama):** menú contextual de la nota en el árbol → "📤 Exportar como Markdown (.md)".
Guarda antes la nota si está abierta con cambios. Tests en `tools/note-export.test.mjs` (`npm run test:export`).

Por probar en dispositivo: en Android algunos proveedores de documentos no conocen `text/markdown` y podrían
añadir `.txt`; si pasa, usar `text/plain` con nombre `.md` o `application/octet-stream`.

## 4. Vista de lectura estática (base de PDF y JPG)

Un componente `NoteRenderView` que convierte la nota completa en HTML con el mismo aspecto que el editor:

- Recorrer las líneas con la misma lógica que `liveDecorations.ts` (encabezados, listas, tareas con 📅/⏰, citas,
  callouts, tablas, código, LaTeX `$…$`/`$$…$$`/```` ```math ````, Mermaid, imágenes, incrustaciones de notas).
- Reutilizar los widgets llamando a sus funciones de render en lugar de a `toDOM(view)`. Hay que extraer de cada
  widget una función `renderX(...)` que no dependa de `EditorView` (refactor pequeño y mecánico).
- Esperar a que todo esté listo antes de exportar: imágenes decodificadas (`img.decode()`), Mermaid resuelto,
  fuentes cargadas (`document.fonts.ready`).
- Tema: exportar con el tema claro por defecto (lo esperable en un PDF) y opción "usar tema actual"; los colores
  del editor ya son variables CSS, así que basta con aplicar la clase del tema al contenedor.
- Las fórmulas autocalculadas y las de tabla se ven con su resultado, igual que en pantalla.

Coste estimado: el mayor de todo el proyecto (unos días). Alternativa descartada: forzar a CodeMirror a pintar
toda la nota en un editor oculto. CodeMirror no permite desactivar la virtualización de forma fiable y además
dejaría a la vista el Markdown de la línea del cursor.

## 5. PDF

Recomendación: **imprimir la vista de lectura con el motor del sistema** ("Guardar como PDF"). Da un PDF vectorial,
con texto seleccionable y buscable, con saltos de página correctos y sin librerías nuevas.

- CSS `@media print`: ocultar la app y mostrar solo `NoteRenderView`; `break-inside: avoid` en tablas, fórmulas,
  imágenes y callouts; márgenes con `@page`.
- **Web:** `window.print()` → diálogo del navegador → "Guardar como PDF".
- **Windows (Tauri):** Tauri 2 enlaza `window.print()` con la impresión del webview (falta añadir el permiso
  `core:webview:allow-print` en `capabilities/default.json`). Abre el diálogo de Windows con "Microsoft Print to PDF".
  Mejora opcional: WebView2 tiene `PrintToPdf` (`ICoreWebView2_7`), que guarda el PDF directamente en una ruta sin diálogo
  de impresión; se llamaría desde Rust con `with_webview` + `webview2-com` y el "Guardar como" de `rfd`.
- **Android:** el WebView no implementa `window.print()`. Hay que añadir al puente `printNote(nombreTrabajo)`, que
  llame a `PrintManager.print(nombre, webView.createPrintDocumentAdapter(nombre), atributos)`. Android muestra su
  pantalla de impresión con "Guardar como PDF". Son unas 15 líneas de Kotlin.

Descartado: `jsPDF` + `html2canvas` (~150 KB gz o más, PDF rasterizado, sin texto seleccionable, peor con KaTeX).
Alternativa si se quiere PDF sin pasar por el diálogo de impresión en todas partes: `pdfmake` u otra librería que
dibuje el PDF a mano (pesada y habría que reimplementar todo el render); no compensa.

## 6. JPG

Recomendación: **pintar la vista de lectura en un `<canvas>`** con `modern-screenshot` (`domToJpeg`), que copia
estilos, incrusta fuentes e imágenes y usa SVG `foreignObject`. Es la opción más fiel con KaTeX y Mermaid
(SVG). Alternativas: `html-to-image` (parecida, menos mantenida) o `@zumer/snapdom` (rápida, más grande);
`html2canvas` reimplementa CSS y falla con KaTeX.

- Ancho fijo (p. ej. 800 px CSS) y escala 2 para nitidez; fondo opaco con el color del tema (JPG no tiene
  transparencia); calidad 0,92.
- **Límite de tamaño:** los lienzos tienen máximo (en Chrome/WebView unos 16 384–32 767 px por lado y menos memoria
  en móviles). Notas largas: bajar la escala automáticamente y, si aun así no cabe, partir en varias imágenes
  (`nota-1.jpg`, `nota-2.jpg`…) o sugerir PDF.
- Imágenes: las de adjuntos ya son `blob:` locales y se incrustan bien; las externas (`https://`) pueden fallar
  por CORS y quedarían en blanco. Se avisa o se sustituyen por un marcador.
- **Por plataforma:** el mismo código en las tres; Android guarda con `saveDocument(…, "image/jpeg", …)`.
  Opción futura en Android: compartir (Intent `ACTION_SEND`) además de guardar, útil para enviar la nota por chat.

Peso: ~20 KB gz cargados solo al exportar (import dinámico, como Mermaid).

## 7. Interfaz

- Un único "Exportar…" en el menú de la nota (árbol y menú ⋮ del editor) que abre una hoja con PDF, Markdown y
  JPG; en Markdown, el selector de imágenes (incrustadas / zip / enlaces); en PDF y JPG, tema claro o actual.
- Escritorio: atajo opcional `Ctrl+Shift+E`.

## 8. Fases

1. **Markdown** (prototipo hecho): probar en Android, Windows y web; decidir A/B/C para imágenes; mover la
   entrada al menú ⋮ del editor y añadir la hoja "Exportar…". ~0,5 días.
2. **Vista de lectura** `NoteRenderView`: extraer funciones de render de los widgets, componer la nota entera,
   esperar a que cargue todo, temas. ~2–3 días.
3. **PDF**: CSS de impresión + `window.print()` (web, Windows con el permiso) + `printNote` en Android. ~1 día.
   Opcional: `PrintToPdf` directo en Windows. ~0,5 días.
4. **JPG**: `modern-screenshot`, límite de lienzo y división en partes, aviso de imágenes externas. ~1 día.
5. Extras: `.zip` con adjuntos, compartir en Android, exportar una carpeta entera.

## 9. Seguridad

Exportar no envía nada a la red; los archivos se generan en el dispositivo. El `.md` quita `notium_id` y demás
claves internas. Ninguna fase necesita claves ni tokens.
