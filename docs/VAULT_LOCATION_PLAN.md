# Elegir dónde se guarda el vault (Windows y Android)

Estado (2026-12-11): **fase S, Windows (W1, W2) y Android (opción A) implementados** en
este PR; las notas van directamente en `notes/` (sin `markdown/`). Probado en el móvil de
Arturo con una app de prueba aparte. Ver «Decisiones tomadas» al final. Objetivo: poder apuntar el vault
(notas y adjuntos) a una carpeta que el usuario vea en su explorador de archivos, en
Windows a cualquier carpeta y en Android a una carpeta del almacenamiento común, sin
perder velocidad: la app, la configuración y el estado interno (índices, journal de
sync, ajustes) se quedan en el almacenamiento privado de la app.

## 1. Cómo funciona hoy

- **Vault por defecto:** `<app_data>/MyNotes` (`state::vault_dir_in`).
  - Windows: `%APPDATA%\dev.notium.app\MyNotes` (visible, pero escondido en AppData).
  - Android: `/data/user/0/dev.notium.app/MyNotes` (privado; ningún explorador lo ve).
- **Registro de vaults:** `<app_data>/vaults.json` (`active_vault`, `recent_vaults`), junto a
  `install_id`. Lo leen la app y el `SyncWorker` de Android.
- **Estructura del vault** (`notium-core/src/vault.rs`):
  - `notes/markdown/**.md`: las notas.
  - `attachments/`: los adjuntos.
  - `.app/`: `index.db` (SQLite, índice FTS5, enlaces, etiquetas), `sync.db` (journal
    de sync), `settings.json`, `sync_config.json` y `trash/` (papelera).
- **Acceso a archivos:** todo es `std::fs` en Rust (`vault.rs`, `index.rs`, `watcher.rs`,
  `sync.rs`, `commands.rs`, `opened_files.rs`; unas 80 llamadas). Cada guardado es atómico:
  archivo temporal, `fsync` y `rename` encima del original.
- **Qué toca archivos y qué no:** búsqueda, etiquetas, enlaces, backlinks y el árbol salen de
  `index.db`. Los archivos solo se tocan al abrir una nota, al guardarla, al reconciliar
  (un `stat` por archivo con caché de `mtime`; solo se releen los cambiados), en cada ciclo
  de sync y en la primera carga de la vista Tareas (lee todas las notas una vez).
- **Windows ya puede abrir cualquier carpeta:** Vaults › «Abrir carpeta» con «Examinar»
  (`vault_pick_folder`, diálogo `rfd`). Pero eso **crea un vault nuevo y vacío** allí: las
  notas no se mueven y la sync de ese vault queda sin configurar. Mover la carpeta a mano
  con la app cerrada y abrirla después sí funciona: `vault_binding` (instalación + ruta)
  cambia, la sync le da un `device_id` nuevo y reconoce como propias las ops del id
  anterior, así que no duplica nada.
- **Android:** `vault_pick_folder` devuelve `None`, no hay watcher (se reconcilia al volver
  a primer plano) y el `SyncWorker` (cada 30 min, WorkManager) abre el vault activo a
  partir de `vaults.json`.
- **Rutas en la sync:** las ops llevan la ruta relativa al vault
  (`notes/markdown/Carpeta/Nota.md`), no la absoluta. Cambiar el vault de sitio no afecta
  al servidor ni a los otros dispositivos.

## 2. Windows: mover el vault a otra carpeta

Lo que falta no es elegir carpeta (ya existe), sino **llevarse las notas** y no romper nada.

### W1. «Mover vault a…» (Ajustes › Vault)

1. Selector de carpeta (el `rfd` actual). Aceptar solo una carpeta vacía o nueva; si ya
   contiene un vault de Notium, ofrecer abrirlo en vez de mover.
2. Cerrar el vault: parar el watcher, pausar la sync (`SyncManager`) y soltar
   `index.db`/`sync.db`.
