// The choice offered when a file outside the vault opens in place: import it or keep editing
// it where it is. Android shows it as a system notification with action buttons; desktop (and
// Android without notification permission) shows the in-app card in App.svelte instead.

import {
  createChannel,
  Importance,
  isPermissionGranted,
  onAction,
  registerActionTypes,
  removeActive,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { t } from "./i18n";

export type NoticeAction = "import" | "edit" | "dismiss";

const CHANNEL = "opened-files";
const WRITABLE = "opened-file-rw";
const READ_ONLY = "opened-file-ro";
const NOTICE_ID = 7301;

const isAndroid = (): boolean => !!(window as unknown as { NotiumAndroid?: unknown }).NotiumAndroid;

let ready: Promise<boolean> | undefined;

/** Permission, a heads-up channel and the two action sets, once per run; false when denied. */
function prepare(): Promise<boolean> {
  ready ??= (async () => {
    const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
    if (!granted) return false;
    await createChannel({
      id: CHANNEL,
      name: t("standalone.noticeTitle"),
      importance: Importance.High,
    });
    await registerActionTypes([
      {
        id: WRITABLE,
        actions: [
          { id: "import", title: t("standalone.import"), foreground: true },
          { id: "edit", title: t("standalone.editHere"), foreground: true },
        ],
      },
      {
        id: READ_ONLY,
        actions: [
          { id: "import", title: t("standalone.import"), foreground: true },
          { id: "dismiss", title: t("common.close") },
        ],
      },
    ]);
    return true;
  })().catch(() => false);
  return ready;
}

/**
 * Shows the choice as a system notification for the open file. False when it
 * could not (desktop, permission denied): the caller shows the in-app card instead.
 */
export async function notifyOpenedFile(name: string, writable: boolean): Promise<boolean> {
  if (!isAndroid() || !(await prepare())) return false;
  try {
    sendNotification({
      id: NOTICE_ID,
      channelId: CHANNEL,
      title: t("standalone.noticeTitle"),
      body: t(writable ? "standalone.outside" : "standalone.readOnly", { name }),
      largeBody: t(writable ? "standalone.outside" : "standalone.readOnly", { name }),
      actionTypeId: writable ? WRITABLE : READ_ONLY,
      autoCancel: true,
    });
    return true;
  } catch {
    return false;
  }
}

/** Removes the notification (the file was closed or the choice made in the app). */
export function clearOpenedFileNotice(): void {
  if (isAndroid()) void removeActive([{ id: NOTICE_ID }]).catch(() => {});
}

/**
 * Calls `cb` when a button of the notification is tapped. The action ids are unique to it; the
 * plugin's Android event carries no notification data (2.8.1), and only one notice exists at a
 * time (cleared when its file closes), so the action always concerns the file still open.
 */
export function listenOpenedFileNotice(
  cb: (action: NoticeAction) => void,
): Promise<{ unregister(): Promise<void> } | null> {
  if (!isAndroid()) return Promise.resolve(null);
  return onAction((e) => {
    const id = e.actionId;
    if (id === "import" || id === "edit" || id === "dismiss") cb(id);
  }).catch(() => null);
}
