# Cálculo automático de fórmulas LaTeX: análisis y plan

> Estado: fases 0 a 4 implementadas (2026-12-04): `src/components/editors/calc/` (`latexCalc.ts`, `units.ts`, `calcExtension.ts`, `calcSetting.ts`) y `tools/latex-calc.test.mjs`. Fase 4: `\sum`, `\prod` e integrales definidas `\int_a^b … \,dx` con motor propio (Gauss–Legendre; solo se muestran las cifras fiables), conversión de temperaturas °C/°F/K escribiendo la unidad tras el `=`, y aviso «→ valor» en rojo tras las fórmulas en línea cuyo resultado escrito ya no cuadra (tocarlo lo corrige). Fuera de alcance: límites, derivadas y Compute Engine.

## 1. Objetivo

Cuando el usuario escribe una fórmula LaTeX que termina en `=` y no tiene resultado, Notium la evalúa y escribe el resultado dentro de la misma fórmula:

```
$2+3\cdot4=$        →   $2+3\cdot4=14$
$$\frac{1}{4}+0{,}5=$$  →   $$\frac{1}{4}+0{,}5=0{,}75$$
```

El resultado se guarda en el Markdown (no es solo visual), así la nota se ve igual en cualquier dispositivo, en la web, en otras apps y al exportar.

## 2. Cómo funciona LaTeX hoy en Notium

Todo el renderizado ocurre en el frontend (TypeScript), no en Rust:

