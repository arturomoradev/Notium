[English](Building-from-Source) | **Español**

# Compilar desde el código

## Requisitos

- Rust (toolchain MSVC en Windows)
- Node.js 20 o superior
- Android: JDK, Android SDK y NDK 28.2
- macOS / iOS: Xcode, CocoaPods y los targets de Rust `aarch64-apple-darwin`, `aarch64-apple-ios`, `aarch64-apple-ios-sim`

## Estructura del proyecto

| Ruta | Contenido |
|---|---|
| `crates/notium-core` | Núcleo en Rust sin interfaz: Vault, extractor de Markdown, índice SQLite FTS5, motor de sincronización |
| `crates/notium-wasm` | El núcleo compilado a WebAssembly para la web |
| `src-tauri` | Capa de Tauri y comandos IPC tipados |
| `src` | Interfaz en Svelte 5 / TypeScript, compartida por escritorio, móvil y web |
| `server/cloudflare-sync` | Worker del servidor de sincronización |
| `server/notium-web` | Worker de la aplicación web |

## Escritorio

```bash
npm install
npm run tauri dev                     # ventana de desarrollo con recarga en caliente
npm run tauri build -- --no-bundle    # exe de release en target/release/
```

App para macOS: `npm run tauri build -- --bundles app`.

## Android

```powershell
$env:ANDROID_HOME = "<ruta del Android SDK>"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\<versión del NDK>"
npm run tauri android build -- --apk --target aarch64 --ci
```

Gradle firma el APK de release con `src-tauri/gen/android/keystore.properties` (no está en el repositorio; créalo con `password`, `keyAlias` y `storeFile`, ver la [guía de firma de Android de Tauri](https://v2.tauri.app/distribute/sign/android/)). Sin él se genera un APK sin firmar que no se puede instalar.

## iOS

```sh
npm run tauri ios build -- --target aarch64-sim --debug   # simulador
npm run tauri ios dev -- --open                            # abrir en Xcode
```

Indica tu equipo de Apple con la variable de entorno `APPLE_DEVELOPMENT_TEAM`. El iPhone necesita el Modo desarrollador activado.

## Web

```bash
npm run build:wasm   # núcleo -> WebAssembly
npm run dev:web      # http://localhost:1430
npm run build:web    # dist-web/
```

## Comprobaciones

```bash
cargo test --lib       # tests de Rust
npm run check          # svelte-check
npm run build          # build de producción del frontend
npm run check:web      # comprobación de tipos de la web
npm run test:web       # tests de la web
npm run test:server    # tests del servidor de sincronización
```
