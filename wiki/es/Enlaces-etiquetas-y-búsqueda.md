[English](Links-Tags-and-Search) | **Español**

# Enlaces, etiquetas y búsqueda

## Wikilinks

| Sintaxis | Enlaza a |
|---|---|
| `[[Nota]]` | otra nota, por su título |
| `[[Nota#Encabezado]]` | una sección de otra nota |
| `[[#Encabezado]]` | una sección de la nota actual |
| `![[Nota]]` | incrusta la nota en vivo (transclusión) |
| `![[Nota#Encabezado]]` | incrusta solo esa sección |
| `![[imagen.png]]` | muestra un adjunto |

Al escribir `[[`, `[[#` o `[[Nota#` se abre el autocompletado de notas y secciones. Haz clic en un enlace para abrirlo.

Los enlaces Markdown normales como `[texto](https://example.com)` también funcionan y se abren en el navegador.

Las direcciones pegadas tal cual (`https://…`, `www.…`, `mailto:…` o de apps como `spotify:…`) se ven como enlaces: un clic o toque las abre, y con clic derecho o pulsación larga puedes abrirlas, copiarlas o editarlas. Si pegas una dirección con texto seleccionado, ese texto pasa a ser el enlace.

## Panel de backlinks

El panel derecho muestra, para la nota abierta:

- **Backlinks:** notas que enlazan a esta.
- **Enlaces salientes:** notas a las que enlaza esta.
- **Enlaces sin resolver:** enlaces a notas que aún no existen, con un botón **+ Crear nota**.

## Renombrar

Al renombrar una nota a la que enlazan otras, Notium ofrece actualizar los `[[enlaces]]` en todos los archivos automáticamente.

## Etiquetas

Escribe `#etiqueta` en cualquier parte de una nota (fuera de corchetes). Se admiten etiquetas anidadas como `#proyecto/notium` y con tildes como `#diseño`. La pestaña **Tags** de la barra lateral las lista todas.

## Búsqueda

- `Ctrl+K` abre la paleta rápida para saltar a cualquier nota por su título.
- La pestaña **Búsqueda** busca en el texto de todas las notas (SQLite FTS5) y puede filtrar por etiqueta.

Si la búsqueda parece desactualizada, usa **Ajustes → General → Reconstruir índice**.