| Pieza | Dónde | Qué hace |
|---|---|---|
| Render | `src/components/editors/widgets/blockWidgets.ts` → `renderLatexToHtml()` y `MathWidget` | `katex.renderToString(src, { throwOnError: false })`. Inline = `<span class="cm-math-inline">`, bloque = `<div class="cm-math-block">` con botones de copiar/exportar/editar. |
| Detección | `src/components/editors/widgets/liveDecorations.ts` (`buildLiveDecorations`) | Escaneo por regex línea a línea: bloques ```` ```math/latex/tex ````, `$$` multilínea, `$$…$$` en una línea y `$…$` inline (`/(?<!\$)\$([^$\n]+?)\$(?!\$)/g`). Respeta el sistema `occupy/isOccupied` para no pisar código inline, enlaces, etc. |
| Edición | mismo archivo | La fórmula inline se muestra en crudo solo cuando el cursor está encima (`revealLine`/`col`); los bloques se quedan renderizados y se editan con el botón de lápiz (`openBlockSource`, `editingBlockField`). |
| Editor | `src/components/editors/markdownEngine.ts` | CodeMirror 6: keymaps (`Prec.highest` para el autocompletado), `updateListener`, `applyingExternal` para cambios que vienen de sync/disco. |
| Barra | `src/components/editors/toolbar.ts` | `math` envuelve con `$…$`, `math-block` inserta un bloque. |
| Rust | `crates/notium-core/src/extract/*` | Solo extrae el texto de las fórmulas para búsqueda/plain text. No evalúa nada. |

Conclusión: la función encaja de forma natural como **una extensión más de CodeMirror en TypeScript**, al lado de `liveDecorations`, sin tocar Rust ni el wasm de la web.

## 3. Opciones de evaluación (probadas)

Probé en un entorno aislado las tres candidatas JS con las mismas fórmulas.

| Opción | Lee LaTeX directamente | Tamaño (minificado / gzip) | Resultado de las pruebas |
|---|---|---|---|
| **Cortex Compute Engine** (`@cortex-js/compute-engine`) | Sí | ~5,4 MB / ~1,6 MB | Muy completo: `\frac`, `\sqrt`, `\sin(\pi/6)=0.5`, `5!`, `\sum`, `\int_0^1 x^2dx=\frac13`, `\binom`, unidades (`2\,\mathrm{m}+30\,\mathrm{cm}=2.3\,\mathrm{m}`), variables. **Pero** interpreta `1{,}5\cdot2` como `30` (no entiende la coma decimal española) y pesa demasiado para cargarlo siempre. |
| **mathjs** (subconjunto con BigNumber + unidades) | No (sintaxis propia: `2+3*4`) | ~318 KB / ~91 KB | Correcto y preciso (`0.1+0.2=0.3`), unidades muy buenas. Necesita traducir LaTeX → sintaxis mathjs. |
| **Parser propio + `decimal.js`** | Sí (el subconjunto que definamos) | ~32 KB / ~13 KB (+ el parser, unos pocos KB) | Control total: coma decimal, formato de salida, mensajes de error en español/inglés. |

Opción Rust (`notium-core`, por ejemplo con `fend-core`, que tiene unidades y precisión arbitraria): **descartada para la primera versión**. El editor es síncrono y en escritorio/Android tendría que ir por IPC asíncrono en cada pulsación; en la web habría que recompilar el wasm; y de todas formas haría falta traducir LaTeX a la sintaxis de fend. No aporta nada que JS no haga, y complica las tres plataformas.

### Recomendación

1. **Parser LaTeX propio + `decimal.js`** como motor por defecto: pequeño, rápido, predecible, testeable con `node --test` como `tools/markdown-formatting.test.mjs`.
2. **Compute Engine como "modo avanzado" opcional y con carga diferida** (`import()` dinámico, igual que ya se hace con `mermaid`), solo si el parser propio encuentra algo que no soporta (`\sum`, `\int`, derivadas, unidades). Así la app no paga 1,6 MB salvo que alguien lo use. Se puede dejar para una fase posterior o no hacerse nunca.

## 4. Experiencia de uso (disparador)

**Qué cuenta como "fórmula sin resultado":** el cuerpo de la fórmula, sin espacios finales, termina en `=` (o en `\approx`, que fuerza resultado decimal), sin nada a la derecha, y la parte izquierda se puede evaluar a un número (no tiene variables desconocidas). También `= ?` y `=\,?` como forma explícita de pedirlo.

**Flujo propuesto:**

1. El usuario escribe `$2+3\cdot4=` con el cursor justo antes del `$` de cierre.
2. Notium muestra el resultado **como sugerencia en gris** (texto fantasma) a la derecha del `=`: `$2+3\cdot4=`<span style="opacity:.5">14</span>`$`.
3. **Tab** (o Enter en móvil, o tocar la sugerencia) lo inserta en el texto.
4. Si el usuario **sale de la fórmula** sin aceptar (mueve el cursor fuera, o la fórmula pasa a renderizarse), Notium lo inserta automáticamente. Este paso se puede desactivar en Ajustes.
5. La inserción es **un paso propio del historial**: Ctrl+Z quita solo el resultado y deja la fórmula como estaba.

Por qué así y no "insertar en cuanto se teclea `=`": si se inserta al instante, al seguir escribiendo (`=` dentro de `\leq`, una ecuación `x=…`, corregir un número) el resultado se mete en medio. La sugerencia fantasma no toca el texto hasta que el usuario está claramente "fuera" de la fórmula.

**Reglas de seguridad:**
- Solo reacciona a ediciones del propio usuario en esa sesión. **Nunca** al abrir una nota, al recibir cambios de sincronización (`applyingExternal`) ni en modo lectura. Así no se reescriben notas antiguas solas ni se generan conflictos de sync.
- Si la fórmula no se puede evaluar (variable desconocida, sintaxis no soportada), no inserta nada y no molesta. Si es un error matemático (división entre cero, raíz de negativo), muestra un pequeño aviso en la sugerencia (`÷0`), sin insertar.
- Ajuste global en **Ajustes → Editor → "Calcular fórmulas automáticamente"** (activado / solo sugerencia con Tab / desactivado), guardado por dispositivo como el resto de opciones del editor.

**Comando adicional:** "Recalcular fórmulas de la nota" en la paleta de comandos (Ctrl+P en español), para actualizar resultados después de cambiar los números.

## 5. Qué soportaría el parser propio

| Fase 1 (básico) | Fase 2 | Fase 3 (opcional) |
|---|---|---|
| Números con `.` y con coma decimal `{,}` / `,` entre dígitos; separador de miles `\,` | Variables definidas en la propia nota: `$a=3$`, luego `$2a+1=$` → `7` | Unidades (`\mathrm{km}`, `\,\mathrm{m}`) |
| `+ - \cdot \times * / \div`, menos unario | `\sqrt[n]{…}`, `\log_b`, `\binom`, `|x|`, `\lvert…\rvert` | Grados `30^\circ` en trigonometría |
| `^{…}`, `\frac{a}{b}`, `\frac12`, `\dfrac`, `\tfrac`, `\sqrt{…}` | `\approx` para forzar decimal | Fracciones exactas (`\frac13` en vez de `0{,}333…`) |
| Paréntesis `( )`, `[ ]`, `\{ \}`, `\left( \right)` | `\%` (porcentaje) | `\sum`, `\prod`, `\int` vía Compute Engine diferido |
| Multiplicación implícita: `2\pi`, `2(3+1)`, `(1+2)(3+4)` | Bloques multilínea y ```` ```math ````, entornos `aligned` con `&=` | |
| `\pi`, `e`, `\sin \cos \tan \ln \log \exp`, `n!` | Detección de resultados que ya no cuadran (subrayado rojo) | |

## 6. Casos límite y decisiones

- **Precisión:** `decimal.js` con 34 dígitos internos, así `0.1+0.2` da `0.3` y no `0.30000000000000004`. Salida redondeada a 10 cifras significativas por defecto (configurable), quitando ceros sobrantes.
- **Números grandes/pequeños:** notación científica en LaTeX (`1{,}2\times10^{20}`) a partir de 10¹⁵ o por debajo de 10⁻⁶.
- **Coma decimal:** Compute Engine falla aquí (`1{,}5\cdot2 → 30`), y es una razón de peso para el parser propio. Regla: `{,}` es siempre decimal; una `,` sola entre dígitos es decimal si la interfaz está en español. El resultado **copia el estilo del usuario**: si escribió `1{,}5`, el resultado sale con `{,}`; si escribió `1.5`, con punto.
- **Periódicos:** `\frac{1}{3}` → `0{,}3333333333` (o `\frac13` en el modo exacto de la fase 3).
- **Variables desconocidas** (`$x+1=$`, `$f(x)=$`): no es un cálculo, no se hace nada.
- **Ecuaciones con varios `=`** (`$a=b+c=$`): se evalúa solo lo que hay entre el penúltimo `=` y el último.
- **`%` sin escapar:** en LaTeX es un comentario (KaTeX ignora lo que sigue). Solo se acepta `\%`.
- **Dinero con `$`:** "cuesta $5 y $10" ya puede activar el regex inline de hoy; como exigimos que el cuerpo termine en `=`, el riesgo es casi nulo, pero se respetan los mismos `occupy/isOccupied` y se ignora `\$`.
- **Código:** dentro de `` `…` `` y bloques de código no se evalúa nunca (ya los excluye el escáner).
- **Trigonometría:** radianes por defecto; grados solo con `^\circ` (fase 3).
- **Resultados no reales:** `\sqrt{-1}`, `\ln(0)`, `0/0` → sin inserción y aviso en la sugerencia.
- **Rendimiento:** solo se evalúa la fórmula bajo el cursor (no toda la nota en cada pulsación), con caché por texto de fórmula.
- **Varios dispositivos:** el resultado se escribe como texto normal; la sincronización lo trata como cualquier edición.

## 7. Plan de implementación por fases

### Fase 0: motor puro (sin UI) · ~1 día
- `src/components/editors/calc/latexCalc.ts`: `tokenize → parse (AST) → evaluate (decimal.js) → format`. API: `evaluateLatex(expr, { locale, scope? }) → { ok, value, latex } | { ok: false, reason }` y `findPendingResult(formula) → { exprFrom, insertAt } | null`.
- Dependencia nueva: `decimal.js`.
- Tests en `tools/latex-calc.test.mjs` (todas las filas de la tabla de la sección 5 y los casos límite de la 6) y script `npm run test:calc`, añadido a `verify`.

### Fase 1: inline y `$$…$$` en una línea · ~1,5 días
- `src/components/editors/widgets/calcExtension.ts`:
  - `StateField`/`ViewPlugin` que mira la fórmula bajo el cursor y pinta la sugerencia fantasma (`Decoration.widget`, clase `cm-calc-ghost`).
  - Keymap con precedencia alta: Tab acepta (antes del `Tab` de enlaces/indentación de `markdownEngine.ts`).
  - Al salir de la fórmula: inserción con `userEvent: "input.calc"` y `isolateHistory`, ignorando transacciones remotas.
- Registrar la extensión en `markdownEngine.ts` (desactivada en `reading`).
- Ajuste en `src/lib/stores/editor.svelte.ts` + `SettingsModal.svelte` + textos en `src/lib/i18n/es.ts` y `en.ts`.
- CSS de la sugerencia en los temas (texto atenuado, respeta Colores del editor).

### Fase 2: bloques, variables, recalcular · ~2 días
- Bloques `$$` multilínea y ```` ```math ````: la sugerencia aparece mientras se edita con el lápiz (`openBlockSource`) y se inserta al cerrar.
- Variables por nota (`$a=3$`, `$v_0 = 12$`), en orden de documento.
- Comando "Recalcular fórmulas de la nota" en `CommandPalette.svelte`.
- Marca de resultado desactualizado (opcional): subrayado si `expr = número` ya no cuadra.

### Fase 3 (opcional): avanzado · ~2 días
- Unidades, grados, fracciones exactas.
- Compute Engine cargado con `import()` solo cuando haga falta (`\sum`, `\int`…).

### Cierre de cada fase
- `npm run check`, `npm run build`, `npm run test:markdown` y los tests nuevos; `npm run check:web` porque la web comparte el editor.
- Actualizar `docs/ROADMAP_AND_BACKLOG.md` y añadir una nota de demostración (`src/lib/demoNotes.ts` / `.en.ts`) con ejemplos.

## 8. Decisiones pendientes para Arturo

1. ~~Disparador por defecto~~ **Decidido (2026-12-03):** sugerencia fantasma + Tab para insertar + inserción automática al salir de la fórmula (desactivable en Ajustes).
2. **Alcance de la primera entrega:** fases 0+1 (recomendado, ~2,5 días) o llegar hasta la 2.
3. **Formato del resultado:** 10 cifras significativas y coma/punto según el estilo del usuario (recomendado), o un número fijo de decimales configurable.