3. Mismo disco: `rename` (instantáneo). Otro disco: copiar el árbol, verificar
   (número de archivos y BLAKE3 de cada uno) y solo entonces quitar el original.
4. Actualizar `vaults.json` (`active_vault`, `recent_vaults`).
5. Volver a enlazar `sync_config.json` **conservando el `device_id`** (escribir el nuevo
   `bound_to` a propósito), para que un movimiento hecho desde la app no parezca una copia.
6. Reabrir, rearrancar watcher y sync, y comprobar que el número de notas coincide.
7. Si algo falla antes del paso 4, se reabre el vault original sin cambios.

### W2. Aviso de carpetas en la nube

Si la carpeta elegida está dentro de OneDrive, Dropbox o Google Drive, avisar: ese cliente
sincronizaría también `.app/` (SQLite abierto), con riesgo de corromper `index.db`/`sync.db`
y de crear copias en conflicto que pelean con la sync de Notium. La solución completa es la
fase S (estado fuera del vault), que en Windows puede activarse después para esas carpetas.

**Riesgo:** bajo. Código nuevo y aislado (un comando y una pantalla), con tests de mover
en el mismo disco, entre discos y fallo a mitad. **Esfuerzo:** 1–2 días.
**Conviene hacerlo ya por separado:** sí. Es útil por sí solo y deja hechas piezas que
Android reutiliza (cerrar/reabrir con seguridad y reenlazar la sync).

## 3. Fase S: separar el estado interno del contenido (base para Android)

Sea cual sea la opción de Android, `index.db` y `sync.db` **no deben vivir en el
almacenamiento común**: SQLite sobre FUSE es lento en metadatos y sus archivos de bloqueo y
WAL no deben quedar a la vista de otras apps o sincronizadores.

- `LocalVault` gana un `state_dir` aparte de `root`. Por defecto sigue siendo `root/.app`
  (vaults actuales sin cambios). Para un vault externo:
  `<app_data>/vault-state/<id-del-vault>/` con `index.db`, `sync.db`, `settings.json`,
  `sync_config.json` y `trash/`.
- `vaults.json` guarda la relación ruta del vault → carpeta de estado.
- La papelera pasa a otro sistema de archivos: `delete_to_trash`/`restore_from_trash` usan
  `rename`, que entre sistemas de archivos falla (`EXDEV`); hace falta copiar + borrar.
- Si se pierde la carpeta de estado (reinstalar la app), el índice se reconstruye desde los
  archivos y el journal de sync arranca de cero como un dispositivo nuevo, igual que hoy al
  copiar un vault.

**Riesgo:** medio-bajo (son rutas, pero tocan sync y papelera; hay que repasar todos los
`join(".app")`). **Esfuerzo:** 1–2 días.

## 4. Android: opciones

### Opción A: «Acceso a todos los archivos» + ruta real

La app pide `MANAGE_EXTERNAL_STORAGE` y usa una ruta normal, por ejemplo
`/storage/emulated/0/Documents/Notium`. Es lo que hace Obsidian en Android
(«Device storage», requiere «All files access»).

- **Código:** pequeño. Rust sigue con `std::fs`; no cambia `notium-core` más allá de la
  fase S. En Kotlin: pedir el permiso (pantalla de Ajustes del sistema), un selector de
  carpeta (el de SAF solo para elegir; se traduce `primary:Documents/Notium` a la ruta y se
  rechazan SD, Drive y otros proveedores), y comprobar el permiso al abrir y en el
  `SyncWorker`.
