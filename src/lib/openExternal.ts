import { openUrl } from "@tauri-apps/plugin-opener";

/** Opens `url` in the system browser; the Tauri webview ignores `target="_blank"` and `window.open`. */
export function openExternal(url: string): void {
  if ("__TAURI_INTERNALS__" in window) void openUrl(url).catch((e) => console.error(e));
  else window.open(url, "_blank", "noopener,noreferrer");
}
