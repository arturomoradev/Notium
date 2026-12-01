[English](Editor-and-Markdown) | **Español**

# Editor y Markdown

El editor de Notium está hecho con CodeMirror 6 y sigue el estilo de Markdown de Obsidian.

## Modos de vista

| Modo | Qué hace |
|---|---|
| **Vista en vivo** (por defecto) | El formato se muestra mientras escribes; la sintaxis solo aparece junto al cursor. |
| **Código** | Markdown sin procesar. Actívalo en **Ajustes → General → Modo código puro en Markdown**. |
| **Solo vista** | Vista de lectura, sin edición. Se cambia desde la barra de acciones o el menú de la nota. |

## Formato

| Resultado | Sintaxis |
|---|---|
| **Negrita** | `**texto**` |
| *Cursiva* | `*texto*` |
| ~~Tachado~~ | `~~texto~~` |
| Resaltado | `==texto==` |
| `Código` | `` `código` `` |
| Encabezado | `# H1` … `###### H6` |
| Tarea | `- [ ] pendiente` / `- [x] hecha` (se marca con un clic) |
| Cita | `> texto` |

La **barra de formato** (escritorio y móvil) inserta todo esto y además tablas, enlaces, incrustaciones, etiquetas y adjuntos. Elige y ordena sus botones en **Ajustes → Barra de herramientas**.

## Tablas

Las tablas ocupan todo el ancho del editor y el texto de las celdas se ajusta. Siguen renderizadas mientras editas: haz clic en una celda para editarla en su sitio. La barra añade o borra filas y columnas. El botón del lápiz (abajo a la derecha) muestra el Markdown.

## Bloques de código

Los bloques de código tienen resaltado de sintaxis, etiqueta del lenguaje y botón **Copiar**.

````markdown
```rust
fn main() { println!("Hola"); }
```
````

## Callouts

```markdown
> [!tip] Título opcional
> Contenido del callout.
```

Tipos: `note`, `info`, `tip`/`hint`, `important`, `success`/`check`, `warning`/`caution`, `danger`/`error`/`bug`, `question`/`faq`, `example`, `quote`.

Añade `-` (plegado) o `+` (desplegado) después del tipo para que se pueda plegar: `> [!note]- Haz clic para abrir`.

## Fórmulas (LaTeX)

Se muestran con KaTeX. En línea: `$E = mc^2$`. En bloque:

```markdown
$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$
```

También vale un bloque ` ```math `.

## Diagramas (Mermaid)

````markdown
```mermaid
flowchart LR
  A[Idea] --> B[Nota] --> C[Enlace]
```
````

Las fórmulas y los diagramas se abren a pantalla completa con zoom y tienen botones de **Copiar código** y **Exportar PNG**.

## Atajos de teclado

| Teclas | Acción |
|---|---|
| `Ctrl+K` / `Cmd+K` | Paleta rápida: buscar y cambiar de nota |
| `[[` | Autocompletar enlaces |
| `#` | Autocompletar etiquetas |
| `Tab` / `Shift+Tab` | Sangrar / quitar sangría en listas, o salir de un enlace `[texto](url)` |
| `Ctrl+Z` / `Ctrl+Y` | Deshacer / rehacer |
| `Esc` | Cerrar menús y ventanas |

La referencia completa está en **Ajustes → Snippets y Guía**.
