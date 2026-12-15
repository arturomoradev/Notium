# Corrector propio (ortografía, puntuación y errores comunes): plan

> Estado: plan revisado por Arturo (decisiones en la sección 11). **Fases 0, 1 y 2 hechas** (fase 0 en la sección 12, fase 1 en la 13, fase 2 en la 14).
> Estudio previo con la comparativa de opciones (LanguageTool, Harper, Hunspell, LLM, QuillBot): https://claude.ai/artifact/StXqLQRf1o9opV74jmqc96

## 1. Objetivo

Un corrector **propio, local y offline**, igual en Windows, Android y web, que:

- Subraye las faltas de ortografía y proponga sugerencias (Hunspell en español).
- Marque errores de **puntuación** y **errores comunes de escritura** (tildes diacríticas, porque/por qué, a ver/haber…).
- **Aprenda de cómo escribes**: tus palabras, las reglas que descartas y las correcciones que aceptas, compartido entre dispositivos por el sync de Notium.

Fuera de alcance ahora: IA. El diseño deja un punto de enganche para un revisor remoto (tu nube) más adelante (fase 6).

## 2. Estado actual (v0.1.9)

- `src/components/editors/markdownEngine.ts` solo pone `spellcheck="true"`, `autocorrect="on"` y `autocapitalize="sentences"` en el contenido de CodeMirror. Corrige el sistema: Windows (WebView2), el teclado en Android o el navegador en la web. Nada se sincroniza.
- El sync solo transporta **notas Markdown** (`notes/markdown/**.md`) y `attachments/`. `.app/settings.json` es local por dispositivo.
- El servidor (Worker) es un relevo: acepta cualquier `note_id` que cumpla `^[A-Za-z0-9_-]{1,128}$` y no interpreta el contenido. El merge lo hacen los clientes (HLC + `base_hash`).
- `crates/notium-wasm` ya compila las partes puras de `notium-core` a WebAssembly, pero solo lo usa la web.

## 3. Arquitectura propuesta

```
crates/notium-core/src/proofread/      (puro, sin feature "native": compila a WASM)
  mod.rs        API: Proofreader::check(text, ctx) -> Vec<Issue>
  tokenize.rs   palabras, signos, frases; salta lo que no es prosa
  spell.rs      spellbook (Hunspell) + palabras del perfil
  rules/        reglas de puntuación y errores comunes (una por fichero o por grupo)
  profile.rs    perfil de escritura: tipos + merge sin conflictos
crates/notium-wasm                     exporta check() y el merge del perfil
src/components/editors/proofread/      extensión de CodeMirror (subrayado, menú)
src/lib/proofread/                     Web Worker que carga el WASM y el diccionario
```

### 3.1 Un solo motor en las tres plataformas: WASM en un Web Worker

El corrector corre como **WASM dentro de un Web Worker** también en Windows y Android (Tauri), no por comandos de Tauri:

- Mismo código y mismos resultados en todas partes. No hay que añadir comandos a los tres sitios de permisos de Tauri.
- Sin coste de IPC por párrafo, y el hilo de la interfaz no se bloquea mientras escribes.
- Cambio necesario: `npm run build` (Tauri) tendrá que generar también el paquete WASM (hoy solo lo hace `build:web`).

Lo nativo solo interviene para **guardar y sincronizar el perfil** (sección 4).

### 3.2 Ortografía: `spellbook` + diccionario español

