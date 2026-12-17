# Formato de moneda y de números en fórmulas: estudio y propuesta

> Estado: implementado (16/12/2026) en la rama `claude/project-thread-i9jeze`; la opción RAE `1 234,56` se descartó. Base: `main` de notium-private (0.2.2), motor `src/components/editors/calc/tableCalc.ts`.

## 1. Lo que se pide

Escribir `=500*1,5` en una celda y verlo como `750 €` (o `$750`), sin dejar de poder usar ese resultado en otras fórmulas, ordenar la tabla o copiarla.

## 2. Qué hace hoy el motor (probado)

El motor ya sabe pintar moneda: cada número lleva un `NumFormat` (`decimals`, `grouped`, `prefix`, `suffix`, `percent`) que se lee de cómo está escrita la celda, y el resultado de una fórmula copia el formato de sus operandos (fase 2 del plan de fórmulas). Lo que falta es una forma de **pedir** la moneda cuando ningún operando la trae.

| Fórmula (tabla en español) | Hoy se ve | Comentario |
|---|---|---|
| `=500*1,5` | `750` | Literales sin formato: no hay de dónde sacar el `€`. |
| `=C2*2` con C2 = `1.200 €` | `2.400 €` | Funciona: el formato viene de la celda. |
| `=SUMA(C2:C3)` con celdas en € | `1.200 €`… | Funciona igual. |
| `=500 €*1,5` | celda en crudo (fórmula no válida) | El analizador no acepta `€`/`$` pegado a un número dentro de la fórmula. |
| `=500*1,5&" €"` | `750 €` | **Truco que ya funciona, pero es texto**: `=C3+1` da `751` (pierde el €) y `=SUMA(…)` lo ignora; al ordenar va detrás de los números. |
| `=MONEDA(750)`, `=TEXTO(…)` | `#NAME?` | No existen. |
| `=C4*2` con C4 = `750 €` | `1500 €` | Detalle: sin separador de miles porque `750` no lo tenía. |

## 3. Opciones

| Opción | Cómo se escribe | Ventajas | Inconvenientes |
|---|---|---|---|
| **A. Función `MONEDA`** | `=MONEDA(500*1,5)`, `=MONEDA(500*1,5; "$")`, `=MONEDA(B2*C2; 2)` | Explícita y descubrible (sale en el autocompletado). Existe en Excel en español (`MONEDA` = `DOLLAR`), así que suena familiar. Una sola celda, no afecta a otras. | Hay que envolver la fórmula. En Excel devuelve **texto**; aquí conviene devolver número con formato (ver §4), lo que se aparta de Excel a propósito. |
| **B. Símbolo en los literales** | `=500 €*1,5`, `=$500*1.5`, `=500*1,5 €` | Lo más natural: se escribe como en una celda normal y el formato ya se propaga solo (encaja con la fase 2). Coste mínimo en el motor. | Menos descubrible. `$` choca con las referencias absolutas `$A$1`: solo se puede aceptar `$` delante de dígitos (`$500`), nunca delante de letras. En otras apps (Excel, Obsidian) `=500 €*1,5` no es una fórmula válida. |
| **C. Formato por columna** | Cabecera `Precio (€)` o `Precio €`, o una línea de metadatos bajo la tabla (`^ventas {C: €}`) | Toda la columna coherente sin tocar cada fórmula. | Markdown no tiene dónde guardar formatos: o se infiere de la cabecera (mágico, puede sorprender: «Importe en $ USD») o se inventa sintaxis nueva en el archivo. Más superficie: alinear con la ordenación, inserción de columnas, copiar con valores. |
| **D. Ajuste global** | Ajustes → General → Moneda: `€` detrás (`750 €`) / `$` delante (`$750`) / … | Define el símbolo por defecto de una vez; respeta el idioma (es: `750 €`, en: `$750`). | Por sí solo no sirve: no puede decidir qué números son dinero (convertir todo en moneda rompería cantidades, años, porcentajes). Solo tiene sentido como valor por defecto de A. |

## 4. Efectos en lo que ya existe

**Persistencia en Markdown.** En todas las opciones el archivo sigue guardando solo la fórmula (`=MONEDA(500*1,5)`), como decidimos en la fase 1; el valor se calcula al pintar y nunca se escribe. Sin escrituras extra ni conflictos de sincronización. La C es la única que añadiría texto nuevo al archivo.

**Fórmulas que referencian la celda.** Es lo decisivo. Si el resultado es **número con formato** (no texto), `=D2*2` sigue dando `1.500 €`, `=SUMA(D:D)` lo suma y `SI(D2>500; …)` compara bien. Por eso `MONEDA` debe devolver un número con `prefix`/`suffix`, no un texto como en Excel. El truco `&" €"` queda descartado justamente por esto.

