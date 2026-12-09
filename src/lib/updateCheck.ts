import { getVersion } from "@tauri-apps/api/app";
import {
  isPermissionGranted,
  onAction,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { t } from "./i18n";
import { openExternal } from "./openExternal";
import { androidBridge, clearAndroidTap, takeAndroidTapId } from "./notificationTap";

export type UpdateFrequency = "daily" | "weekly" | "monthly" | "manual";
export type UpdateInfo = { version: string; url: string };

const FREQ_KEY = "notium.updateCheck";
const LAST_KEY = "notium.updateCheck.last";
// The Android plugin (2.8.1) drops the notification's `extra` from tap events, so the URL lives here.
const PENDING_KEY = "notium.updateCheck.pendingUrl";
const NOTIFICATION_ID = 7302; // next to the opened-file notice's 7301
const LATEST_URL = "https://api.github.com/repos/arturomoradev/Notium/releases/latest";
const DAY = 86_400_000;
const INTERVAL: Record<Exclude<UpdateFrequency, "manual">, number> = {
  daily: DAY,
  weekly: 7 * DAY,
  monthly: 30 * DAY,
};

/** The web build is always current on reload, so only native builds check. */
export const updateCheckSupported = !import.meta.env.VITE_NOTIUM_WEB;

export function updateFrequency(): UpdateFrequency {
  try {
    const v = localStorage.getItem(FREQ_KEY);
    return v === "weekly" || v === "monthly" || v === "manual" ? v : "daily";
  } catch {
    return "daily";
  }
}

export function setUpdateFrequency(f: UpdateFrequency): void {
  try {
    localStorage.setItem(FREQ_KEY, f);
  } catch {
    // Storage unavailable: the choice only lasts this session.
  }
}

/** True when `a` is a higher `x.y.z` version than `b` (a leading `v` is ignored). */
export function isNewer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, "").split(".").map(Number);
  const pb = b.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

/** Asks GitHub for the latest release; null when this build is already current. Throws on network errors. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const res = await fetch(LATEST_URL, { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = (await res.json()) as { tag_name: string; html_url: string };
  if (!isNewer(rel.tag_name, await getVersion())) {
    markUpdateSeen();
    return null;
  }
  return { version: rel.tag_name.replace(/^v/, ""), url: rel.html_url };
}

/** Starts the next waiting period (up to date, or the user was notified). */
export function markUpdateSeen(): void {
  try {
    localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch {
    // Without storage the check simply repeats next launch.
  }
}

/** Shows a system notification (Windows toast, Android notification); tapping it opens the release. */
async function notifyUpdate(u: UpdateInfo): Promise<void> {
  const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
  if (granted) {
    try {
      localStorage.setItem(PENDING_KEY, u.url);
    } catch {
      // Without storage the tap falls back to `extra` (desktop) or does nothing.
    }
    sendNotification({
      id: NOTIFICATION_ID,
      title: t("update.notify.title"),
      body: t("update.notify.body", { version: u.version }),
      extra: { url: u.url },
    });
  }
  // Seen either way: without permission, Settings > Check now still shows it.
  markUpdateSeen();
}

/** Opens the release page when the update notification is tapped. Call once at startup. */
export function listenUpdateNotificationTap(): Promise<{ unregister(): Promise<void> } | null> {
  if (!updateCheckSupported) return Promise.resolve(null);
  const bridge = androidBridge();
  // Android: the plugin event has no id and is lost on a cold start, so ask MainActivity which notification was tapped.
  if (bridge) openPendingRelease(takeAndroidTapId() === NOTIFICATION_ID, undefined);
  return onAction((e) => {
    if (e.actionId !== "tap") return;
    if (bridge) openPendingRelease(takeAndroidTapId() === NOTIFICATION_ID, undefined);
    // Desktop: only the update notice itself (other notifications, like task reminders, also tap).
    else openPendingRelease(e.notification?.id === NOTIFICATION_ID, e.notification?.extra?.url);
  }).catch(() => null);
}

function openPendingRelease(tapped: boolean, url: unknown): void {
  if (!tapped) return;
  clearAndroidTap();
  try {
    url ??= localStorage.getItem(PENDING_KEY);
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage unavailable: only `extra` can help.
  }
  if (typeof url === "string") openExternal(url);
}

/** Runs the check only when the chosen period has passed and notifies; never throws. */
export async function checkForUpdateIfDue(): Promise<void> {
  const f = updateFrequency();
  if (!updateCheckSupported || f === "manual") return;
  let last = 0;
  try {
    last = Number(localStorage.getItem(LAST_KEY)) || 0;
  } catch {
    // Treat as never checked.
  }
  if (Date.now() - last < INTERVAL[f]) return;
  try {
    const u = await checkForUpdate();
    if (u) await notifyUpdate(u);
  } catch {
    // Offline or GitHub unavailable: try again next launch.
  }
}