- Crate [`spellbook`](https://crates.io/crates/spellbook) (MPL-2.0, de los autores de Helix): lee diccionarios Hunspell en Rust puro y admite añadir palabras en caliente.
- Diccionario `es` de [RLA-ES](https://github.com/sbosio/rla-es) (el de LibreOffice; licencia GPL/LGPL/MPL, lo usaríamos bajo MPL), unos 0,9 MB sin comprimir. Se incluye como recurso estático y se carga en el Worker la primera vez que se abre una nota.
- Normalización: NFC, apóstrofos tipográficos, palabras con guion, mayúsculas iniciales de frase y palabras TODO MAYÚSCULAS (siglas: no se marcan por defecto).

### 3.3 Qué se revisa y qué no

Se usa el árbol de sintaxis Markdown de CodeMirror para revisar **solo la prosa**. Se saltan: frontmatter, bloques y `código en línea`, LaTeX (`$…$`, `$$…$$`), URLs y correos, enlaces wiki `[[…]]` (el texto visible sí se revisa), `#etiquetas`, rutas, fórmulas de tabla (`=SUMA(…)`), bloques Mermaid y números con unidades.

### 3.4 Reglas de puntuación y errores comunes

Cada regla tiene `id` estable (p. ej. `es.punct.space_before_comma`), categoría, mensaje en español, sugerencias y un flag de activada por defecto. El `id` es lo que se silencia en el perfil.

**Lote 1: puntuación y tipografía (alta precisión)**

| id | Detecta | Sugerencia |
|---|---|---|
| `es.punct.space_before` | espacio antes de `, . ; : ? ! )` | quitar el espacio |
| `es.punct.space_after` | falta espacio tras `, . ; :` (sin romper números, URLs ni `...`) | añadir espacio |
| `es.punct.double_space` | dos o más espacios en prosa | uno |
| `es.punct.open_question` | `?` sin `¿` de apertura en la frase | insertar `¿` |
| `es.punct.open_exclamation` | `!` sin `¡` de apertura | insertar `¡` |
| `es.punct.unbalanced` | `¿ ¡ ( « "` sin cerrar en la frase | — |
| `es.punct.period_after_question` | `?.` o `!.` | quitar el punto |
| `es.punct.capital_after_period` | minúscula tras punto y espacio | mayúscula |
| `es.punct.repeated_punct` | `,,` `..` (no `...`) `;;` | uno |
| `es.typo.repeated_word` | «el el», «que que» | quitar la repetición |
| `es.punct.comma_before_pero` | falta coma antes de «pero», «sino», «aunque» adversativos (frase de más de N palabras) | `, pero` |

**Lote 2: errores comunes y tildes diacríticas (heurísticas con listas de palabras)**

| id | Detecta |
|---|---|
| `es.dia.interrogative` | qué, quién, cómo, cuándo, dónde, cuánto sin tilde dentro de `¿…?`/`¡…!` o tras «no sé», «dime», «pregunto» |
| `es.dia.tu_tú` | «tu» seguido de verbo en 2.ª persona o a final de frase («tu eres», «para tu») |
| `es.dia.el_él` | «el» antes de verbo conjugado o tras preposición a final de sintagma («para el.») |
| `es.dia.mi_mí` | «a mi», «para mi», «de mi» a final de sintagma |
| `es.dia.si_sí` | «sí» enfático: «eso si», «si, claro» |
| `es.dia.mas_más` | «mas» fuera de uso adversativo («mas grande», «lo mas») |
| `es.dia.se_sé` | «no se» + fin de frase o + qué/si/cómo |
| `es.conf.porque` | «porque» en pregunta directa/indirecta → «por qué»; «el por que» → «el porqué» |
| `es.conf.haber_a_ver` | «haber si», «a ver + participio» |
| `es.conf.sino_si_no` | «si no» adversativo tras negación y viceversa |
| `es.conf.haya_halla` | «halla» tras «que» con valor subjuntivo, «haya» con valor de encontrar |
| `es.conf.echo_hecho` | «he echo», «a echo», «de echo» |
| `es.conf.ay_hay_ahí` | «ay que», «hay» tras preposición de lugar |
| `es.conf.vaya_valla_baya` | casos claros |
| `es.style.dequeismo` | «pienso de que», «creo de que», «opino de que» (lista de verbos) |
| `es.style.queismo` | «me acuerdo que», «estoy seguro que» (lista) |
| `es.conf.a_por` | ninguno por defecto (es correcto en España); se deja como ejemplo de regla desactivada |

Precisión antes que cobertura: si una regla da muchos falsos positivos en tus notas (sección 6), se desactiva por defecto.

**Origen de las reglas:** las escribo en Rust de cero, usando como guía de qué errores son frecuentes las reglas de español de LanguageTool. No copio sus patrones XML, que son LGPL; así el repo público no hereda esa licencia (ver decisión 3).

## 4. Perfil de escritura sincronizado ("que aprenda")

### 4.1 Contenido

```jsonc
{
  "v": 1,
  "words":      { "Notium": E, "ThaiLoko": E, "Tauri": E },          // diccionario personal
  "muted":      { "es.punct.comma_before_pero": E },                  // reglas silenciadas
  "autocorrect":{ "q": { "to": "que", ...E }, "xq": { "to": "porque", ...E } },
  "prefs":      { "variant": { "value": "es-ES", ...E } }             // preferencias
}
// E = { "hlc": "<ts>:<cnt>:<device>", "del": false }
```

Cada entrada es un registro con su marca HLC y un indicador de borrado (conjunto LWW). Dos dispositivos que añaden palabras distintas a la vez se **unen**; si uno borra y otro vuelve a añadir, gana la marca más reciente. **Nunca hay conflicto** y nunca aparece una copia `(conflict …)`.

Contadores locales que **no** se sincronizan (en `.app/proofread-stats.json`): veces que descartas cada regla y veces que ignoras cada palabra. Al llegar al umbral se crea la entrada sincronizada:

- Palabra ignorada 3 veces, o presente en 3 o más notas → se propone añadirla (o se añade sola si activas «Aprender palabras automáticamente»).
- Regla descartada 5 veces → se silencia y se avisa con un toast que permite deshacer.
- Corrección aceptada para el mismo error 3 veces → par de autocorrección personal (solo como sugerencia destacada; ver decisión 4).

### 4.2 Cómo viaja por el sync

Opción elegida: **una nota reservada sin ruta**. Se usa el transporte actual (ops con `note_id`), con un `note_id` fijo `notium-profile-writing` y **sin `path`**:

- El servidor no cambia: el `note_id` cumple su expresión regular y el contenido es opaco (pocos KB).
- En los clientes (Tauri `src-tauri/src/sync.rs` y web `src/web/backend`), antes de aplicar una op remota, si el `note_id` empieza por `notium-profile-` **no se trata como nota**: se fusiona con `profile::merge(local, remoto)` y se guarda en `.app/profile/writing.json` (en la web, en IndexedDB).
- Las ops locales del perfil se generan como un `Update` con el contenido completo tras cada cambio (con un retardo de unos 2 s para agrupar).
- Privacidad: mismo canal y protección que tus notas. Si algún día se activa el E2EE, el perfil se cifra igual. Nunca sale a terceros.

**Compatibilidad:** una versión anterior que reciba esa op la intentaría aplicar como nota sin ruta. Hay que comprobar en la fase 3 que una op sin ruta válida se descarta sin romper nada. Como los tres dispositivos son tuyos y se actualizan juntos, el riesgo es bajo, pero lo cubro con un test.

Alternativa descartada: guardar el perfil como nota Markdown visible (`Notium/Diccionario.md`). Es más simple, pero el merge por líneas daría conflictos al añadir palabras a la vez en dos dispositivos y ensuciaría el árbol de notas.

## 5. Interfaz

- **Subrayado**: rojo ondulado para ortografía, azul para puntuación y gramática, punteado gris para estilo. Se respeta el tema claro y oscuro.
- **Menú del error** (clic en escritorio y web, toque en Android sobre la palabra subrayada; no se usa la pulsación larga para no romper la selección nativa): hasta 5 sugerencias, «Añadir al diccionario», «Ignorar aquí», «Silenciar esta regla» y una explicación corta de la regla.
- **Ajustes › Corrector**: activar/desactivar, aprender palabras automáticamente, y listas editables de mi diccionario, reglas silenciadas (con «Restaurar») y autocorrecciones.
- **Corrector nativo**: con el nuestro activo se pone `spellcheck="false"` para no ver doble subrayado. `autocapitalize` se mantiene. En Android hay que comprobar en el móvil que Gboard sigue autocorrigiendo al teclear con `spellcheck="false"`. Si no, se deja el nativo activado solo en Android y se ocultan sus subrayados.
- **Rendimiento**: se revisa al dejar de escribir (unos 400 ms), solo los párrafos cambiados y visibles, con caché por hash de párrafo. Objetivo: menos de 10 ms por párrafo en tu Android.

## 6. Pruebas y medida de calidad

- Tests unitarios en Rust por regla, con frases que deben marcarse y frases que no (sobre todo las que no).
- Corpus de errores reales en español (frases preparadas para el test) para medir aciertos.
- **Falsos positivos en tus notas**: un binario `spike-proofread` que pasa el corrector por tu vault **en local** y da el recuento por regla. Lo ejecutas en tu PC; las notas no salen de él. Las reglas con demasiados falsos positivos quedan desactivadas por defecto.
- Tests del merge del perfil con `proptest` (conmutativo, idempotente, asociativo), igual que el merge actual.
- `tools/proofread.test.mjs` para la integración con el editor (zonas que se saltan) dentro de `npm run verify`.

## 7. Fases

| Fase | Entrega | Cómo lo pruebas |
|---|---|---|
| **0. Prueba técnica** | `spellbook` + diccionario compilados a WASM en un Worker. Mido tamaño, tiempo de carga y latencia en escritorio y en tu Android. | Te paso los números; si algo no encaja (tamaño o velocidad), se replantea antes de seguir. |
| **1. Ortografía** | Módulo `proofread` con ortografía, extensión de CodeMirror (subrayado + menú), «Añadir al diccionario» (solo local de momento), interruptor en Ajustes. | APK de prueba y build de escritorio. |
| **2. Puntuación** | Lote 1 de reglas + `spike-proofread` para medir en tu vault. | Lo pasas por tu vault y ajustamos. |
| **3. Perfil sincronizado** ✓ | Perfil con merge sin conflictos, transporte por op reservada `profile:writing` (§15), atajos de texto, Ajustes › Corrector con las listas. | Añades una palabra en el PC y desaparece el subrayado en el móvil. |
| **4. Errores comunes y tildes** ✓ | Lote 2 de reglas, empezando por las de mayor precisión. | Igual que la fase 2. |
| **5. Aprendizaje** ✓ | Contadores locales, auto-añadir palabras, auto-silenciar reglas, autocorrecciones personales, ordenar sugerencias según tu vocabulario. | Uso normal durante unos días. |
| **6. (Futuro) Revisor en tu nube** | Trait `Proofreader` con un proveedor remoto opcional (LanguageTool en Cloudflare Containers o tu IA) que añade avisos sobre los locales. | Fuera de este plan. |

Cada fase es un PR independiente sobre `notium-private`. Nada se sube al repo público hasta que lo digas, tras la revisión de secretos habitual. Los diccionarios llevan sus avisos de licencia en `THIRD_PARTY_NOTICES`.

## 8. Decisiones que necesito de ti

1. **Idiomas**: ¿solo español, o español + una lista de términos técnicos en inglés (commit, deploy, frontend…)? Propongo español + una lista pequeña de inglés técnico. Un diccionario inglés completo daría por buenas faltas en español.
2. **Variante**: diccionario `es` general (todas las variantes) o `es_ES`. Propongo `es_ES`, ajustable en preferencias.
3. **Reglas**: escritas de cero (propuesta, sin problemas de licencia en el repo público) o portar patrones XML de LanguageTool en un fichero LGPL aparte (más cobertura, más trabajo de adaptación y licencia mixta).
4. **Autocorrección**: ¿solo subrayar y sugerir (propuesta), o que tus autocorrecciones personales («q» → «que») se apliquen solas al escribir?
5. **Android**: si `spellcheck="false"` desactiva también la autocorrección de Gboard, ¿prefieres conservar la de Gboard (con doble subrayado oculto) o solo la de Notium?

## 9. Harper: estado del español (revisado el 14-12-2026)

- El PR de español [Automattic/harper#4423](https://github.com/Automattic/harper/pull/4423) **no está fusionado**. Sigue abierto (GitHub mantiene su referencia de merge), y su último commit es del **19-09-2026**: casi tres meses sin actividad.
- `master` de Harper (versión 3.4.0, último commit 10-12-2026) solo tiene dialectos ingleses (`American`, `Canadian`, `Australian`, `British`, `Indian`).
- El PR parte de Harper 2.11 y `master` va por la 3.4, así que habría que rehacer la integración.
- Qué trae: 38 ficheros y unas 205.000 líneas, casi todas listas de palabras (`spanish_words.txt` con 143.934 palabras y un `es_ES.dic` copiado). Las reglas son unas 3.000 líneas de heurísticas por pares de palabras, del mismo tipo que el lote 2 de este plan. Trata el español como un «dialecto» del inglés, que es justo lo que han cuestionado los revisores. También incluye `languagetool_rules.rs` con frases sacadas de LanguageTool (LGPL) dentro de un proyecto Apache-2.0.
- **Conclusión: no hacer fork.** Mantener un fork de una rama sin fusionar, desfasada y con esos problemas de diseño y licencia costaría más que el motor propio. Este plan sigue con `spellbook` y reglas propias, y aprovecha del PR solo **ideas** de reglas (casos a cubrir y frases de test), sin copiar código.
- Se vuelve a revisar si el PR se fusiona o si Harper añade soporte multilingüe oficial. El formato de reglas de la sección 3.4 es parecido al de Harper (`Linter` → lista de avisos con rango, mensaje y sugerencias) para poder migrar o contribuir.

## 10. ¿Hay un «Harper para español»? ¿Y un fork de Harper? (revisado el 14-12-2026)

### 10.1 Proyectos parecidos para español

| Proyecto | Qué es | Español | Estado | Licencia | ¿Sirve? |
|---|---|---|---|---|---|
| [LanguageTool](https://github.com/languagetool-org/languagetool) | Reglas XML + Java | Muy bueno | Activo | LGPL-2.1 | Solo como servidor (no cabe en la app) |
| [nlprule](https://docs.rs/crate/nlprule/latest) | Port de las reglas de LanguageTool a Rust | «Experimental, no probado» | Abandonado (última versión 2021, LT 5.2) | MIT/Apache + datos LGPL | No |
| [rusty-lang-tool](https://github.com/KaiErikNiermann/rusty-lang-tool) | Reglas de LanguageTool en Rust/WASM | No (solo inglés) | Personal, 1 estrella, «work in progress» | Apache/MIT + datos LGPL | No |
| [grammar-engine](https://github.com/rebisway/grammar-engine) | Reglas en Python con léxico etiquetado (concordancias, tildes, dequeísmo) | Sí | 4 commits, 0 estrellas | MIT + léxico Wiktionary CC BY-SA | Como **referencia de reglas** (MIT, se pueden portar) y fuente de léxico |
| Hunspell / Nuspell / `spellbook` | Solo ortografía | Muy bueno (RLA-ES) | Activos | LGPL/MPL | Sí, la base del plan |
| Harper | Reglas en Rust/WASM | No (PR #4423 sin fusionar) | Muy activo | Apache-2.0 | Ver 10.2 |

No existe hoy un motor maduro tipo Harper (Rust/WASM, local, rápido) para español. Lo más cercano es LanguageTool, que es Java.

### 10.2 ¿Fork de Harper y adaptarlo nosotros?

La licencia lo permite (Apache-2.0). El problema es cuánto de Harper es inglés por dentro. Revisado en `master` (3.4.0):

- **Metadatos de palabras pensados para inglés** (`dict_word_metadata.rs`). Los verbos solo distinguen lema, pasado, participio, gerundio y 3.ª persona singular. Los sustantivos no tienen género. No existen persona, modo (subjuntivo) ni tiempo. Para el español habría que rediseñar estas estructuras, y las usa todo el código.
- **Diccionario propio** (`dictionary.dict` con unas 55.000 entradas + `annotations.json` con los afijos en JSON). No lee Hunspell. Habría que convertir RLA-ES a su formato, incluidos los clíticos («dámelo»), que su sistema de afijos no contempla.
- **Etiquetador gramatical** (`harper-brill`) entrenado con modelos en inglés. Para español hay que entrenar otro con un corpus etiquetado.
- **881 ficheros de reglas** en `linting/`, todos para inglés. Habría que separarlos por idioma o desactivarlos. El tokenizador también tiene casos del inglés (contracciones, `a`/`an`).
- **Ritmo de upstream**: publican casi a diario y tocan precisamente esos ficheros (diccionario, metadatos, reglas). Un fork con cambios estructurales tendría conflictos en cada actualización, así que en la práctica quedaría congelado.

**Qué se aprovecharía:** el tokenizador base, el lenguaje de patrones (`expr`/`weir`), la estructura `Linter` → `Lint` con sugerencias, la búsqueda de sugerencias con `fst` + Levenshtein y el parser de Markdown. Es útil, pero es la parte pequeña del trabajo.

**Comparación de esfuerzo para lo que quieres (ortografía + puntuación + errores comunes):**

| | Motor propio (plan) | Fork de Harper |
|---|---|---|
| Ortografía en español | `spellbook` + RLA-ES tal cual | Convertir RLA-ES a su formato y rehacer los afijos |
| Puntuación y errores comunes | Unas 30 reglas propias | Las mismas 30 reglas, más quitar o aislar 881 en inglés |
| Gramática con concordancias (futuro) | Necesita léxico etiquetado (ver 10.3) | También necesita léxico + etiquetador entrenado |
| Tamaño en la app | Solo español | Arrastra el inglés salvo que se recorte |
| Mantenimiento | Solo nuestro código | Fork que diverge de upstream |
| Licencias | MPL (diccionario) + nuestro código | Apache + lo que añadamos |

**Conclusión: motor propio, con la arquitectura de Harper como modelo.** Para el alcance actual un fork cuesta más (desmontar el inglés) y da menos (las reglas de español hay que escribirlas igual). Se toma de Harper el diseño (`Linter`/`Lint`, patrones declarativos, sugerencias por distancia) y, si hace falta, piezas sueltas con su licencia Apache citada. Si Harper llega a tener soporte multilingüe oficial, el motor está pensado para que pasarse o contribuir sea sencillo.

### 10.3 Sin copiar reglas LGPL de LanguageTool

Todo el plan funciona sin LanguageTool:

- Ortografía: RLA-ES (bajo MPL).
- Reglas de los lotes 1 y 2: escritas por nosotros a partir de la ortografía de la RAE (los hechos lingüísticos no tienen copyright; los patrones XML concretos de LanguageTool sí).
- Ideas y casos de test: grammar-engine (MIT), que sí se puede portar citándolo.
- Si más adelante se quieren concordancias (género, número, sujeto-verbo), hace falta un léxico con morfología. Opción sin LGPL: el léxico de Wiktionary (kaikki.org, CC BY-SA 4.0), distribuido como fichero de datos aparte con su atribución. Sería una **fase 4b**, después de medir cómo funcionan las heurísticas.

## 11. Decisiones de Arturo (15-12-2026)

1. **Bilingüe español + inglés**, porque escribe en los dos y los mezcla. Se cargan los dos diccionarios Hunspell (`es` general + `en_US`). Una palabra es correcta si existe en cualquiera de los dos. Las sugerencias se ordenan según el idioma detectado del párrafo (detección simple por palabras frecuentes), y las reglas de español solo se aplican a frases detectadas como español. Coste asumido: una falta que coincida con una palabra válida del otro idioma («pan», «real», «once») no se marca.
2. **Español general** (diccionario `es` de RLA-ES, todas las variantes).
3. **Pendiente**: reglas propias o fichero LGPL de LanguageTool (análisis en 11.1).
4. **Solo subrayar y sugerir.** Excepción: **atajos de texto personales**, como en el teclado del móvil (Ajustes › Corrector › Atajos: «q» → «que», «xq» → «porque», «nt» → «Notium»). Esos sí se sustituyen solos al escribir un espacio o un signo de puntuación, se deshacen con Ctrl+Z o Retroceso justo después, y se sincronizan en el perfil (`autocorrect`). Las correcciones que Notium aprende solo se proponen como atajo, no se activan solas.
5. **Android: solo el corrector de Notium.** `spellcheck="false"` en las tres plataformas. Si eso también quita la autocorrección de Gboard al teclear, se acepta.

### 11.1 Qué implicaría usar las reglas de LanguageTool (LGPL) en vez de escribirlas

Datos de `grammar.xml` de español en LanguageTool `master` (14-12-2026): unos 2,1 MB, **1.642 reglas**. **1.035 (63 %) dependen del etiquetado gramatical** (`postag`: «verbo en 3.ª persona», «sustantivo femenino plural»…) y **607 son de patrón de palabras** sin etiquetas.

**Licencia (LGPL-2.1):**
- Notium puede seguir siendo MIT. Las reglas van como **fichero de datos aparte**, cargado en tiempo de ejecución y sin compilarlo dentro del binario, con su licencia LGPL y la atribución en `THIRD_PARTY_NOTICES`.
- Cualquier cambio que hagamos a ese fichero también es LGPL y hay que publicarlo. En el repo público ya lo estaría.
- El repo público tendría licencia mixta (código MIT + fichero LGPL). Es legal y habitual, pero hay que mantener la separación.

**Técnica (lo caro):**
- Hay que escribir un **intérprete del lenguaje de reglas XML** de LanguageTool: tokens, expresiones regulares, excepciones, saltos, antipatrones, unificación y sugerencias que conjugan palabras. Es un proyecto en sí: rusty-lang-tool, que lo intenta para inglés, reproduce el 61 % de los resultados de LanguageTool.
- Para el 63 % con `postag` hace falta además el **diccionario morfológico de español** de LanguageTool (varios MB, también LGPL) y un etiquetador que desambigüe.
- Ventajas: más de 1.600 reglas probadas por una comunidad, y actualizaciones copiando el fichero nuevo.
- Inconvenientes: semanas de trabajo antes de la primera regla útil, más peso en la app (reglas + diccionario morfológico) y depender del formato interno de LanguageTool, que cambia sin aviso.

**Opción intermedia:** empezar con reglas propias (lotes 1 y 2) y, en una fase posterior, añadir un intérprete solo para las **607 reglas de patrón** de LanguageTool (sin `postag`), como fichero LGPL opcional. Da cobertura extra sin el diccionario morfológico.

## 12. Resultados de la fase 0 (15-12-2026)

Hecho: `crates/notium-core/src/proofread/spell.rs` (corrector bilingüe sobre `spellbook`, con diccionario personal y offsets UTF-16), exportado en `notium-wasm` como clase `Speller`; diccionarios en `public/dictionaries/` (`es` general de RLA-ES y `en_US`, con `SOURCES.md` y sus licencias); banco de pruebas en `tools/proofread-bench/` (`npm run bench:proofread`).

**Tamaño**

| Pieza | Sin comprimir | gzip |
|---|---|---|
| Motor en el WASM (`notium_wasm_bg.wasm` pasa de 393 KB a 722 KB) | +329 KB | +96 KB |
| Diccionario español (`es.aff` + `es.dic`) | 873 KB | 232 KB |
| Diccionario inglés (`en_US.aff` + `en_US.dic`) | 555 KB | 192 KB |

**Velocidad** (Chromium sin interfaz en el contenedor, en un Web Worker; nativo entre paréntesis)

| Medida | WASM | Nativo |
|---|---|---|
| Arrancar el WASM | 7 ms | — |
| Cargar diccionario español | 30 ms | 14 ms |
| Cargar diccionario inglés | 12 ms | 7 ms |
| Revisar un párrafo (unas 50 palabras) | 0,15 ms | 0,07 ms |
| Sugerencias para una palabra (mediana / peor) | 27 ms / 71 ms | 20 ms |

Conclusiones:

- La revisión mientras escribes es prácticamente gratis: una nota de 200 párrafos se revisa en 30 ms. Las sugerencias son lo único lento, y solo se piden al abrir el menú de una palabra. Incluso a 4 veces menos velocidad en el móvil seguirían por debajo de 0,3 s.
- Calidad: con la reordenación propia (primero la misma palabra con tildes, luego b/v, ll/y y h), «accion» → «acción», «Tambien» → «También», «funcionava» → «funcionaba», «vurro» → «burro», «buelo» → «vuelo», «hechar» → «echar».
- Lo que Hunspell no ve, como estaba previsto: «ingles» (es una palabra válida, «las ingles»), y por eso las tildes diacríticas van en reglas (lote 2). «frontend» no está en `en_US`: lo cubrirá la lista de términos técnicos (decisión 1).
- **Android (15-12-2026)**, móvil con Android 17 y 6 núcleos, en Brave (Chromium 159, el mismo motor que el WebView), tres ejecuciones: carga de motor + diccionarios 163 ms la primera vez y 67–72 ms después; revisar 200 párrafos 29–45 ms (0,15–0,22 ms por párrafo); sugerencias 26–27 ms de mediana y 71 ms en el peor caso. **Igual que en escritorio**: no hace falta optimizar nada antes de la fase 1.
- Para repetirla: `npm run bench:proofread`, `adb reverse tcp:4180 tcp:4180` y abrir `http://localhost:4180/?auto` en el móvil; el resultado se imprime en la terminal y queda en `tools/proofread-bench/results.json`.

## 13. Fase 1 (15-12-2026)

- `src/lib/proofread/prose.ts`: qué partes de la nota son prosa (salta frontmatter, bloques de código y Mermaid, `$$`, tablas, código en línea, LaTeX, enlaces wiki y destinos de enlaces, imágenes, HTML, URLs, correos, `#etiquetas`, notas al pie, rutas y nombres de fichero). Tests en `tools/proofread.test.mjs` (`npm run test:proofread`).
- `src/lib/proofread/worker.ts` + `client.ts`: Web Worker con el WASM, los diccionarios y `public/dictionaries/tech-terms.txt` (unos 160 términos técnicos, decisión 1). El diccionario personal se guarda en este dispositivo (`localStorage`) hasta la fase 3.
- `src/components/editors/proofread.ts`: subrayado rojo ondulado al dejar de escribir (350 ms), con caché por línea; la palabra que se está escribiendo no se marca hasta salir de ella. Clic o toque en una palabra subrayada → menú con hasta 5 sugerencias, «Añadir al diccionario» e «Ignorar» (hasta cerrar la app). No se revisa en modo lectura.
- Ajustes › General › «Corrector ortográfico de Notium» (activado por defecto). Activado, quita el `spellcheck` del sistema (decisión 5); si el motor no carga, se vuelve al del sistema.
- Build: `dev`, `build` y `check` generan antes el WASM (`npm run build:wasm`), que ahora usa también la app de Tauri. Hace falta `rustup target add wasm32-unknown-unknown` y `wasm-bindgen-cli` 0.2.130 en el PC.
- CSP de Tauri: `connect-src 'self'` (para cargar los diccionarios y el `.wasm`) y `script-src 'wasm-unsafe-eval'` (para compilar WebAssembly). Comprobado con el `dist` servido con esa CSP: sin ella el worker falla con «Failed to fetch».

## 14. Fase 2 (15-12-2026)

- `crates/notium-core/src/proofread/rules.rs`: lote 1 de reglas. `es.punct.space_before`, `es.punct.space_after`, `es.punct.double_space`, `es.punct.open_question`, `es.punct.open_exclamation`, `es.punct.period_after_mark`, `es.punct.capital_after_period`, `es.punct.repeated`, `es.typo.repeated_word`, `es.punct.unbalanced` y `es.punct.comma_before_pero`. Cada aviso trae sus arreglos (`Fix`: sustituir un rango por un texto) y offsets UTF-16.
- `lang.rs`: idioma de cada frase por palabras frecuentes, tildes, ñ, ¿ y ¡. «¿», «¡» y la coma antes de «pero» solo se piden en frases en español.
- `proofread::check_line` une ortografía y reglas; `Speller.proofread_lines` en WASM devuelve los avisos de varias líneas y acepta las reglas desactivadas.
- `prose.ts`: lo no-prosa se tapa con `\0` (la marca `MASK`), que las reglas tratan como una palabra opaca; se tapan también `**`, `__`, `~~`, `==` y los `*`/`_` de cursiva, el código con varias comillas invertidas y extensiones sueltas («.json»). Las líneas partidas de un mismo párrafo (también dentro de una cita `>`) se revisan juntas, para que «(…)» o una pregunta que cruzan de línea no den falsos avisos.
- Editor: subrayado azul para puntuación; el menú explica la regla y ofrece los arreglos («Añadir «¿»», «Quitar «␣»», «Cambiar por «Luego»»), «Ignorar» (ese caso, hasta cerrar la app) y «Desactivar esta regla». Las reglas desactivadas se guardan en este dispositivo (se sincronizarán en la fase 3) y se recuperan en Ajustes › General.
- `npm run proofread:vault -- "<carpeta>"`: pasa el corrector por un vault entero en local y cuenta avisos por regla con ejemplos, más las palabras desconocidas más frecuentes (candidatas al diccionario personal). Sobre `docs/` del repo, tras los ajustes: 1 aviso de puntuación (verdadero) en 1.610 párrafos.
- Pendiente: pasarlo por el vault real de Arturo para ajustar reglas antes de la fase 4.


## 15. Fase 3 (15-12-2026)

- Transporte: en vez de la nota reservada `notium-profile-writing` del §4, el perfil viaja en el journal con el `note_id` fijo **`profile:writing`**, como las carpetas (`folder:`). Ningún cliente lo trata como nota: el escritorio y Android lo funden en su perfil (`sync.rs`, `apply_one`), la web en `state.profile` (`state.ts`, `applyRemote`) y el servidor MCP de Claude lo salta (`view.ts`). El Worker de sync no cambia.
- Cada op lleva **solo las entradas que cambiaron** (no el perfil entero), así el journal no crece con cada palabra. Como la fusión es un *join* (conmutativa, asociativa e idempotente, probado con proptest), da igual el orden en que lleguen.
- `notium-core::proofread::profile`: `Profile` con tres listas (`words`, `muted`, `shortcuts`), cada entrada con sello `(ms, dispositivo)` y borrado como lápida. Un cambio local siempre gana (si el reloj va atrás, el sello avanza).
- Escritorio y Android: el perfil se guarda en el estado privado del vault (tabla meta de `sync.db`, clave `writing_profile`). Comandos `proofread_profile_get` y `proofread_profile_change`; un cambio lanza la sincronización.
- Web: mismas funciones vía WASM (`profile_set`, `profile_merge`) y los mismos comandos en `src/web/backend/index.ts`.
- Frontend: `client.ts` carga el perfil al abrir el vault y tras cada sincronización, pasa las palabras al worker y migra una vez lo que las fases 1-2 guardaban en `localStorage`.
- **Ajustes › Corrector** (página nueva): atajos de texto, diccionario personal (con buscador) y reglas desactivadas, con añadir, quitar y reactivar. El interruptor sigue en Ajustes › General y es por dispositivo.
- **Atajos de texto** (`textShortcuts.ts`): al escribir el atajo seguido de espacio o signo se sustituye («q » → «que »), respetando mayúsculas («Q» → «Que», «TQM» → «TE QUIERO MUCHO»). Retroceso justo después lo deshace. No actúan en código, enlaces, URLs, LaTeX ni etiquetas. Funcionan aunque el corrector esté apagado.
- Compatibilidad: una versión anterior de Notium que reciba una op `profile:writing` la tomaría por una nota. **Hay que actualizar a la vez el PC, el móvil, la web y el servidor MCP** antes de usar el perfil.
- Probado: tests de Rust (perfil y sync entre dos vaults), de la web (`applyRemote`/`profileOp`) y de los atajos, más el editor en Chromium (escribir «q », «Q », Retroceso, migración de `localStorage`). Falta probarlo en los dispositivos, como acordamos, al final.

## 16. Fase 4 (15-12-2026)

- `crates/notium-core/src/proofread/common.rs`: lote 2, errores comunes y tildes diacríticas. Cada regla es un patrón corto sobre las palabras de una frase en español, con listas de palabras alrededor; en frases inglesas no actúa. Los avisos son de tipo `grammar` y se subrayan en ámbar.
- Reglas: `es.dia.interrogative` (qué, cómo, dónde… en `¿…?`, `¡…!` y tras «no sé»), `es.dia.se_sé`, `es.dia.tu_tú`, `es.dia.el_él`, `es.dia.mi_mí`, `es.dia.si_sí`, `es.dia.mas_más`, `es.conf.porque` («¿Porque…?» → «¿Por qué…?», «el por qué» → «el porqué»), `es.conf.haber_a_ver` («haber si», «a ver sido», «ya a llegado», «va haber»), `es.conf.echo_hecho`, `es.conf.ay_hay_ahí`, `es.conf.haya_halla`, `es.conf.vaya_valla`, `es.conf.sino` («si no que»), `es.style.dequeismo` («pienso de que») y `es.style.queismo` («me acuerdo que», «me di cuenta que», «estoy seguro que», «a pesar que», «en caso que»).
- Cada aviso trae su arreglo y conserva mayúsculas («Tu» → «Tú», «QUE» → «QUÉ»). Los saltos de línea dentro de un párrafo no cortan la frase.
- Fuera a propósito, por dar demasiados falsos avisos sin análisis gramatical: «sino/si no» en general, «aun/aún», «solo/sólo», «porque/por qué» fuera de preguntas, «a por» (correcto en España).
- Medida: 0 avisos falsos en `docs/` (1.900 líneas de prosa) y en una muestra de notas reales de Arturo, que sí sacó errores reales. La muestra se leyó solo para medir y no se guardó.

## 17. Fase 5 (15-12-2026)

- `src/lib/proofread/learn.ts`: contadores que **solo viven en este dispositivo** (`localStorage`, clave `notium.proofread.stats`): palabras ignoradas, reglas descartadas, correcciones elegidas y vocabulario (palabras de las notas que abres, hasta 5.000).
- Palabra ignorada 3 veces (en sesiones distintas, porque «Ignorar» ya la oculta hasta cerrar la app): se añade al diccionario sincronizado y sale un aviso con «Deshacer». Con «Añadir solas las palabras que ignoras a menudo» apagado, el aviso solo ofrece añadirla.
- Regla descartada 5 veces: se desactiva (perfil sincronizado) con aviso y «Deshacer».
- Misma corrección elegida 3 veces («aqui» → «aquí»): se **propone** como atajo de texto con el botón «Crear»; nunca se crea sola (decisión 4).
- Sugerencias: las palabras que más usas pasan delante de las que no usas nunca, salvo la corrección de solo tildes, que sigue primera.
- Cambio respecto al §4.1: la idea de «palabra presente en 3 o más notas» se queda fuera; haría falta recorrer el vault entero en cada dispositivo. Los contadores no van a `.app/proofread-stats.json` sino a `localStorage`, que existe igual en las tres plataformas.
- Ajustes › Corrector › Aprendizaje: el interruptor, el tamaño del vocabulario y «Olvidar lo aprendido» (borra los contadores; el diccionario, las reglas y los atajos se quedan).
- Avisos: pila de notas flotantes encima de la barra del editor, 8 s cada una.

Con esto quedan hechas las fases 0 a 5. Lo siguiente es probarlo todo en los dispositivos (PC, Android y web a la vez, por el perfil sincronizado). La fase 6 (revisor en tu nube) y las reglas LGPL de LanguageTool siguen fuera de este PR.

## 18. Idioma por nota, párrafo o selección (15-12-2026)

Idea de Arturo, como en Word: decir en qué idioma está un texto para que las sugerencias y las reglas sean las de ese idioma.

- **Marca en el texto:** un comentario HTML, que Markdown no muestra en otras apps (Obsidian y GitHub lo ocultan al leer). `<!-- lang: en -->` solo en la primera línea vale para toda la nota; solo en una línea más abajo, para todo lo que sigue; al principio de un párrafo, solo para ese párrafo. `auto` vuelve a la detección. Se descartó el frontmatter: el editor no lo tiene (solo el cuerpo) y habría pedido un comando nuevo en las tres plataformas.
- **Editor:** la marca se ve como una etiqueta pequeña (`EN`, `ES`, `AUTO`) que el cursor salta y Retroceso borra entera. En modo código fuente se ve tal cual. Al pulsar la etiqueta, o «Idioma…» en el menú del corrector, o el botón «Idioma del corrector» de la barra (se añade desde Ajustes › Barra de herramientas), sale un menú con «Idioma de este párrafo» (o de los párrafos seleccionados) y «Idioma de toda la nota»: Automático, Español o Inglés.
- **Qué cambia (decisión de Arturo):** en un texto marcado se siguen aceptando las palabras de los dos idiomas, porque los mezcla, pero las sugerencias salen solo del diccionario marcado y las reglas de puntuación y tildes solo se aplican si es español (también en frases que el detector no sabría clasificar, como «Sale?»).
- Motor: `proofread::check_line_in(…, forced)`, `Speller::suggest_in(…, only)`; WASM `proofread_lines(lines, muted, langs)` y `suggest(word, max, lang)`. `prose.ts` devuelve el idioma de cada párrafo y cambia la marca por espacios (no `MASK`) para que no cuente como palabra.
