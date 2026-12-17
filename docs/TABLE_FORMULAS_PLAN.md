# Fórmulas tipo Excel en tablas: estudio y plan

> Estado: fases 1 a 4 implementadas en la rama `claude/project-thread-l2tuan` (PR #21, sin fusionar).

## 1. Objetivo

Escribir en una celda de una tabla Markdown una fórmula con la nomenclatura de Excel y ver su valor al mostrar la tabla:

```
| Mes     | Ventas   | Gastos | Neto   |
| ------- | -------- | ------ | ------ |
| Enero   | 1.200    | 800    | =B2-C2 |
| Febrero | 1.500,50 | 900    | =B3-C3 |
| Total   | =SUM(B2:B3) | =SUMA(C2:C3) | =SUM(D2:D3) |
```

Se ve como `400`, `600,5`, `2700,5`, `1700`, `1000,5`. Al editar la celda aparece la fórmula.

## 2. Cómo se renderizan hoy las tablas

Hay un único camino de render para todas las plataformas: el editor CodeMirror del frontend, que comparten escritorio (Tauri), Android/iOS (Tauri móvil) y la web (`App.svelte` en `web/`).

| Pieza | Dónde | Qué hace |
|---|---|---|
| Detección | `src/components/editors/widgets/liveDecorations.ts` | Líneas seguidas que empiezan por `\|` se sustituyen por un `MarkdownTableWidget` (también en modo lectura, sin edición). |
| Render | `src/components/editors/widgets/blockWidgets.ts` → `MarkdownTableWidget` | Construye `<table>` con `tableCellRanges()` (respeta `\|`). La fila `\|---\|` no se pinta. Cada celda se edita en su sitio con un `<textarea>` que muestra el Markdown crudo; Tab/Shift+Tab salta de celda. `updateDOM` refresca las celdas sin perder el foco. |
| Operaciones | `markdownEngine.ts` (`editMarkdownTable`) | Insertar/borrar filas y columnas. |
| Rust | `crates/notium-core/src/extract/markdown.rs` | Solo extrae texto para búsqueda e índice. No renderiza. |

No hay exportación a HTML/PDF de notas que pinte tablas por otro camino, así que basta con tocar el widget.

## 3. Dónde vive la fórmula (compatibilidad y sincronización)

| Opción | En el archivo | Otras apps (Obsidian, GitHub) | Sync |
|---|---|---|---|
| **A. Solo la fórmula** (`=SUM(B2:B4)`) | La fórmula | Ven `=SUM(B2:B4)` | Nada nuevo: el valor no se escribe nunca |
| B. Valor + fórmula en comentario (`880,5 <!-- =SUM(D2:D4) -->`) | Ambos | Ven el valor | Cada recálculo reescribe la nota: más escrituras y más riesgo de conflictos; el valor puede quedar obsoleto si se edita fuera |
| C. Fórmulas en un bloque aparte bajo la tabla | Ambos | Ven valores | Igual que B, y además más frágil al mover filas |

**Elegida: A.** Es texto plano normal, la sincronización no cambia (no hay escrituras automáticas, al contrario que el autocálculo LaTeX, que sí escribe el resultado), y en otras apps la fórmula se entiende. Una fase posterior puede añadir «Congelar valores» (opción B a petición) para exportar.

Reglas para no romper notas existentes:

- Es fórmula solo si la celda empieza por un único `=`. `==resaltado==` sigue siendo resaltado.
- Si el texto tras `=` no es una fórmula válida (`= sí`, `=)(`), la celda se muestra tal cual, como antes.
- Ajustes → General → Calcular fórmulas = «Desactivado» también apaga las tablas (se ven las fórmulas crudas).

## 4. Referencias

- Columnas `A`, `B`… `AA`; filas como se ven: **la cabecera es la fila 1**, la primera fila de datos es la 2. La fila `|---|` no cuenta.
- `A1`, `$A$1` (el `$` se acepta y se ignora: no hay copiar/pegar fórmulas aún), minúsculas válidas.
- Rangos `B2:B5`, `A2:C4`.
- Celda vacía = 0 en operaciones; texto en una operación = `#VALUE!`; en un rango, texto y vacíos se ignoran (como Excel).

## 5. Números en las celdas

`parseCellNumber` lee `12`, `-3,5`, `1.234,56 €`, `$1,234.50`, `15 %`, `**42**`. El estilo (coma o punto decimal) se detecta **por tabla**: las celdas no ambiguas votan (`1.500,50` o `3,5` → español; `1,500.50` o `3.5` → inglés; `1.200` no vota). Si nada decide, se usa el idioma de la app. Así una nota en español se calcula bien aunque el sistema esté en inglés. El resultado se muestra con el mismo separador decimal, hasta 10 cifras significativas, sin separador de miles.

En las fórmulas solo `;` separa argumentos (como el Excel español), en cualquier estilo de números; `,` y `.` entre dígitos son siempre decimales: `=A1*1,5`, `=A1*1.5`, `=SUMA(A1; B1)`. `=SUMA(A1,B1)` no es una fórmula válida y, al pasar el ratón, lo explica (cambio de diciembre de 2026, PR 43).

## 6. Fases

### Fase 1 (implementada en esta rama)

- Referencias y rangos, `+ - * / ^`, `%` sufijo, paréntesis, signo unario (`=-2^2` = 4, como Excel).
- `SUM`/`SUMA`, `AVERAGE`/`PROMEDIO`/`AVG`, `MIN`, `MAX`, `COUNT`/`CONTAR`, `COUNTA`/`CONTARA`, y además `ROUND`/`REDONDEAR` y `ABS`.
- Errores de Excel: `#DIV/0!`, `#REF!`, `#VALUE!`, `#NAME?`, `#NUM!` y `#CIRC!` (referencia circular).
- Precisión decimal (`decimal.js`, ya en el proyecto): `=0.1+0.2` da `0,3`.
- UI: valor alineado a la derecha en color de acento; errores en rojo; la fórmula al pasar el ratón (tooltip) y al editar la celda. Cambiar una celda recalcula toda la tabla al momento.

Archivos: `src/components/editors/calc/tableCalc.ts` (motor puro), `blockWidgets.ts` (render y edición de celdas), `tableFormulaAssist.ts` (resaltado y sugerencias), `liveDecorations.ts` (tablas con nombre), `calcExtension.ts` (redibuja al cambiar el ajuste y da las celdas a LaTeX), `markdownFormatting.ts` (operaciones de fila/columna), estilos en `src/app.css`, tests en `tools/table-calc.test.mjs` y `tools/markdown-formatting.test.mjs`.

### Fase 2: formato y comodidad (implementada)

- **El resultado copia el aspecto de sus operandos**: miles agrupados, decimales fijos si el origen los tenía, `€`/`$` delante o detrás, `%` y fechas. En sumas se toma el máximo de decimales y la agrupación si algún operando la tiene (`1.200 €` + `3,50` → `1.203,50 €`). En `*` y `/` un porcentaje cede ante un importe (`=B2*B4` con B4 `21 %` sale en €). El `%` escrito en la fórmula (`=B2*21%`) solo divide entre 100.
- **Columnas completas** `B:B`, `B:D` (también `ventas!B:B`). Dejan fuera la propia celda y las celdas que también suman columnas completas, para que una fila Total y una fila Media no se referencien en círculo.
- **`SUM()` vacío** (y `AVERAGE()`, `MIN()`, `MAX()`, `COUNT()`, `MEDIAN()`, `PRODUCT()`): las celdas de encima en su columna, sin la cabecera.
- **Funciones nuevas** (nombre en inglés o en español): `IF/SI`, `IFERROR/SI.ERROR`, `AND/Y`, `OR/O`, `NOT/NO`, `SUMIF/SUMAR.SI`, `COUNTIF/CONTAR.SI`, `AVERAGEIF/PROMEDIO.SI` (criterios `">10"`, `"<>pagado"`, comodines `*` y `?`), `MEDIAN/MEDIANA`, `PRODUCT/PRODUCTO`, `ROUNDUP/REDONDEAR.MAS`, `ROUNDDOWN/REDONDEAR.MENOS`, `INT/ENTERO`, `MOD/RESIDUO`, `POWER/POTENCIA`, `SQRT/RAIZ`, `CONCAT`.
- **Texto y comparaciones**: `"texto"`, `&`, `=`, `<>`, `<`, `>`, `<=`, `>=`; `VERDADERO/FALSO` (`TRUE/FALSE`).
- **Al editar una celda con fórmula**: las celdas a las que apunta se resaltan con un color por referencia, y al escribir un nombre aparece la lista de funciones (flechas para elegir, Tab o Enter para aceptar, Esc para cerrarla). Vale escribir el nombre en cualquiera de los dos idiomas.
- **Botón Σ** («Tabla: autosuma», se añade desde Configurar barra): escribe `=SUMA(…)` con los números de encima, o los de la izquierda si arriba no hay.

### Fase 3: entre tablas y con el resto de la nota (implementada)

- **Tablas con nombre**: una línea `^ventas` justo debajo de la tabla (o tras una línea en blanco), como los identificadores de bloque de Obsidian. En la vista previa esa línea se oculta y el nombre se escribe en un recuadro arriba a la izquierda de la tabla (8 px vacío, 12 px con nombre). Al renombrar, las referencias `viejo!B2` de la nota se actualizan; al vaciarlo se borra la línea.
- **Referencias entre tablas**: `=ventas!D5`, `=SUMA(ventas!B2:B9)`, `=SUMAR.SI(facturas!B:B;"pendiente";facturas!C:C)`. Los ciclos entre tablas dan `#CIRC!`; una tabla que no existe da `#REF!`. Una tabla sin números propios (un resumen) muestra los valores con el estilo de la tabla de la que vienen.
- **En LaTeX**: `$\text{ventas!D5}\cdot 1{,}21=$` se calcula como cualquier variable de la nota.
- **Insertar o borrar filas y columnas** con los botones de tabla ajusta las referencias como Excel: lo de debajo/derecha se desplaza, un rango crece o encoge, y una referencia a una fila borrada pasa a `#REF!`. Si añades una fila justo debajo del rango de una fila Total, el rango crece para incluirla. Las referencias de otras tablas hacia esta no se ajustan (pendiente).

### Fase 4: exportar y fechas (implementada)

- **«Tabla: copiar con valores»** (botón de la barra): copia la tabla en Markdown con cada fórmula sustituida por su valor, para pegarla en otra app o exportarla. La nota no cambia.
- **Fechas**: celdas `2026-12-09` o `09/12/2026` (en inglés `12/09/2026`). `fecha - fecha` da días, `fecha + 30` da otra fecha, `HOY()`, `FECHA(año;mes;día)`, `AÑO`, `MES`, `DIA`, `DIAS(final;inicial)`. Las fechas calculadas se muestran con el estilo de las fechas de la tabla.

### Ideas para después

- Ajustar también las referencias de otras tablas (`ventas!B4`) al insertar o borrar filas en `ventas`.
- Selector de celdas con el dedo o el ratón mientras se escribe una fórmula.
- Formato explícito por columna (por ejemplo, forzar dos decimales) sin depender de cómo se escribió el primer número.

## 7. Riesgos

- Celdas que hoy empiezan por `=` con texto que casualmente es una fórmula válida (`=A1`) cambiarían de aspecto. Riesgo bajo; el ajuste lo apaga.
- Tablas muy grandes: el motor cachea por celda y recalcula la tabla entera en cada cambio. Con cientos de filas es instantáneo; no hace falta optimizar aún.
- La numeración de filas con la cabecera como fila 1 es la de lo que se ve, pero hay que contarlo en la ayuda.
