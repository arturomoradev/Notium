// Task reminders (`⏰ date time` in a task line) as system notifications.
//
// - Android: handed to the OS through the notification plugin's schedule (AlarmManager), so they
//   fire with the app closed and survive a reboot (the plugin re-arms them on boot).
// - Desktop (Windows/macOS/Linux): in-app timers while Notium runs (it can stay in the tray),
//   shown as a system toast. Reminders missed while the app was closed show at the next start.
// - Web: the browser's Notification API while a Notium tab is open, with the same catch-up.
//
// The reminder itself lives in the note; this module only keeps, per device, which reminders it
// already showed and which ids it armed (so a tap can open the task and stale alarms get cancelled).

import {
  cancel,
  createChannel,
  Importance,
  isPermissionGranted,
  onAction,
  requestPermission,
  Schedule,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { t } from "../i18n";
import { androidBridge, clearAndroidTap, takeAndroidTapId } from "../notificationTap";

export interface ReminderEntry {
  noteId: string;
  noteTitle: string;
  line: number;
  raw: string;
  text: string;
  /** `YYYY-MM-DD HH:mm`, as stored in the note. */
  remind: string;
  /** Epoch ms. */
  at: number;
}

type Armed = { id: number; key: string; at: number; noteId: string; line: number; raw: string };

const isWeb = Boolean(import.meta.env.VITE_NOTIUM_WEB);
const ARMED_KEY = "notium.reminders.armed";
const FIRED_KEY = "notium.reminders.fired";
const CHANNEL = "task-reminders";
/** A reminder missed by up to this much still shows (the app was closed or asleep). */
const CATCH_UP_MS = 12 * 3_600_000;
/** Desktop/web timers only cover this far ahead; a periodic pass arms the rest later. */
const TIMER_WINDOW_MS = 24 * 3_600_000;
const RECHECK_MS = 15 * 60_000;

/** Windows' own "Reminder" toast sound; other desktops get their default sound. */
const DESKTOP_SOUND =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) ? "Reminder" : "Default";

const isAndroid = (): boolean => !isWeb && Boolean(androidBridge());

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: reminders may show twice, never get lost.
  }
}

/** Same task, same reminder: one notification, whatever line the task moved to. */
function keyOf(e: ReminderEntry): string {
  return `${e.noteId}|${e.text}|${e.remind}`;
}

/** Stable positive id per reminder, clear of the app's fixed ids (7301, 7302). */
function idOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 100_000 + ((h >>> 0) % 2_000_000_000);
}

// ---------- Permission ----------

let channelReady: Promise<void> | undefined;

async function permitted(): Promise<boolean> {
  if (isWeb) return typeof Notification !== "undefined" && Notification.permission === "granted";
  try {
    return await isPermissionGranted();
  } catch {
    return false;
  }
}

/** Asks for notification permission once a reminder is set; false when refused or unsupported. */
export async function ensureReminderPermission(): Promise<boolean> {
  try {
    if (isWeb) {
      if (typeof Notification === "undefined") return false;
      if (Notification.permission === "default") await Notification.requestPermission();
      return Notification.permission === "granted";
    }
    return (await isPermissionGranted()) || (await requestPermission()) === "granted";
  } catch {
    return false;
  }
}

function ensureChannel(): Promise<void> {
  channelReady ??= createChannel({
    id: CHANNEL,
    name: t("tasks.channel"),
    importance: Importance.High,
    vibration: true,
  }).catch(() => {});
  return channelReady;
}

// ---------- Showing ----------

type TapHandler = (noteId: string, line: number, raw: string) => void;
let onTap: TapHandler | null = null;

function show(e: ReminderEntry, id: number): void {
  const title = e.text || t("tasks.reminder");
  const body = t("tasks.notify.body", { note: e.noteTitle });
  if (isWeb) {
    try {
      const n = new Notification(title, { body, tag: String(id), icon: "/icon-192.png" });
      n.onclick = () => {
        window.focus();
        onTap?.(e.noteId, e.line, e.raw);
        n.close();
      };
    } catch {
      // Some browsers only allow notifications from a service worker.
    }
    return;
  }
  try {
    sendNotification({
      id,
      title,
      body,
      channelId: isAndroid() ? CHANNEL : undefined,
      // Desktop toasts are silent unless a sound is named (notify-rust passes none by default).
      sound: isAndroid() ? undefined : DESKTOP_SOUND,
      autoCancel: true,
      extra: { noteId: e.noteId, line: e.line, raw: e.raw },
    });
  } catch {
    // Notifications unavailable: the task list still shows the date.
  }
}

