// Copies the built release files into release-artifacts/ with the app version
// in their names, ready to attach to a GitHub release:
//   Notium-<version>-windows-x64-setup.exe  (NSIS installer, npm run build:installer)
//   Notium-<version>-windows-x64.exe        (portable exe, same build)
//   Notium-<version>-android.apk            (npm run tauri android build -- --apk ...)
// Files that were not built are skipped with a warning.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const version = readJson("package.json").version;
const tauriVersion = readJson("src-tauri/tauri.conf.json").version;
if (version !== tauriVersion) {
  console.error(
    `Version mismatch: package.json is ${version}, src-tauri/tauri.conf.json is ${tauriVersion}.`,
  );
  process.exit(1);
}

const artifacts = [
  {
    from: `target/release/bundle/nsis/Notium_${version}_x64-setup.exe`,
    to: `Notium-${version}-windows-x64-setup.exe`,
  },
  { from: "target/release/notium.exe", to: `Notium-${version}-windows-x64.exe` },
  {
    from: "src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk",
    to: `Notium-${version}-android.apk`,
  },
];

const outDir = join(root, "release-artifacts");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir);

let copied = 0;
for (const { from, to } of artifacts) {
  const src = join(root, from);
  if (!existsSync(src)) {
    console.warn(`skip  ${to}  (not built: ${from})`);
    continue;
  }
  const dest = join(outDir, to);
  copyFileSync(src, dest);
  const sha = createHash("sha256").update(readFileSync(dest)).digest("hex");
  console.log(`ok    ${relative(root, dest)}  sha256 ${sha}`);
  copied++;
}

if (copied === 0) {
  console.error("No release files found. Build them first (see AGENTS.md, section 1).");
  process.exit(1);
}