**Ordenar.** `compareCellValues` ordena por valor numérico; con número formateado, `750 €` se ordena entre los números como debe. Como texto quedaría al final.

**Copiar con valores / exportar.** «Tabla: copiar con valores» escribe lo que se ve (`750 €`). Al pegarlo, `parseCellValue` lo vuelve a leer como 750 con `€` detrás: el viaje de ida y vuelta funciona sin cambios. Exportar a PDF/JPG usa el mismo render.

**Mover filas/columnas, duplicar.** `remapFormula`/`offsetFormula` solo tocan referencias; `MONEDA(...)` y los literales con símbolo pasan intactos.

**LaTeX.** `\text{ventas!D5}` recibe el valor numérico; el símbolo no estorba.

**Mezclar monedas.** Hoy gana el símbolo del primer operando (`mergeFmt`/`productFmt`), así que `=A2/B2` y `=B2/A2` con `2 €` y `5 $` salen en monedas distintas: depende del orden, no del significado. Reglas (aprobadas por Arturo, 16/12/2026):

| Operación | Resultado | Ejemplo |
|---|---|---|
| Moneda ± misma moneda | Esa moneda | `100 €` + `50 €` → `150,00 €` |
| Moneda ± otra moneda | `#VALUE!` (no se pueden sumar sin cambio) | `100 €` + `50 $` → `#VALUE!` |
| Moneda × número, moneda ÷ número | La moneda | `100 €` × `1,21` → `121,00 €` |
| Número ÷ moneda | Número | `1` ÷ `2 €` → `0,5` |
| Moneda ÷ moneda (igual o distinta) | Número: es una proporción o un tipo de cambio | `500 €` ÷ `250 €` → `2`; `100 $` ÷ `92 €` → `1,0870` |
| Moneda × moneda | Número | (no tiene sentido como dinero) |
| Cualquier caso | `MONEDA(…; "símbolo")` fuerza el símbolo del resultado | `=MONEDA(A2*B2; "$")` → `$…` |

Así el orden de los operandos deja de decidir la moneda, y cuando hay dos monedas es Arturo quien dice explícitamente en cuál quiere el resultado. Para convertir: `=MONEDA(A2*tipo; "$")`, con `tipo` en una celda (`1,08`). Notium no busca tipos de cambio en internet.

## 5. Recomendación

Implementar **A + B, con D como valor por defecto**, y dejar C para más adelante.

1. **`MONEDA(valor; [decimales o símbolo]; [símbolo])`** (alias `CURRENCY`; `DOLLAR` como alias en inglés por compatibilidad con Excel).
   - Devuelve el mismo número con formato de moneda: miles agrupados siempre, símbolo según el ajuste.
   - El segundo argumento se interpreta por tipo: número = decimales (como en Excel), texto = símbolo. Así valen `=MONEDA(x)`, `=MONEDA(x; 2)`, `=MONEDA(x; "$")` y `=MONEDA(x; 2; "$")`.
   - Decimales por defecto: **siempre 2** (decidido por Arturo, 16/12/2026): `=MONEDA(500*1,5)` muestra `750,00 €`, `=MONEDA(10/3)` muestra `3,33 €`. El segundo argumento permite otro número (`=MONEDA(x; 0)` → `750 €`).
   - Posición del símbolo según el estilo numérico de la tabla: en español detrás con espacio (`750 €`, `750 $`), en inglés delante (`$750`, `€750`), sea cual sea el símbolo.
2. **Símbolo en literales**: aceptar `500 €`, `500€`, `€500`, `$500` dentro de una fórmula como número con ese formato. Solo `$` seguido de dígito; `$A$1` sigue siendo referencia. Reutiliza la lógica de `parseCellValue`.
3. **Ajuste «Moneda por defecto»** en Ajustes → General, junto a «Calcular fórmulas»: Automática (€ en español, $ en inglés) / € / $ / £ / ¥. Solo lo usa `MONEDA` sin símbolo. Se guarda en el vault (lista `prefs` del perfil sincronizado, clave `numbers.currency`), no en `localStorage`, para que todos los dispositivos muestren lo mismo (ver §7).
4. **Pequeña mejora de paso**: cuando el resultado lleva símbolo de moneda, agrupar miles siempre (`1.500 €`, no `1500 €`).

