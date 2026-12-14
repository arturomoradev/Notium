// Saves an exported file where the user picks, on every platform:
// - Android: the `NotiumAndroid.saveDocument` bridge (system "Save to" dialog, SAF).
// - Windows (WebView2) and Chromium browsers: the File System Access "Save as" picker.
// - Other browsers (Firefox, Safari): a regular download.

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export type SaveOutcome = "saved" | "cancelled";

interface AndroidSaveBridge {
  saveDocument?: (filename: string, mime: string, base64: string) => void;
}

type SavePicker = (opts: unknown) => Promise<{
  createWritable: () => Promise<{ write: (d: Blob) => Promise<void>; close: () => Promise<void> }>;
}>;

function saveWithAndroid(
  bridge: Required<AndroidSaveBridge>,
  filename: string,
  blob: Blob,
): Promise<SaveOutcome> {
  return blob.arrayBuffer().then(
    (buf) =>
      new Promise((resolve, reject) => {
        const handler = (ev: Event) => {
          window.removeEventListener("notium:android-export-result", handler);
          const detail = (ev as CustomEvent<{ ok: boolean; message: string }>).detail;
          if (detail?.ok) resolve("saved");
          else if (!detail || /cancel/i.test(detail.message)) resolve("cancelled");
          else reject(new Error(detail.message));
        };
        window.addEventListener("notium:android-export-result", handler);
        bridge.saveDocument(filename, blob.type, bytesToBase64(new Uint8Array(buf)));
      }),
  );
}

interface PickerWindow {
  NotiumAndroid?: AndroidSaveBridge;
  showSaveFilePicker?: SavePicker;
}

/** Where an export is written once its contents are ready. */
export interface SaveTarget {
  write: (blob: Blob) => Promise<SaveOutcome>;
}

function download(filename: string, blob: Blob): SaveOutcome {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "saved";
}

/** The click's user activation is gone (Chromium only keeps it for a few seconds). */
function activationExpired(): boolean {
  const ua = (navigator as unknown as { userActivation?: { isActive: boolean } }).userActivation;
  return ua !== undefined && !ua.isActive;
}

/**
 * Asks where to save `filename` before the file exists. Call it straight from the click,
 * before slow work (rendering a JPG can take many seconds): browsers only open the
 * "Save as" picker while the click's user activation lasts. Returns null if cancelled.
 * Without activation (or if the browser refuses the picker) it falls back to a download.
 */
export async function pickSaveTarget(
  filename: string,
  mime: string,
  description: string,
): Promise<SaveTarget | null> {
  const w = window as unknown as PickerWindow;
  const android = w.NotiumAndroid;
  if (android?.saveDocument) {
    return {
      write: (blob) => saveWithAndroid(android as Required<AndroidSaveBridge>, filename, blob),
    };
  }
  const asDownload: SaveTarget = { write: async (blob) => download(filename, blob) };
  if (typeof w.showSaveFilePicker !== "function" || activationExpired()) return asDownload;
  const ext = filename.split(".").pop() ?? "";
  let handle: Awaited<ReturnType<SavePicker>>;
  try {
    handle = await w.showSaveFilePicker({
      suggestedName: filename,
      types: [{ description, accept: { [mime]: [`.${ext}`] } }],
    });
  } catch (e) {
    const name = (e as Error).name;
    if (name === "AbortError") return null;
    // "Must be handling a user gesture to show a file picker."
    if (name === "SecurityError" || name === "NotAllowedError") return asDownload;
    throw e;
  }
  return {
    write: async (blob) => {
      const out = await handle.createWritable();
      await out.write(blob);
      await out.close();
      return "saved";
    },
  };
}

/** Picks where to save and writes `blob` there. Use when `blob` is already at hand. */
export async function saveExportedFile(
  filename: string,
  blob: Blob,
  description: string,
): Promise<SaveOutcome> {
  const target = await pickSaveTarget(filename, blob.type, description);
  return target ? target.write(blob) : "cancelled";
}
