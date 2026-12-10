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

export async function saveExportedFile(
  filename: string,
  blob: Blob,
  description: string,
): Promise<SaveOutcome> {
  const w = window as unknown as {
    NotiumAndroid?: AndroidSaveBridge;
    showSaveFilePicker?: SavePicker;
  };
  const android = w.NotiumAndroid;
  if (android?.saveDocument) {
    return saveWithAndroid(android as Required<AndroidSaveBridge>, filename, blob);
  }
  if (typeof w.showSaveFilePicker === "function") {
    const ext = filename.split(".").pop() ?? "";
    let handle: Awaited<ReturnType<SavePicker>>;
    try {
      handle = await w.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description, accept: { [blob.type]: [`.${ext}`] } }],
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
      throw e;
    }
    const out = await handle.createWritable();
    await out.write(blob);
    await out.close();
    return "saved";
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "saved";
}
