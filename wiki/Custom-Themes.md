**English** | [Español](Temas-personalizados)

# Custom Themes

Notium lets you restyle the editor and the app with your own files. You load them from **Settings → Editor colours → Load styles from a file**. This page explains exactly what those files must look like so Notium reads them correctly.

There are two kinds of file, and you can use both at once:

| File | What it changes | How it's checked |
| --- | --- | --- |
| `.json` | Colours of up to 17 elements (background, text, headings, bold, links…), separately for the dark and light modes. | Strict: unknown keys and badly written colours are skipped. |
| `.css` | Anything: sizes, fonts, spacing, borders, other colours. | Not checked: the stylesheet is applied as it is. |

Notium decides which kind it is **by the file extension**: a name ending in `.css` (any case) is treated as CSS; anything else is read as JSON.

## The JSON colour file

### The 17 colour keys

These are the only keys Notium recognises. Each one matches a row in **Settings → Editor colours**.

| Key | What it colours | Also changes the app? |
| --- | --- | --- |
| `bg` | Editor background | Yes: the app background, and the panels, borders, pills and code blocks are derived from it |
| `text` | Editor text | Yes: the app text, plus the muted and faint greys derived from it |
| `h1` … `h6` | Headings 1 to 6 | No |
| `bold` | `**bold**` text | No |
| `italic` | `*italic*` text | No |
| `strike` | `~~strikethrough~~` text | No |
| `highlight` | Background of `==highlighted==` text | No |
| `code` | `` `inline code` `` text | No |
| `link` | Links and the accent colour | Yes: accent, buttons, caret (text cursor), selection and focus ring |
| `tag` | `#tag` text | No |
| `quote` | Left border of `> quotes` | No |
| `marker` | List bullets and numbers | No |

Keys are case-sensitive: `h1` works, `H1` doesn't.

### Valid colour values

A value must be a **string with `#` followed by exactly six hexadecimal digits**: `#rrggbb`. Upper or lower case doesn't matter.

| Value | Accepted? |
| --- | --- |
| `"#e06c75"`, `"#E06C75"` | Yes |
| `"#fff"` (three digits) | No |
| `"#e06c75cc"` (with transparency) | No |
| `"rgb(224, 108, 117)"`, `"hsl(…)"` | No |
| `"red"`, `"transparent"` | No |
| `"e06c75"` (no `#`) | No |

A rejected value is skipped silently: the rest of the file still loads. If you need transparency or a named colour, use a CSS file instead (see below).

> **Tip for `highlight`:** it's painted behind the text, so pick a solid colour close to your background (the built-in themes use something like `#3e4451` on dark and `#e5e5e6` on light). A bright colour makes highlighted text hard to read.

### Two shapes: one mode or both

**1. Flat: colours for the mode you're looking at.** The colours go to the theme that's on screen right now (dark or light, as set in **Settings → General → Theme**).

```json
{
  "h1": "#e06c75",
  "bold": "#e5c07b",
  "link": "#61afef"
}
```

**2. Per mode: colours for dark and light at once.** Put the colours inside a `dark` object, a `light` object, or both. This is the recommended shape for a theme you want to share, because it works the same whichever mode is active.

```json
{
  "dark":  { "h1": "#e06c75", "link": "#61afef" },
  "light": { "h1": "#e45649", "link": "#4078f2" }
}
```

How Notium tells them apart: **if the top level has a `dark` or a `light` key, the file is read as per mode.** In that case any other key at the top level is ignored. So don't mix the two shapes:

```json
{
  "dark": { "h1": "#e06c75" },
  "bold": "#e5c07b"
}
```

Here `bold` is ignored, because the file is treated as per mode and `bold` isn't inside `dark` or `light`.

You can include just one of the two modes (only `dark`, for instance); the other mode is left as it was.

### Every key is optional

You don't have to define all 17. Any key you leave out keeps the app's own colour for that element, so a file with only `h1` and `h2` is perfectly valid.

### Loading merges, it doesn't replace

Loading a JSON file **adds its colours on top of the ones you already have**. A key that's not in the file keeps its current value, even if that value came from an earlier file or theme.

If you want the file to be the only thing applied, press **Settings → Editor colours → Reset everything → Reset** first, then load it. (Reset also removes the custom CSS.)

### Other fields are ignored

