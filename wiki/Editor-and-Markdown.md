**English** | [Español](Editor-y-Markdown)

# Editor and Markdown

Notium's editor is built on CodeMirror 6 and follows the Obsidian flavour of Markdown.

## View modes

| Mode | What it does |
|---|---|
| **Live Preview** (default) | Formatting renders as you type; the raw syntax appears only around the cursor. |
| **Source** | Raw Markdown. Turn it on in **Settings → General → Plain Markdown source**. |
| **Reading** | Read-only rendered view. Toggle it from the ribbon or the note menu. |

## Formatting

| Result | Syntax |
|---|---|
| **Bold** | `**text**` |
| *Italic* | `*text*` |
| ~~Strikethrough~~ | `~~text~~` |
| Highlight | `==text==` |
| `Code` | `` `code` `` |
| Heading | `# H1` … `###### H6` |
| Task | `- [ ] todo` / `- [x] done` (click to tick) |
| Quote | `> text` |

The **formatting toolbar** (desktop and mobile) inserts all of these plus tables, links, embeds, tags and attachments. Choose and reorder its buttons in **Settings → Toolbar**.

## Tables

Tables fill the editor width and wrap cell text. They stay rendered while you edit: click a cell to edit it in place. The toolbar adds or deletes rows and columns. The pencil button (bottom right) shows the Markdown source.

## Code blocks

Fenced code blocks get syntax highlighting, a language label and a **Copy** button.

````markdown
```rust
fn main() { println!("Hello"); }
```
````

## Callouts

```markdown
> [!tip] Optional title
> Content of the callout.
```

Types: `note`, `info`, `tip`/`hint`, `important`, `success`/`check`, `warning`/`caution`, `danger`/`error`/`bug`, `question`/`faq`, `example`, `quote`.

Add `-` (collapsed) or `+` (expanded) after the type to make it foldable: `> [!note]- Click to open`.

## Math (LaTeX)

Rendered with KaTeX. Inline: `$E = mc^2$`. Block:

```markdown
$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$
```

A ` ```math ` code block works too.

## Diagrams (Mermaid)

````markdown
```mermaid
flowchart LR
  A[Idea] --> B[Note] --> C[Link]
```
````

Formulas and diagrams open full screen with zoom, and have **Copy code** and **Export PNG** buttons.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl+K` / `Cmd+K` | Quick palette: search and switch notes |
| `[[` | Link autocomplete |
| `#` | Tag autocomplete |
| `Tab` / `Shift+Tab` | Indent / outdent lists, or leave a `[text](url)` link |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Esc` | Close menus and dialogs |

The full reference is in **Settings → Snippets and Guide**.
