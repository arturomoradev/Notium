// Markdown files the OS asked Notium to open ("Open with" / double click). Desktop gets them
// from the backend (command line, second launch); Android from its JavaScript bridge.

import { call } from "./ipc/commands";

export interface OpenedFile {
  /** Absolute path on desktop; null on Android. */
  path: string | null;
  /** Android content URI; absent on desktop. */
  uri?: string;
  name: string;
  content: string;
  /** Edits can be saved back to the original file (else it opens read-only). */
  writable: boolean;
}

interface AndroidBridge {
  takeOpenedFiles?: () => string;
  writeOpenedFile?: (uri: string, content: string) => boolean;
}

const android = (): AndroidBridge | undefined =>
  (window as unknown as { NotiumAndroid?: AndroidBridge }).NotiumAndroid;

/**
 * localStorage key remembering which note a file was imported as, per vault and file content:
 * importing the same file again reopens that note; a changed file imports a new copy.
 */
export async function importKey(vaultRoot: string, content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `notium:imported:${vaultRoot}:${hex}`;
}

/** Takes (and clears) the files waiting to be opened. */
export async function takeOpenedFiles(): Promise<OpenedFile[]> {
  const bridge = android();
  if (bridge?.takeOpenedFiles) return JSON.parse(bridge.takeOpenedFiles() || "[]");
  if (import.meta.env.VITE_NOTIUM_WEB) return [];
  return call("take_opened_files");
}

/** Writes `content` back to a file opened with Notium (standalone mode, outside the vault). */
export async function saveOpenedFile(file: OpenedFile, content: string): Promise<void> {
  if (file.uri) {
    if (!android()?.writeOpenedFile?.(file.uri, content)) {
      throw new Error(`Cannot write ${file.name}`);
    }
    return;
  }
  if (!file.path) throw new Error(`Cannot write ${file.name}`);
  await call("opened_file_save", { path: file.path, content });
}
