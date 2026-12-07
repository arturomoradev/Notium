[English](Custom-Themes) | **Español**

# Temas personalizados

Notium te deja cambiar el aspecto del editor y de la app con tus propios archivos. Se cargan desde **Ajustes → Colores del editor → Cargar estilos desde archivo**. Esta página explica exactamente cómo tienen que ser esos archivos para que Notium los lea bien.

Hay dos tipos de archivo, y puedes usar los dos a la vez:

| Archivo | Qué cambia | Cómo se comprueba |
| --- | --- | --- |
| `.json` | Los colores de hasta 17 elementos (fondo, texto, encabezados, negrita, enlaces…), por separado para el modo oscuro y el claro. | Estricto: las claves desconocidas y los colores mal escritos se descartan. |
| `.css` | Cualquier cosa: tamaños, fuentes, espaciado, bordes, otros colores. | No se comprueba: la hoja de estilos se aplica tal cual. |

Notium decide de qué tipo es **por la extensión del archivo**: un nombre que termina en `.css` (en mayúsculas o minúsculas) se trata como CSS; cualquier otro se lee como JSON.

## El archivo de colores JSON

### Las 17 claves de color

Son las únicas claves que Notium reconoce. Cada una corresponde a una fila de **Ajustes → Colores del editor**.

| Clave | Qué colorea | ¿Cambia también la app? |
| --- | --- | --- |
| `bg` | Fondo del editor | Sí: el fondo de la app, y de él salen los paneles, bordes, píldoras y bloques de código |
| `text` | Texto del editor | Sí: el texto de la app, y los grises atenuados que salen de él |
| `h1` … `h6` | Encabezados 1 a 6 | No |
| `bold` | Texto en `**negrita**` | No |
| `italic` | Texto en `*cursiva*` | No |
| `strike` | Texto `~~tachado~~` | No |
| `highlight` | Fondo del texto `==resaltado==` | No |
| `code` | Texto de `` `código en línea` `` | No |
| `link` | Enlaces y color de acento | Sí: acento, botones, cursor de texto, selección y borde de foco |
| `tag` | Texto de las `#etiquetas` | No |
| `quote` | Borde izquierdo de las `> citas` | No |
| `marker` | Viñetas y números de las listas | No |

Las claves distinguen mayúsculas: `h1` funciona, `H1` no.

### Valores de color válidos

Un valor tiene que ser **un texto con `#` seguido de exactamente seis dígitos hexadecimales**: `#rrggbb`. Da igual mayúsculas o minúsculas.

| Valor | ¿Se acepta? |
| --- | --- |
| `"#e06c75"`, `"#E06C75"` | Sí |
| `"#fff"` (tres dígitos) | No |
| `"#e06c75cc"` (con transparencia) | No |
| `"rgb(224, 108, 117)"`, `"hsl(…)"` | No |
| `"red"`, `"transparent"` | No |
| `"e06c75"` (sin `#`) | No |

Un valor rechazado se descarta sin avisar: el resto del archivo se carga igual. Si necesitas transparencia o un color por nombre, usa un archivo CSS (ver más abajo).

> **Consejo para `highlight`:** se pinta detrás del texto, así que elige un color sólido parecido a tu fondo (los temas incluidos usan algo como `#3e4451` en oscuro y `#e5e5e6` en claro). Un color muy vivo hace que el texto resaltado cueste de leer.

### Dos formas: un modo o los dos

**1. Plano: colores para el modo que estás viendo.** Los colores van al tema que está en pantalla en ese momento (oscuro o claro, según **Ajustes → General → Tema visual**).

```json
{
  "h1": "#e06c75",
  "bold": "#e5c07b",
  "link": "#61afef"
}
```

**2. Por modo: colores para oscuro y claro a la vez.** Pon los colores dentro de un objeto `dark`, uno `light`, o los dos. Es la forma recomendada para un tema que quieras compartir, porque funciona igual sea cual sea el modo activo.

```json
{
  "dark":  { "h1": "#e06c75", "link": "#61afef" },
  "light": { "h1": "#e45649", "link": "#4078f2" }
}
```