Por qué no C ahora: obliga a inventar dónde guardar el formato en un Markdown que otras apps leen, y A+B cubren el caso pedido con muy poco código. Si más adelante se quiere una columna entera en €, basta con escribir el primer importe con `€` (el formato ya se propaga), o se retoma la idea de inferirlo de la cabecera `(€)`.

## 6. Trabajo estimado (moneda)

| Pieza | Dónde | Esfuerzo |
|---|---|---|
| `MONEDA`/`CURRENCY`/`DOLLAR` en la lista de funciones y el evaluador | `tableCalc.ts` (`TABLE_FUNCTIONS`, `switch` de funciones) | Bajo |
| Literales con `€ $ £ ¥` en el tokenizador | `tableCalc.ts` | Bajo/medio (cuidado con `$A$1`) |
| Agrupar miles si hay moneda | `formatNumber`/`mergeFmt` | Muy bajo |
| Ajuste «Moneda por defecto» + traducciones | ajustes y `calcSetting.ts` | Bajo |
| Autocompletado y ayuda (firma `valor; [decimales]; [símbolo]`) | `tableFormulaAssist.ts`, i18n | Bajo |
| Tests (moneda, referencias, orden, copiar con valores, `$A$1`) | `tools/table-calc.test.mjs` | Bajo |

En total, un PR pequeño (medio día de trabajo), sin cambios en sincronización ni en el formato de archivo.

## 7. Control unificado de separadores (miles y decimales)

Arturo pidió además un único ajuste que decida la puntuación de los números según el idioma.

### 7.1 Cuál es el correcto en cada idioma

Es justo al revés de como lo planteaba la pregunta:

| Estilo | Miles | Decimales | Ejemplo | Dónde |
|---|---|---|---|---|
| Inglés | `,` | `.` | `1,234,567.89` | EE. UU., Reino Unido |
| Español (uso habitual en España) | `.` | `,` | `1.234.567,89` | España, Argentina, Colombia, Chile… |
| Español (norma RAE 2010 / ISO) | espacio | `,` | `1 234 567,89` | Recomendado por la RAE; los números de 4 cifras no se separan (`1234`) |
| Español con punto decimal | `,` | `.` | `1,234,567.89` | México, Centroamérica, Perú… (la RAE admite punto o coma como decimal) |

