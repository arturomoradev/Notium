// Which notification launched or resumed the app on Android. MainActivity hands the id out once
// (`takeNotificationTapId`), but several features listen for taps (update notice, task
// reminders) and the reminders only start listening once the vault is open. So the id is kept
// until the feature it belongs to claims it with `clearAndroidTap`.

const NONE = -2147483648; // Int.MIN_VALUE: no notification tap
let pending: number | null = null;

type Bridge = { takeNotificationTapId(): number };

export function androidBridge(): Bridge | undefined {
  return (window as unknown as { NotiumAndroid?: Bridge }).NotiumAndroid;
}

/** Id of the tapped notification not yet claimed, or null (no tap, or not Android). */
export function takeAndroidTapId(): number | null {
  const bridge = androidBridge();
  if (!bridge) return null;
  const id = bridge.takeNotificationTapId();
  if (id !== NONE) pending = id;
  return pending;
}

/** Marks the pending tap as handled. */
export function clearAndroidTap(): void {
  pending = null;
}