// ---------- Scheduling ----------

const timers = new Map<string, number>();
let latest: ReminderEntry[] = [];
let recheck: number | undefined;

/**
 * Arms the given reminders (every open task with one) and disarms the rest. Call after any
 * change to the vault's tasks; cheap when nothing changed.
 */
export async function scheduleReminders(entries: ReminderEntry[]): Promise<void> {
  latest = entries;
  recheck ??= window.setInterval(() => void scheduleReminders(latest), RECHECK_MS);
  const now = Date.now();
  const fired = load<Record<string, number>>(FIRED_KEY, {});
  const prevArmed = load<Record<string, Armed>>(ARMED_KEY, {});
  const nextArmed: Record<string, Armed> = {};
  const granted = await permitted();
  const android = isAndroid();
  if (android && granted) await ensureChannel();

  for (const e of entries) {
    const key = keyOf(e);
    const id = idOf(key);
    const armed: Armed = { id, key, at: e.at, noteId: e.noteId, line: e.line, raw: e.raw };
    if (fired[key]) {
      nextArmed[key] = armed; // kept so a tap on the shown notification still opens the task
      continue;
    }
    if (e.at <= now) {
      // Android already showed it if it was armed for that moment.
      if (android && prevArmed[key]?.at === e.at) {
        fired[key] = e.at;
        nextArmed[key] = armed; // keep for the tap
        continue;
      }
      if (granted && now - e.at <= CATCH_UP_MS) show(e, id);
      fired[key] = e.at;
      nextArmed[key] = armed;
      continue;
    }
    nextArmed[key] = armed;
    if (!granted) continue;
    if (android) {
      if (prevArmed[key]?.at !== e.at) {
        try {
          sendNotification({
            id,
            title: e.text || t("tasks.reminder"),
            body: t("tasks.notify.body", { note: e.noteTitle }),
            channelId: CHANNEL,
            autoCancel: true,
            schedule: Schedule.at(new Date(e.at), false, true),
          });
        } catch {
          delete nextArmed[key];
        }
      }
    } else if (e.at - now <= TIMER_WINDOW_MS && !timers.has(key)) {
      timers.set(
        key,
        window.setTimeout(() => {
          timers.delete(key);
          const f = load<Record<string, number>>(FIRED_KEY, {});
          if (f[key]) return;
          show(e, id);
          f[key] = e.at;
          store(FIRED_KEY, f);
        }, e.at - now),
      );
    }
  }

  // Disarm reminders that were removed, changed or completed.
  const gone = Object.values(prevArmed).filter((a) => !nextArmed[a.key]);
  if (android && gone.length) {
    await cancel(gone.filter((a) => a.at > now).map((a) => a.id)).catch(() => {});
  }
  for (const [key, timer] of timers) {
    if (!nextArmed[key]) {
      window.clearTimeout(timer);
      timers.delete(key);
    }
  }
  // Remember fired reminders for a week (a task completed and reopened won't ring again).
  for (const [k, at] of Object.entries(fired)) if (now - at > 7 * 86_400_000) delete fired[k];
  store(FIRED_KEY, fired);
  store(ARMED_KEY, nextArmed);
}

/** Calls `cb` when a reminder notification is tapped. Call once at startup. */
export function listenReminderTaps(
  cb: TapHandler,
): Promise<{ unregister(): Promise<void> } | null> {
  onTap = cb;
  if (isWeb) return Promise.resolve(null);
  const fromId = (id: number | null): boolean => {
    if (id === null) return false;
    const a = Object.values(load<Record<string, Armed>>(ARMED_KEY, {})).find((x) => x.id === id);
    if (a) {
      clearAndroidTap();
      cb(a.noteId, a.line, a.raw);
    }
    return Boolean(a);
  };
  // Android cold start: the tap that launched the app.
  if (isAndroid()) fromId(takeAndroidTapId());
  return onAction((e) => {
    if (e.actionId !== "tap") return;
    if (isAndroid()) {
      fromId(takeAndroidTapId());
      return;
    }
    const x = e.notification?.extra as
      { noteId?: unknown; line?: unknown; raw?: unknown } | undefined;
    if (typeof x?.noteId === "string") {
      cb(x.noteId, Number(x.line) || 0, typeof x.raw === "string" ? x.raw : "");
    } else if (typeof e.notification?.id === "number") {
      fromId(e.notification.id);
    }
  }).catch(() => null);
}
