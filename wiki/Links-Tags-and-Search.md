**English** | [Español](Enlaces-etiquetas-y-búsqueda)

# Links, Tags and Search

## Wikilinks

| Syntax | Links to |
|---|---|
| `[[Note]]` | another note, by title |
| `[[Note#Heading]]` | a section of another note |
| `[[#Heading]]` | a section of the current note |
| `![[Note]]` | embeds the note live (transclusion) |
| `![[Note#Heading]]` | embeds just that section |
| `![[image.png]]` | shows an attachment |

Typing `[[`, `[[#` or `[[Note#` opens autocomplete for notes and sections. Click a link to open it.

Standard Markdown links like `[text](https://example.com)` work too and open in your browser.

Plain addresses (`https://…`, `www.…`, `mailto:…` or app ones like `spotify:…`) show as links: click or tap to open them, right-click or long-press to open, copy or edit them. Pasting an address over selected text turns that text into the link.

## Backlinks panel

The right panel shows, for the open note:

- **Backlinks:** notes that link here.
- **Outgoing links:** notes this note links to.
- **Unresolved links:** links to notes that don't exist yet, with a **+ Create note** button.

## Renaming

When you rename a note that other notes link to, Notium offers to update the `[[links]]` in every file automatically.

## Tags

Write `#tag` anywhere in a note (outside brackets). Nested tags like `#project/notium` and accented tags like `#diseño` are supported. The **Tags** tab in the sidebar lists them all.

## Search

- `Ctrl+K` opens the quick palette to jump to any note by title.
- The **Search** tab does full-text search across all notes (SQLite FTS5) and can filter by tag.

If search ever looks out of date, use **Settings → General → Rebuild index**.
