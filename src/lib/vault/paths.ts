// Vault membership of absolute file paths (files opened with Notium, src/lib/openedFiles.ts).

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** `text` (editor output, "\n" lines) with the line endings of `original`, the file as opened. */
export function withNewlinesOf(original: string, text: string): string {
  return original.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text;
}

/** Same folder, ignoring separators and case (Windows and macOS paths are case-insensitive). */
export function samePath(a: string, b: string): boolean {
  return norm(a).toLowerCase() === norm(b).toLowerCase();
}

/**
 * The app's path of a file at `diskRel` inside a vault folder. Notes sit directly in `notes/`
 * on disk, while the app (index, sync) still names them `notes/markdown/…`.
 */
export function vaultPathFromDisk(diskRel: string): string {
  return diskRel.startsWith("notes/")
    ? `notes/markdown/${diskRel.slice("notes/".length)}`
    : diskRel;
}

/** The vault holding `file` and the file's vault path (as the app names it), or null when it is in none. */
export function locateInVault(
  file: string,
  vaultRoots: string[],
): { root: string; rel: string } | null {
  const f = norm(file);
  for (const root of vaultRoots) {
    const r = norm(root);
    if (f.toLowerCase().startsWith(r.toLowerCase() + "/")) {
      return { root, rel: vaultPathFromDisk(f.slice(r.length + 1)) };
    }
  }
  return null;
}