- **Velocidad:** el almacenamiento común pasa por FUSE (MediaProvider). Leer y escribir
  bytes es casi igual de rápido en Android 12+ con FUSE passthrough (depende del kernel del
  fabricante); `stat`, listar carpetas y `rename` sí son más caros. Con el índice en interno,
  el efecto se nota solo en:
  - abrir una nota (una lectura): imperceptible;
  - guardar (temporal + `fsync` + `rename`): unos milisegundos más, en segundo plano;
  - reconciliar al volver a la app: un `stat` por archivo; con cientos de notas, del orden
    de decenas a pocos cientos de ms en segundo plano (**estimación; hay que medirlo**);
  - primera carga de la vista Tareas: lee todas las notas una vez.
  La búsqueda, las etiquetas, los enlaces y el árbol no cambian: salen de `index.db`.
- **Sync en segundo plano:** igual que ahora. El permiso es persistente y vale para el
  `SyncWorker`. Si el usuario lo retira, el worker no toca nada y la app avisa al abrir.
- **Ventajas extra:** los archivos sobreviven a desinstalar la app y otras apps (Syncthing,
  un explorador, un editor) pueden editarlos; la sync ya journaliza ediciones externas
  (`journal_external_edits`) y el reconcile las indexa al volver.
- **Costes honestos:**
  - Es un permiso amplio con una pantalla del sistema que impone.
  - **Google Play no lo permite a apps de notas** (solo gestores de archivos, copias de
    seguridad, antivirus, gestión de documentos…, o con excepción). Hoy Notium se
    distribuye como APK en GitHub, así que no bloquea; si algún día se publica en Play,
    habría que pasar a la opción B o quitar la función en esa variante.
  - Solo el almacenamiento interno común; no tarjetas SD ni carpetas de Drive.
  - MediaProvider registra cada archivo nuevo (coste pequeño al crear).
- **Esfuerzo:** 2–3 días sobre la fase S, más pruebas en el teléfono.

### Opción B: SAF con árbol de documentos (`SafVaultProvider` del roadmap)

`ACTION_OPEN_DOCUMENT_TREE` + `takePersistableUriPermission`. Sin permisos amplios,
válido para Play, funciona con SD y otros proveedores.

- **Código:** grande. SAF no da rutas: cada operación es una consulta IPC por
  `ContentResolver` a un proveedor. Rust no puede usar `std::fs` sobre el vault, así que
  hay que crear una capa de sistema de archivos en `notium-core` (leer, escribir, listar,
  `stat`, renombrar, borrar) y un puente JNI/Kotlin, y migrar las ~80 llamadas, el
  reconcile, la papelera, los adjuntos y la exportación.
- **Velocidad:** listar y consultar metadatos por SAF es conocidamente muy lento (una
  consulta por carpeta, `DocumentFile.findFile` recorre la carpeta entera). El reconcile
  pasaría de milisegundos a segundos con cientos de notas. Leer/escribir por descriptor de
  archivo es aceptable.
- **Atomicidad:** SAF no tiene un `rename` que reemplace el destino. El guardado atómico
  actual no se puede hacer igual: habría que escribir temporal, borrar, renombrar y
  recuperar al arrancar si se cortó a mitad. Es un riesgo real de perder una edición y de
  confundir a la sync.
- **Sync en segundo plano:** los permisos persistentes valen en WorkManager, pero si el
  proveedor no está disponible (SD quitada, Drive sin red) el ciclo falla.