Notium only reads the colour keys above. A `name`, `author`, `version` or `$schema` field won't cause an error; it's simply skipped. That means you can add a field like `"name": "My theme"` for your own reference, but the theme name in Notium is the one you type when you save it (see [Save it as a theme](#save-it-as-a-theme)).

### Messages you may see

| Message | Meaning |
| --- | --- |
| **N colours imported.** | The file loaded. N counts the different keys accepted, so `h1` in both `dark` and `light` counts once. |
| **The file isn't valid JSON.** | A syntax error: usually a trailing comma, a missing quote, single quotes instead of double, or comments (`//` aren't allowed in JSON). Nothing was changed. |
| **The JSON has no recognised colours (#rrggbb).** | The JSON is valid but not one value was accepted: check key names, the `#rrggbb` format, and that per-mode colours are inside `dark` / `light`. Nothing was changed. |

The top level of the file must be an object `{ … }`. A file that's just an array, a number or text won't load.

## The CSS file

A `.css` file is applied **as it is**, as an extra stylesheet loaded after Notium's own styles, so your rules win when the specificity is the same. It's not validated: a mistake in it just means that rule has no effect.

- Only **one** CSS file is active at a time. Loading another one replaces it.
- The active file's name appears under **Load styles from a file** ("Active CSS: …"). **Remove CSS** turns it off.
- The CSS applies to **both** modes. To target one, prefix your selectors with `:root[data-theme="dark"]` or `:root[data-theme="light"]`.

### What you can target

**Variables set by the JSON colours.** You can set them from CSS too, which lets you use values JSON doesn't accept (transparency, `rgb()`, named colours):

`--ed-bg`, `--ed-text`, `--ed-h1` … `--ed-h6`, `--ed-bold`, `--ed-italic`, `--ed-strike`, `--ed-highlight`, `--ed-code`, `--ed-link`, `--ed-tag`, `--ed-quote`, `--ed-marker`.

**The app palette.** The main variables are `--bg`, `--panel`, `--panel-2`, `--border`, `--text`, `--muted`, `--faint`, `--accent`, `--accent-text`, `--caret`, `--selection-bg`, `--code-bg`, `--code-fg`, `--highlight-bg`, `--font-ui`, `--font-mono`, and the code block syntax colours `--syn-keyword`, `--syn-string`, `--syn-number`, `--syn-comment`, `--syn-function`, `--syn-type`, `--syn-property`, `--syn-tag`, `--syn-punct`.

**Editor elements.** Useful classes in Live Preview:

| Class | Element |
| --- | --- |
| `.cm-h1` … `.cm-h6` | Headings |
| `.cm-bold`, `.cm-italic`, `.cm-strike` | Bold, italic, strikethrough |
| `.cm-highlight` | `==highlight==` |
| `.cm-inline-code` | Inline code |
| `.cm-tag` | `#tag` |
| `.cm-rendered-link`, `.cm-wiki-link` | Links and wikilinks |
| `.cm-bullet-marker`, `.cm-number-marker` | List bullets and numbers |
| `.cm-blockquote` | Quotes |
| `.cm-hr` | Horizontal rule |
| `.cm-rendered-table` | Tables |
| `.editor-engine .cm-content` | The whole note text area |

### Specificity: use `:root[data-theme="…"]` for variables

When a JSON colour is set for `bg`, `text` or `link`, Notium writes the app variables on `:root[data-theme="dark"]` / `:root[data-theme="light"]`. Notium's own light palette uses that selector too. A plain `:root { --bg: … }` in your CSS is **less specific** and will lose. Write it like this instead:

```css
:root[data-theme="dark"]  { --bg: #1e1e2e; }
:root[data-theme="light"] { --bg: #eff1f5; }
```

### Example CSS

```css
/* Bigger, serif headings in both modes */
.cm-h1, .cm-h2, .cm-h3 {
  font-family: Georgia, "Times New Roman", serif;
}
.cm-h1 { font-size: 2em; }

/* A semi-transparent highlight, which JSON can't express */
:root[data-theme="dark"]  { --ed-highlight: rgba(249, 226, 175, 0.25); }
:root[data-theme="light"] { --ed-highlight: rgba(223, 142, 29, 0.25); }

/* Thicker quote border */
.cm-blockquote { border-left-width: 4px; }
```

## A complete example

This is a full theme in both modes, with every key defined. Save it as `catppuccin.json`:

```json
{
  "dark": {
    "bg": "#1e1e2e",
    "text": "#cdd6f4",
    "h1": "#f38ba8",
    "h2": "#fab387",
    "h3": "#f9e2af",
    "h4": "#a6e3a1",
    "h5": "#89b4fa",
    "h6": "#cba6f7",
    "bold": "#fab387",
    "italic": "#f5c2e7",
    "strike": "#6c7086",
    "highlight": "#45475a",
    "code": "#a6e3a1",
    "link": "#89b4fa",
    "tag": "#94e2d5",
    "quote": "#6c7086",
    "marker": "#7f849c"
  },
  "light": {
    "bg": "#eff1f5",
    "text": "#4c4f69",
    "h1": "#d20f39",
    "h2": "#fe640b",
    "h3": "#df8e1d",
    "h4": "#40a02b",
    "h5": "#1e66f5",
    "h6": "#8839ef",
    "bold": "#fe640b",
    "italic": "#ea76cb",
    "strike": "#9ca0b0",
    "highlight": "#ccd0da",
    "code": "#40a02b",
    "link": "#1e66f5",
    "tag": "#179299",
    "quote": "#9ca0b0",
    "marker": "#8c8fa1"
  }
}
```

Loading it shows **17 colours imported.** Switch between dark and light in **Settings → General → Theme** to see both halves.

## Save it as a theme

Loading a file only changes the colours you're using now; it doesn't add anything to the **Saved themes** list. To keep it:

1. Load the `.json` (and the `.css`, if you have one).
2. Under **Save the current colours as a theme**, type a name and press **Save**.

A saved theme stores the colours of **both** modes **and** the active CSS. Picking it in **Saved themes** later restores all of that in one go.

- Using the name of an existing saved theme updates it.
- The names of the built-in themes (**Notium original**, **One Dark**, **Dracula**) are reserved, in any case.
- The list shows **Custom** whenever what's applied doesn't exactly match a saved theme (for example, after you tweak one colour).

## Good to know

- **Per device.** Colours, CSS and saved themes are stored on the device (in the browser, for the [[Web App]]). They're not part of your vault and don't sync. To use a theme on another device, copy the `.json` / `.css` file there and load it.
- **Mermaid diagrams and code blocks** keep their own palettes; change the `--syn-*` variables in CSS for code highlighting.
- **Check your contrast.** Notium doesn't check that text is readable on your background. Test both modes before sharing a theme.
- **Back to normal:** pick **Notium original** in **Saved themes**, or use **Reset everything**.

See also: [[Settings]].
