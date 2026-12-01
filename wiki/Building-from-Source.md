**English** | [Español](Compilar-desde-el-código)

# Building from Source

## Requirements

- Rust (MSVC toolchain on Windows)
- Node.js 20 or newer
- Android: JDK, Android SDK and NDK 28.2
- macOS / iOS: Xcode, CocoaPods and the Rust targets `aarch64-apple-darwin`, `aarch64-apple-ios`, `aarch64-apple-ios-sim`

## Project layout

| Path | Contents |
|---|---|
| `crates/notium-core` | Headless Rust core: vault, Markdown extractor, SQLite FTS5 index, sync engine |
| `crates/notium-wasm` | The core compiled to WebAssembly for the web app |
| `src-tauri` | Tauri shell and typed IPC commands |
| `src` | Svelte 5 / TypeScript interface, shared by desktop, mobile and web |
| `server/cloudflare-sync` | Sync server Worker |
| `server/notium-web` | Web app Worker |

## Desktop

```bash
npm install
npm run tauri dev                     # dev window with hot reload
npm run tauri build -- --no-bundle    # release exe in target/release/
```

macOS app bundle: `npm run tauri build -- --bundles app`.

## Android

```powershell
$env:ANDROID_HOME = "<path to Android SDK>"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\<NDK version>"
npm run tauri android build -- --apk --target aarch64 --ci
```

Gradle signs the release APK with `src-tauri/gen/android/keystore.properties` (not tracked; create it with `password`, `keyAlias` and `storeFile`, see the [Tauri Android signing guide](https://v2.tauri.app/distribute/sign/android/)). Without it you get an unsigned APK that can't be installed.

## iOS

```sh
npm run tauri ios build -- --target aarch64-sim --debug   # simulator
npm run tauri ios dev -- --open                            # open in Xcode
```

Set your Apple team with the `APPLE_DEVELOPMENT_TEAM` environment variable. The iPhone needs Developer Mode enabled.

## Web

```bash
npm run build:wasm   # core -> WebAssembly
npm run dev:web      # http://localhost:1430
npm run build:web    # dist-web/
```

## Checks

```bash
cargo test --lib       # Rust tests
npm run check          # svelte-check
npm run build          # production frontend build
npm run check:web      # type-check the web app
npm run test:web       # web unit tests
npm run test:server    # sync server tests
```
