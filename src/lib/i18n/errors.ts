import { t } from "./index.ts";
import type { Key } from "./es.ts";

type Rule = [RegExp, Key, (m: RegExpMatchArray) => Record<string, string | number>];
const none = () => ({});

/**
 * Messages from the sync server's responses. Spanish entries match servers deployed before
 * the server switched to English, so their errors are translated too.
 */
const serverRules: Rule[] = [
  [/^(?:Server not configured|Servidor sin configurar)/, "err.server.noToken", none],
  [/^(?:Unauthorized|No autorizado)$/, "err.server.unauthorized", none],
  [/^(?:Invalid vault_id|vault_id inválido)/, "err.badVaultId", none],
  [/^(?:Invalid attachment hash|Hash de adjunto inválido)$/, "err.server.badHash", none],
  [/^(?:Invalid attachment path|Ruta de adjunto inválida)/, "err.badAttachmentPath", none],
  [/^(?:The attachment exceeds|El adjunto supera)/, "err.server.attachmentTooBig", none],
  [/^(?:Blob not found|Blob no encontrado)$/, "err.server.blobNotFound", none],
  [/^(?:Invalid content path|Ruta de contenido inválida)$/, "err.server.badContentPath", none],
  [/^(?:The note exceeds|La nota supera el límite)/, "err.server.noteTooBig", none],
  [/^(?:Content not found|Contenido no encontrado)$/, "err.server.contentNotFound", none],
];

/** Messages written by the Rust backend (always English there). */
const appRules: Rule[] = [
  [/^vault is not open$/, "err.vaultClosed", none],
  [/^note not found: ([\s\S]*)$/, "err.noteNotFound", (m) => ({ name: m[1] })],
  [/^concurrent modification/, "err.conflict", none],
  [
    /^Server (\S+) responded with HTTP error (\d+): ([\s\S]*)$/,
    "err.http",
    (m) => ({ server: m[1], code: m[2], body: serverBody(m[3]) }),
  ],
  [
    /^Could not connect to server (\S+): ([\s\S]*)$/,
    "err.connect",
    (m) => ({ server: m[1], detail: m[2] }),
  ],
  [/^(\d+) changes don't sync: the note is over 5 MB$/, "sync.tooBig", (m) => ({ n: m[1] })],
  [/^The server rejected (\d+) changes/, "sync.rejected", (m) => ({ n: m[1] })],
  [
    /^Failed to decode the server's (push|pull) response: ([\s\S]*)$/,
    "err.decode",
    (m) => ({ detail: m[2] }),
  ],
  [/^Failed to read the note content: ([\s\S]*)$/, "err.readNote", (m) => ({ detail: m[1] })],
  [
    /^Failed to read the attachment bytes: ([\s\S]*)$/,
    "err.readAttachment",
    (m) => ({ detail: m[1] }),
  ],
  [/^invalid vault id/, "err.badVaultId", none],
  [/^the server URL must start with https:\/\//, "err.httpsRequired", none],
  [/^invalid attachment path$/, "err.badAttachmentPath", none],
  [/^invalid attachment$/, "err.badAttachment", none],
  [/^vault changed during sync$/, "err.vaultChanged", none],
  [/^cannot move root folder$/, "err.moveRoot", none],
  [/^source and destination vault are the same$/, "err.sameVault", none],
  [/^lock poisoned$/, "err.internal", none],
];

// thiserror prefixes that only add noise in front of a translated message.
const PREFIX = /^(?:io error|database error|invalid format): /;

function match(rules: Rule[], text: string): string | null {
  for (const [re, key, params] of rules) {
    const m = text.match(re);
    if (m) return t(key, params(m));
  }
  return null;
}

/** The server's response body: `{"error": "…"}`, a JSON string or plain text. */
function serverBody(body: string): string {
  let text = body.trim();
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "string") text = parsed;
    else if (parsed && typeof (parsed as { error?: unknown }).error === "string") {
      text = (parsed as { error: string }).error;
    }
  } catch {
    // Plain text body.
  }
  return match(serverRules, text) ?? text;
}

/** A backend or server message in the app's language; unknown messages pass through as they are. */
export function localizeMessage(message: string): string {
  const text = message.replace(PREFIX, "");
  return match(appRules, text) ?? match(serverRules, text) ?? message;
}
