import { lang } from "./index.ts";

type Snippet = { title: string; desc: string; code: string };
type Shortcut = { keys: string; desc: string };

// Long, example-heavy content for Settings → Snippets, kept whole per language rather than
// split into dictionary keys.
const content = {
  es: {
    shortcuts: [
      { keys: "Ctrl + K / Cmd + K", desc: "Abrir paleta rápida para buscar y cambiar de nota" },
      { keys: "[[", desc: "Abrir autocompletado para enlazar otra nota" },
      { keys: "[[#", desc: "Autocompletar enlace a una sección (# Encabezado) de la nota actual" },
      { keys: "[[Nota#", desc: "Autocompletar enlace a una sección específica de otra nota" },
      { keys: "![[Nota]]", desc: "Incrustar vista previa en vivo de otra nota o imagen adjunta" },
      { keys: "#etiqueta", desc: "Autocompletar e indexar una etiqueta en la nota" },
      {
        keys: "Tab / Shift + Tab",
        desc: "Indentar / desindentar listas o salir de un enlace [texto](url)",
      },
      { keys: "Ctrl + Z / Ctrl + Y", desc: "Deshacer / Rehacer cambios en el editor" },
      { keys: "Esc", desc: "Cerrar menús de autocompletado o ventanas modales" },
      { keys: "Deslizar → (Móvil)", desc: "Abrir panel izquierdo de Archivos, Búsqueda y Tags" },
      { keys: "Deslizar ← (Móvil)", desc: "Abrir panel derecho de Backlinks y Conflictos" },
    ],
    callouts: [
      {
        title: "Nota ([!note])",
        desc: "Apuntes generales o contexto adicional.",
        code: "> [!note] Título de la nota\n> Contenido del callout.",
      },
      {
        title: "Información ([!info])",
        desc: "Datos objetivos, referencias o estado.",
        code: "> [!info] Información\n> Detalle informativo importante.",
      },
      {
        title: "Consejo / Sugerencia ([!tip] / [!hint])",
        desc: "Trucos, recomendaciones o buenas prácticas.",
        code: "> [!tip] Consejo útil\n> Usa [[#Sección]] para saltar a un encabezado.",
      },
      {
        title: "Importante ([!important])",
        desc: "Puntos clave o requisitos esenciales.",
        code: "> [!important] Punto clave\n> No olvides revisar esta sección.",
      },
      {
        title: "Éxito / Verificado ([!success] / [!check])",
        desc: "Confirmación de pasos completados.",
        code: "> [!success] Completado\n> La validación pasó sin errores.",
      },
      {
        title: "Advertencia ([!warning] / [!caution])",
        desc: "Precauciones o avisos importantes.",
        code: "> [!warning] Atención\n> Verifica los datos antes de continuar.",
      },
      {
        title: "Peligro / Error ([!danger] / [!error] / [!bug])",
        desc: "Acciones irreversibles o errores críticos.",
        code: "> [!danger] Acción irreversible\n> Esta operación no se puede deshacer.",
      },
      {
        title: "Pregunta / FAQ ([!question] / [!faq])",
        desc: "Dudas frecuentes o preguntas de investigación.",
        code: "> [!question] ¿Cómo enlazo una sección?\n> Escribe [[#Nombre del encabezado]].",
      },
      {
        title: "Ejemplo ([!example])",
        desc: "Casos prácticos o muestras de uso.",
        code: "> [!example] Caso práctico\n> Ejemplo aplicado paso a paso.",
      },
      {
        title: "Cita ([!quote])",
        desc: "Citas textuales o referencias bibliográficas.",
        code: "> [!quote] Cita destacada\n> «El conocimiento conectado multiplica su valor.»",
      },
      {
        title: "Callout Plegable ([!note]-)",
        desc: "Añade '-' tras el corchete para poder contraer/expandir el bloque.",
        code: "> [!note]- Pulsa para desplegar\n> Contenido oculto inicialmente.",
      },
      {
        title: "Enlaces a Notas y Secciones (Wikilinks)",
        desc: "Conecta notas completas, secciones internas o secciones de otras notas.",
        code: "[[Nombre de Nota]]\n[[Nombre de Nota|Texto personalizado]]\n[[#Encabezado en esta nota]]\n[[Otra Nota#Encabezado en otra nota]]",
      },
      {
        title: "Incrustación / Transclusión (![[...]])",
        desc: "Muestra el contenido de otra nota (o sección) dentro de la nota actual.",
        code: "![[Otra Nota]]\n![[Otra Nota#Sección Específica]]",
      },
      {
        title: "Matemáticas LaTeX ($...$ y $$...$$)",
        desc: "Fórmulas matemáticas en línea o en bloque.",
        code: "Inline: $E = mc^2$ y $\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$\n\n$$\n\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}\n$$",
      },
      {
        title: "Diagramas Mermaid (Flowchart y Secuencia)",
        desc: "Genera diagramas vectoriales SVG directamente desde código.",
        code: '```mermaid\nflowchart LR\n  A["Idea"] --> B["Nota en Notium"]\n  B --> C["Conocimiento Conectado"]\n```',
      },
    ],
    markdown: [
      {
        title: "Encabezados (H1 – H6)",
        desc: "Estructuran el documento y crean secciones enlazables mediante [[#Título]].",
        code: "# Encabezado 1\n## Encabezado 2\n### Encabezado 3\n#### Encabezado 4",
      },
      {
        title: "Énfasis y Estilos en Línea",
        desc: "Negrita, cursiva, tachado, resaltado y código inline.",
        code: "**Texto en negrita**\n*Texto en cursiva*\n~~Texto tachado~~\n==Texto resaltado==\n`código en línea`",
      },
      {
        title: "Listas de Viñetas y Numeradas",
        desc: "Usa '-', '*' o números seguidos de punto. Usa Tab para anidar.",
        code: "- Elemento uno\n  - Subelemento\n1. Primer paso\n2. Segundo paso",
      },
      {
        title: "Listas de Tareas (Checklists)",
        desc: "Casillas interactivas que puedes marcar con un clic.",
        code: "- [ ] Tarea pendiente\n- [x] Tarea completada",
      },
      {
        title: "Tablas Markdown",
        desc: "Se transforman automáticamente en tablas estilizadas.",
        code: "| Columna A | Columna B | Columna C |\n| --- | --- | --- |\n| Dato 1 | Dato 2 | Dato 3 |",
      },
      {
        title: "Bloques de Código",
        desc: "Triple comilla invertida seguida del nombre del lenguaje.",
        code: '```typescript\nconst app = "Notium";\nconsole.log(app);\n```',
      },
      {
        title: "Citas, Enlaces Externos y Separadores",
        desc: "Citas con '>', enlaces web y líneas horizontales con '---'.",
        code: "> Cita en bloque\n\n[Sitio web](https://example.com)\n\n---",
      },
      {
        title: "Etiquetas (#tags)",
        desc: "Escribe # seguido de una palabra (fuera de corchetes) para etiquetar la nota.",
        code: "#proyecto #universidad/calculo #importante",
      },
    ],
  },
  en: {
    shortcuts: [
      { keys: "Ctrl + K / Cmd + K", desc: "Open the quick palette to search and switch notes" },
      { keys: "[[", desc: "Open autocomplete to link another note" },
      { keys: "[[#", desc: "Autocomplete a link to a section (# Heading) of the current note" },
      { keys: "[[Note#", desc: "Autocomplete a link to a specific section of another note" },
      { keys: "![[Note]]", desc: "Embed a live preview of another note or an attached image" },
      { keys: "#tag", desc: "Autocomplete and index a tag in the note" },
      {
        keys: "Tab / Shift + Tab",
        desc: "Indent / outdent lists, or leave a [text](url) link",
      },
      { keys: "Ctrl + Z / Ctrl + Y", desc: "Undo / Redo changes in the editor" },
      { keys: "Esc", desc: "Close autocomplete menus or dialogs" },
      { keys: "Swipe → (Mobile)", desc: "Open the left panel: Files, Search and Tags" },
      { keys: "Swipe ← (Mobile)", desc: "Open the right panel: Backlinks and Conflicts" },
    ],
    callouts: [
      {
        title: "Note ([!note])",
        desc: "General notes or extra context.",
        code: "> [!note] Note title\n> Callout content.",
      },
      {
        title: "Info ([!info])",
        desc: "Facts, references or status.",
        code: "> [!info] Information\n> Important informative detail.",
      },
      {
        title: "Tip / Hint ([!tip] / [!hint])",
        desc: "Tricks, recommendations or good practices.",
        code: "> [!tip] Useful tip\n> Use [[#Section]] to jump to a heading.",
      },
      {
        title: "Important ([!important])",
        desc: "Key points or essential requirements.",
        code: "> [!important] Key point\n> Don't forget to review this section.",
      },
      {
        title: "Success / Check ([!success] / [!check])",
        desc: "Confirmation that steps are done.",
        code: "> [!success] Done\n> Validation passed without errors.",
      },
      {
        title: "Warning ([!warning] / [!caution])",
        desc: "Precautions or important notices.",
        code: "> [!warning] Attention\n> Check the data before continuing.",
      },
      {
        title: "Danger / Error ([!danger] / [!error] / [!bug])",
        desc: "Irreversible actions or critical errors.",
        code: "> [!danger] Irreversible action\n> This operation cannot be undone.",
      },
      {
        title: "Question / FAQ ([!question] / [!faq])",
        desc: "Frequent doubts or research questions.",
        code: "> [!question] How do I link a section?\n> Type [[#Heading name]].",
      },
      {
        title: "Example ([!example])",
        desc: "Practical cases or usage samples.",
        code: "> [!example] Practical case\n> Example applied step by step.",
      },
      {
        title: "Quote ([!quote])",
        desc: "Verbatim quotes or bibliographic references.",
        code: "> [!quote] Highlighted quote\n> “Connected knowledge multiplies its value.”",
      },
      {
        title: "Foldable callout ([!note]-)",
        desc: "Add '-' after the bracket to collapse/expand the block.",
        code: "> [!note]- Click to expand\n> Hidden content at first.",
      },
      {
        title: "Links to notes and sections (Wikilinks)",
        desc: "Connect whole notes, sections of this note or sections of other notes.",
        code: "[[Note name]]\n[[Note name|Custom text]]\n[[#Heading in this note]]\n[[Other note#Heading in another note]]",
      },
      {
        title: "Embedding / Transclusion (![[...]])",
        desc: "Shows the content of another note (or section) inside the current note.",
        code: "![[Other note]]\n![[Other note#Specific section]]",
      },
      {
        title: "LaTeX math ($...$ and $$...$$)",
        desc: "Inline or block math formulas.",
        code: "Inline: $E = mc^2$ and $\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$\n\n$$\n\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}\n$$",
      },
      {
        title: "Mermaid diagrams (Flowchart and Sequence)",
        desc: "Generates SVG vector diagrams straight from code.",
        code: '```mermaid\nflowchart LR\n  A["Idea"] --> B["Note in Notium"]\n  B --> C["Connected knowledge"]\n```',
      },
    ],
    markdown: [
      {
        title: "Headings (H1 – H6)",
        desc: "Structure the document and create sections you can link with [[#Title]].",
        code: "# Heading 1\n## Heading 2\n### Heading 3\n#### Heading 4",
      },
      {
        title: "Emphasis and inline styles",
        desc: "Bold, italic, strikethrough, highlight and inline code.",
        code: "**Bold text**\n*Italic text*\n~~Strikethrough text~~\n==Highlighted text==\n`inline code`",
      },
      {
        title: "Bulleted and numbered lists",
        desc: "Use '-', '*' or numbers followed by a dot. Use Tab to nest.",
        code: "- Item one\n  - Sub-item\n1. First step\n2. Second step",
      },
      {
        title: "Task lists (Checklists)",
        desc: "Interactive checkboxes you can tick with a click.",
        code: "- [ ] Pending task\n- [x] Completed task",
      },
      {
        title: "Markdown tables",
        desc: "Automatically turned into styled tables.",
        code: "| Column A | Column B | Column C |\n| --- | --- | --- |\n| Data 1 | Data 2 | Data 3 |",
      },
      {
        title: "Code blocks",
        desc: "Three backticks followed by the language name.",
        code: '```typescript\nconst app = "Notium";\nconsole.log(app);\n```',
      },
      {
        title: "Quotes, external links and separators",
        desc: "Quotes with '>', web links and horizontal rules with '---'.",
        code: "> Block quote\n\n[Website](https://example.com)\n\n---",
      },
      {
        title: "Tags (#tags)",
        desc: "Type # followed by a word (outside brackets) to tag the note.",
        code: "#project #university/calculus #important",
      },
    ],
  },
} satisfies Record<string, { shortcuts: Shortcut[]; callouts: Snippet[]; markdown: Snippet[] }>;

export const snippets = content[lang];