- **Esfuerzo:** semanas, riesgo alto. Es la deuda «Edición en vivo sobre carpetas SAF»
  (roadmap, Fase 2 #3), que seguiría abierta.

### Descartadas

- **Archivos propios en `Documents/` sin permiso** (Android 11+): la app solo puede abrir
  los archivos que creó ella; tras reinstalar, o si otra app reescribe una nota, deja de
  poder leerla. Demasiado frágil.
- **`Android/data/dev.notium.app/files`:** rápido y sin permiso, pero oculto para casi
  todos los exploradores desde Android 11 y se borra al desinstalar. No cumple el objetivo.
- **Espejo de solo lectura en una carpeta común:** barato, pero no permite editar desde
  fuera; sería otra sync que mantener.

## 5. Recomendación

1. **W1 + W2 (Windows) ya**, en un PR aparte: bajo riesgo y útil por sí solo.
2. **Fase S** (estado fuera del vault), en su propio PR con tests.
3. **Medición en el teléfono** (medio día): reconcile, guardado y primera carga de Tareas
   con 500 y 2000 notas, en interno frente a `/storage/emulated/0/Documents`. Si el
   reconcile en común pasa de ~300 ms, se revisa antes de seguir.
4. **Opción A** como opción de Ajustes en Android; el defecto sigue siendo el
   almacenamiento interno. La opción B queda como deuda, solo si Play pasa a ser objetivo.

## 6. Decisiones (propuesta original)

- **D1. Permiso en Android:** ¿aceptar «Acceso a todos los archivos» (opción A), sabiendo
  que en Google Play no estaría permitido sin pasar a SAF? Recomendado: sí.
- **D2. Mover:** ¿borrar el original tras verificar la copia, o dejarlo renombrado como
  respaldo hasta que lo borres tú? Recomendado: dejarlo como respaldo y ofrecer borrarlo.
- **D3. Estructura de carpetas:** hoy las notas van en `notes/markdown/` y los adjuntos en
  `attachments/`. Tenerlas en la raíz (como Obsidian) las haría más accesibles, pero cambia
  las rutas que viajan en la sync y afecta a todos los dispositivos y a la web.
  Recomendado: mantenerla ahora y tratarlo como cambio aparte si lo quieres.
- **D4. Estado fuera del vault en Windows:** ¿solo para carpetas en la nube, siempre que el
  vault no esté en AppData, o nunca? Recomendado: de momento solo avisar (W2) y activarlo
  con la fase S para carpetas en la nube.

Fuera de alcance: iOS (mismo patrón que Android, con su propio modelo de permisos) y la web.

Referencias: política de Google Play sobre «All files access»
(support.google.com/googleplay/android-developer/answer/10467955), ayuda de Obsidian para
Android (obsidian.md/help/android), CommonsWare «Scoped Storage Stories: DocumentsContract».

## 7. Decisiones tomadas (Arturo, 2026-12-11)

- **D1:** sí al permiso «Acceso a todos los archivos» en Android. Si se rechaza, la app debe
  seguir funcionando con el vault en el almacenamiento privado, solo avisando.
- **D2:** el original se borra, pero solo después de verificar que todo se copió íntegro.
  Sin respaldo permanente.
- **D3:** sí, notas en la raíz del vault. Se hará después, como cambio aparte con migración
  compatible en PC, Android y web (las rutas viajan en la sync).
- **D4:** el estado interno (índice, journal de sync, configuración, ajustes, papelera)
  siempre fuera de la carpeta elegida, en el almacenamiento privado de la app, en Windows y
  en Android. En la carpeta solo hay carpetas, notas `.md` y adjuntos.

## 8. Qué está implementado

- **Fase S:** cada vault guarda su estado en `<app_data>/vault-state/<hash de la ruta>/`
  (`state::state_dir`). Un vault con `.app/` dentro se migra una sola vez al abrirlo (o
  desde la sync en segundo plano de Android), con rename o copia verificada; si ya hay
  estado nuevo, el `.app/` antiguo no se toca. La papelera mueve entre discos con copia +
  borrado (`vault::move_file`). Renombrar o borrar un vault arrastra o borra su estado.
- **W1:** Ajustes › Vaults › «Mover este Vault a otra carpeta» (`vault_move`): carpeta vacía o
  nueva (si no está vacía, subcarpeta con el nombre del vault); mismo disco = rename; otro
  disco = copia, verificación por tamaño y BLAKE3 y borrado del original. Si falla, se borra
  la copia y se reabre el original. El estado se mueve con el vault y la sync conserva el
  `device_id` (`sync::rebind_moved_vault`). Sync y watcher quedan parados mientras dura.
- **W2:** aviso al elegir una carpeta de OneDrive, Dropbox, Google Drive o iCloud
  (`vault_cloud_provider`). Con el estado fuera, el riesgo ya no es corromper SQLite, sino
  que dos sincronizadores editen los mismos archivos y creen duplicados.

- **Android (opción A):** Vaults › «Guardar el Vault en una carpeta del teléfono». Si falta
  el permiso, se explica y se pide (Android 11+: pantalla «Acceso a todos los archivos»;
  Android 7–10: permiso de almacenamiento). Si se rechaza, el vault sigue en privado. El
  selector del sistema solo sirve para elegir: se traduce a ruta real y se rechazan SD y
  nubes (`MainActivity.notifyVaultFolder`). Después es el mismo `vault_move` que en PC.
  Rust rechaza `Android/data`, `Android/obb` y `Android/media` (`in_app_private_area`).
- **Vault inalcanzable:** si la carpeta del vault activo falta o no se puede leer (permiso
  retirado, carpeta movida a mano) y la app ya tiene su estado (`state::vault_unreachable`),
  no se abre (crearía un vault vacío y la sync borraría las notas en los demás
  dispositivos): se abre el vault privado, se avisa y el registro sigue apuntando a la
  carpeta elegida para volver a ella cuando esté disponible. La sync en segundo plano de
  Android se salta el ciclo en ese caso.

- **D3 (versión final, 2026-12-11):** en disco las notas van directamente en `notes/`
  (`<vault>/notes/Carpeta/Nota.md`), sin la subcarpeta `markdown`. Dentro de la app (índice,
  ops de sync, web, UI) la ruta sigue siendo `notes/markdown/…`: solo cambia dónde está el
  archivo (`LocalVault::abs`, `logical`, `logical_from_disk`). Así la sync y la web no cambian
  y los dispositivos con versiones anteriores siguen entendiéndose con este.
  - `LocalVault::new` (tests, herramientas) mantiene el layout antiguo; `with_state` (la app)
    usa el plano.
  - Migración al abrir (`flatten_legacy_notes`, antes de indexar): si `notes/` solo contiene
    `markdown/`, su contenido sube a `notes/` (renombrando `markdown` aparte primero, para que
    una carpeta del usuario también llamada «markdown» no choque) y se completa si se cortó a
    mitad. Después se marca el vault como plano (`flat-notes` en su estado) para que una
    carpeta del usuario llamada «markdown» nunca se tome por el layout antiguo.
  - El vigilante de archivos y «Abrir con Notium» traducen las rutas de disco a las de la app.
  - **Cuidado:** una versión anterior de Notium abierta sobre un vault ya migrado no vería
    las notas (las busca en `notes/markdown`). No abrir un vault migrado con versiones viejas.

## 9. Desinstalar la app: qué se conserva

- **Android:** desinstalar borra el almacenamiento privado de la app (hoy ahí está
  `MyNotes`) y `Android/data/dev.notium.app`. Una carpeta del almacenamiento común
  (`Documents/Notium`) se conserva. Por eso el selector de Android **no debe aceptar
  carpetas dentro de `Android/data` ni `Android/obb`**.
- **Windows:** el desinstalador NSIS de Tauri tiene la casilla «Borrar datos de la
  aplicación» (desmarcada por defecto; `/DELETEAPPDATA` en modo silencioso), que borra
  `%APPDATA%\dev.notium.app` y `%LOCALAPPDATA%\dev.notium.app`. El vault por defecto vive ahí;
  un vault movido a otra carpeta no se toca. El exe suelto no tiene desinstalador.
- **Qué se pierde al borrar los datos de la app:** el estado interno (índice, journal de
  sync, configuración de sync, papelera, ajustes del vault) y la lista de vaults. Al
  reinstalar y abrir la misma carpeta, el índice se reconstruye desde las notas; la sync se
  configura de nuevo (servidor y token) y empareja las notas por su `notium_id` del
  frontmatter, con un `device_id` nuevo.