Fuentes: [RAE, Ortografía, cap. VIII](https://www.rae.es/ortografía/los-números-decimales-y-el-separador-decimal), [DPD «números»](https://www.rae.es/dpd/números).

### 7.2 Cómo lo hace Notium hoy

- **Tablas**: el estilo se detecta **por tabla** votando las celdas no ambiguas (`1.500,50`, `3,5` → español; `1,500.50`, `3.5` → inglés; `1.200` no vota). Si nada decide, se usa el **idioma de la interfaz** (`lang` de i18n). Los resultados salen con ese mismo separador decimal y solo agrupan miles si algún operando estaba agrupado.
- **LaTeX y calculadora científica**: usan el idioma de la interfaz (`{,}` en español, `.` en inglés). Sin separador de miles.
- **Fórmulas**: `;` separa argumentos siempre; `,` también salvo entre dígitos en estilo español (`=A1*1,5`).
- El ajuste «Calcular fórmulas» se guarda **por dispositivo** (`localStorage`).

Problema real: el valor por defecto depende del idioma de la interfaz de **cada** dispositivo. Una tabla con solo `1.200` y `=A2*2` muestra `2.400` en los dos, pero en un móvil en español vale 2400 y en un PC en inglés vale 2,4 (lee `1.200` como 1,2 con tres decimales). Lo he comprobado con el motor actual. Es raro, pero es justo el caso que un ajuste unificado y sincronizado resuelve.

### 7.3 Propuesta: ajuste «Formato de números»

En Ajustes → General, junto a «Calcular fórmulas» y «Moneda por defecto»:

| Opción | Lee | Muestra |
|---|---|---|
| **Automático** (por defecto, decidido) | Como hoy: detecta por tabla, y si duda usa el idioma de la interfaz | Como la tabla |
| `1.234,56` (España) | Detecta por tabla; si duda, español | Coma decimal, punto de miles |
| `1 234,56` (RAE/ISO) | Detecta por tabla; si duda, español | Coma decimal, espacio fino de miles, sin agrupar 4 cifras |
| `1,234.56` (inglés / México) | Detecta por tabla; si duda, inglés | Punto decimal, coma de miles |

Reglas para que sea coherente:

1. **Leer siempre con tolerancia, mostrar con el ajuste.** Al leer celdas y literales se mantiene la detección por tabla, porque el archivo es texto y puede venir de otra app, de otra persona o de antes del ajuste: `1.500,50` se entiende bien aunque el ajuste sea inglés. El ajuste solo decide el caso ambiguo (`1.200`) y cómo se **muestra** lo calculado.
2. **Un solo sitio en el código.** Hoy cada motor recibe `lang`. Se sustituye por un objeto `NumberStyle { decimal, group, groupMin }` que sale del ajuste y lo usan las tablas (`formatNumber`, `parseCellValue`, `detectTableLocale`), el autocálculo LaTeX, la calculadora y `MONEDA`. Así no puede pasar que una tabla muestre `1.500,5` y el LaTeX de al lado `1500.5`.
3. **Nunca reescribir notas.** Cambiar el ajuste no toca ningún archivo: solo cambia cómo se ven los resultados. Las notas existentes siguen igual, no hay escrituras masivas ni conflictos de sincronización, y Obsidian/GitHub ven lo mismo de siempre.
   - Excepción ya existente: el autocálculo LaTeX **sí escribe** el resultado tras el `=`. Ese texto se escribe con el estilo del ajuste en el momento de calcular; cambiar el ajuste después no reescribe resultados antiguos (se recalculan al editar la fórmula, como hoy).
4. **Sincronizado, no por dispositivo.** Se guarda en el vault (lista `prefs` del perfil sincronizado, clave `numbers.style`, la misma que ya usa la barra web), así PC, móvil y web interpretan `1.200` igual. «Calcular fórmulas» puede seguir siendo por dispositivo.
5. **Separador de argumentos.** Decidido por Arturo (16/12/2026): solo `;` separa argumentos, en cualquier estilo; `,` y `.` entre dígitos son siempre decimales (`=A1*1,5` y `=A1*1.5`).
6. **Miles en resultados.** En «Automático» se agrupa como ahora (si los operandos lo estaban, y siempre en moneda). En un estilo fijo se agrupa siempre desde 10 000 (RAE) o desde 1 000 (resto), para que la columna se vea uniforme.
7. **«Copiar con valores» y exportar** escriben el estilo del ajuste. Al volver a pegar, la detección por tabla lo lee bien.

Ampliación opcional, más adelante: mostrar también las **celdas normales** (no fórmulas) con el estilo elegido en la vista previa, sin tocar el archivo (al editar la celda se ve el texto real). Unifica del todo la tabla, pero hace que lo que se ve no coincida con el archivo; mejor esperar a ver si hace falta.

### 7.4 Esfuerzo

| Pieza | Dónde | Esfuerzo |
|---|---|---|
| `NumberStyle` y ajuste sincronizado (`numbers.style`, `numbers.currency`) | `calcSetting.ts`, perfil del vault (`prefs`), pantalla de Ajustes, i18n | Medio |
| Tablas: `formatNumber`, fallback de `detectTableLocale`, `tableWithValues` | `tableCalc.ts` | Bajo |
| LaTeX y calculadora: cambiar `lang` por el estilo | `latexCalc.ts`, `sciCalc.ts`, `calcExtension.ts` | Medio (muchas llamadas, cambio mecánico) |
| Tests de los tres motores con cada estilo | `tools/*.test.mjs` | Bajo |

Encaja en el mismo PR que la moneda (los dos tocan `formatNumber` y Ajustes) o en uno justo después. Recomiendo **un solo PR** con ambos.

## 8. Preguntas abiertas para Arturo

- ~~Decimales de `MONEDA`~~: siempre 2 (decidido).
- ~~Monedas distintas~~: reglas de §4 aprobadas.
- ~~Moneda por defecto~~: sí, ajuste «Moneda por defecto» (§5.3), aprobado.
- ~~Estilo por defecto~~: «Automático» (decidido por Arturo, 16/12/2026).
- ¿Incluimos la opción RAE con espacio (`1 234,56`) o basta con las dos habituales?

## 9. Explicación de errores (añadido 16/12/2026)

Al pasar el ratón sobre `#VALUE!`, `#REF!`, `#DIV/0!`, `#NAME?`, `#NUM!` o `#CIRC!` se ve el motivo (monedas distintas, texto que no es número, función inexistente, número de argumentos, celda fuera de la tabla…) y, si el error viene de otra celda, cuál (`Viene de B3: …`), y debajo la fórmula. Una celda que empieza por `=` pero no es una fórmula válida sigue mostrándose como texto, y al pasar el ratón dice qué falla (paréntesis sin cerrar, coma como separador, nombre sin paréntesis…). Motor: `ErrorInfo` en `tableCalc.ts`; textos `calc.why.*` en i18n.