Cómo los distingue Notium: **si el nivel superior tiene una clave `dark` o `light`, el archivo se lee por modo.** En ese caso cualquier otra clave del nivel superior se ignora. Así que no mezcles las dos formas:

```json
{
  "dark": { "h1": "#e06c75" },
  "bold": "#e5c07b"
}
```

Aquí `bold` se ignora, porque el archivo se trata como por modo y `bold` no está dentro de `dark` ni de `light`.

Puedes incluir solo uno de los dos modos (solo `dark`, por ejemplo); el otro se queda como estaba.

### Todas las claves son opcionales

No hace falta definir las 17. Cualquier clave que no pongas mantiene el color propio de la app para ese elemento, así que un archivo con solo `h1` y `h2` es perfectamente válido.

### Cargar combina, no sustituye

Cargar un JSON **añade sus colores encima de los que ya tienes**. Una clave que no está en el archivo conserva su valor actual, aunque venga de un archivo o tema anterior.

Si quieres que solo se aplique ese archivo, pulsa antes **Ajustes → Colores del editor → Restablecer todo → Restablecer** y luego cárgalo. (Restablecer también quita el CSS personalizado.)

### Los demás campos se ignoran

Notium solo lee las claves de color de arriba. Un campo `name`, `author`, `version` o `$schema` no da error; simplemente se salta. Puedes añadir algo como `"name": "Mi tema"` como referencia para ti, pero el nombre del tema en Notium es el que escribes al guardarlo (ver [Guardarlo como tema](#guardarlo-como-tema)).

### Mensajes que puedes ver

| Mensaje | Qué significa |
| --- | --- |
| **N colores importados.** | El archivo se ha cargado. N cuenta las claves distintas aceptadas, así que `h1` en `dark` y en `light` cuenta una vez. |
| **El archivo no es un JSON válido.** | Un error de sintaxis: casi siempre una coma al final, una comilla que falta, comillas simples en vez de dobles, o comentarios (`//` no se permite en JSON). No se ha cambiado nada. |
| **El JSON no tiene colores reconocidos (#rrggbb).** | El JSON es válido pero no se ha aceptado ningún valor: revisa los nombres de las claves, el formato `#rrggbb`, y que los colores por modo estén dentro de `dark` / `light`. No se ha cambiado nada. |

El nivel superior del archivo tiene que ser un objeto `{ … }`. Un archivo que sea solo una lista, un número o un texto no se carga.

## El archivo CSS

Un archivo `.css` se aplica **tal cual**, como una hoja de estilos extra que se carga después de los estilos de Notium, así que tus reglas ganan cuando la especificidad es la misma. No se valida: si tiene un error, esa regla simplemente no hace efecto.

- Solo hay **un** CSS activo a la vez. Cargar otro lo sustituye.
- El nombre del archivo activo aparece bajo **Cargar estilos desde archivo** («CSS activo: …»). **Quitar CSS** lo desactiva.
- El CSS se aplica a **los dos** modos. Para afectar solo a uno, empieza tus selectores con `:root[data-theme="dark"]` o `:root[data-theme="light"]`.

### Qué puedes modificar

**Las variables que fijan los colores del JSON.** También puedes ponerlas desde CSS, y así usar valores que el JSON no acepta (transparencia, `rgb()`, colores por nombre):

`--ed-bg`, `--ed-text`, `--ed-h1` … `--ed-h6`, `--ed-bold`, `--ed-italic`, `--ed-strike`, `--ed-highlight`, `--ed-code`, `--ed-link`, `--ed-tag`, `--ed-quote`, `--ed-marker`.

**La paleta de la app.** Las variables principales son `--bg`, `--panel`, `--panel-2`, `--border`, `--text`, `--muted`, `--faint`, `--accent`, `--accent-text`, `--caret`, `--selection-bg`, `--code-bg`, `--code-fg`, `--highlight-bg`, `--font-ui`, `--font-mono`, y los colores de sintaxis de los bloques de código `--syn-keyword`, `--syn-string`, `--syn-number`, `--syn-comment`, `--syn-function`, `--syn-type`, `--syn-property`, `--syn-tag`, `--syn-punct`.

**Elementos del editor.** Clases útiles en Live Preview:

| Clase | Elemento |
| --- | --- |
| `.cm-h1` … `.cm-h6` | Encabezados |
| `.cm-bold`, `.cm-italic`, `.cm-strike` | Negrita, cursiva, tachado |
| `.cm-highlight` | `==resaltado==` |
| `.cm-inline-code` | Código en línea |
| `.cm-tag` | `#etiqueta` |
| `.cm-rendered-link`, `.cm-wiki-link` | Enlaces y wikilinks |
| `.cm-bullet-marker`, `.cm-number-marker` | Viñetas y números de lista |
| `.cm-blockquote` | Citas |
| `.cm-hr` | Línea horizontal |
| `.cm-rendered-table` | Tablas |
| `.editor-engine .cm-content` | Toda el área de texto de la nota |

### Especificidad: usa `:root[data-theme="…"]` para las variables

Cuando el JSON fija `bg`, `text` o `link`, Notium escribe las variables de la app en `:root[data-theme="dark"]` / `:root[data-theme="light"]`. La paleta clara propia de Notium usa ese mismo selector. Un `:root { --bg: … }` a secas en tu CSS es **menos específico** y pierde. Escríbelo así:

```css
:root[data-theme="dark"]  { --bg: #1e1e2e; }
:root[data-theme="light"] { --bg: #eff1f5; }
```

### CSS de ejemplo

```css
/* Encabezados más grandes y con serifa en los dos modos */
.cm-h1, .cm-h2, .cm-h3 {
  font-family: Georgia, "Times New Roman", serif;
}
.cm-h1 { font-size: 2em; }

/* Un resaltado semitransparente, que el JSON no puede expresar */
:root[data-theme="dark"]  { --ed-highlight: rgba(249, 226, 175, 0.25); }
:root[data-theme="light"] { --ed-highlight: rgba(223, 142, 29, 0.25); }

/* Borde de las citas más grueso */
.cm-blockquote { border-left-width: 4px; }
```

## Un ejemplo completo

Este es un tema completo para los dos modos, con todas las claves. Guárdalo como `catppuccin.json`:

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

Al cargarlo verás **17 colores importados.** Cambia entre oscuro y claro en **Ajustes → General → Tema visual** para ver las dos mitades.

## Guardarlo como tema

Cargar un archivo solo cambia los colores que usas ahora; no añade nada a la lista de **Temas guardados**. Para conservarlo:

1. Carga el `.json` (y el `.css`, si tienes uno).
2. En **Guardar los colores actuales como tema**, escribe un nombre y pulsa **Guardar**.

Un tema guardado conserva los colores de **los dos** modos **y** el CSS activo. Elegirlo después en **Temas guardados** lo restaura todo de una vez.

- Si usas el nombre de un tema guardado que ya existe, lo actualiza.
- Los nombres de los temas incluidos (**Notium original**, **One Dark**, **Dracula**) están reservados, sin importar mayúsculas.
- La lista muestra **Personalizado** cuando lo aplicado no coincide exactamente con ningún tema guardado (por ejemplo, si retocas un color).

## Conviene saber

- **Por dispositivo.** Los colores, el CSS y los temas guardados se guardan en el dispositivo (en el navegador, en la [[Aplicación web]]). No forman parte de tu vault y no se sincronizan. Para usar un tema en otro dispositivo, copia allí el `.json` / `.css` y cárgalo.
- **Los diagramas Mermaid y los bloques de código** mantienen su propia paleta; cambia las variables `--syn-*` en el CSS para el resaltado de código.
- **Revisa el contraste.** Notium no comprueba que el texto se lea bien sobre tu fondo. Prueba los dos modos antes de compartir un tema.
- **Volver a lo normal:** elige **Notium original** en **Temas guardados**, o usa **Restablecer todo**.

Ver también: [[Ajustes]].
