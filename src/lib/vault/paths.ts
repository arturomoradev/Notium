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

/** The vault holding `file` and the file's vault-relative path, or null when it is in none. */
export function locateInVault(
  file: string,
  vaultRoots: string[],
): { root: string; rel: string } | null {
  const f = norm(file);
  for (const root of vaultRoots) {
    const r = norm(root);
    if (f.toLowerCase().startsWith(r.toLowerCase() + "/")) {
      return { root, rel: f.slice(r.length + 1) };
    }
  }
  return null;
}
