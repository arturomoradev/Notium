<script lang="ts">
  // Due date and reminder of one task: a bottom sheet on phones, a dialog on desktop.
  import { onMount, untrack } from "svelte";
  import Icon from "../editors/Icon.svelte";
  import { pushBackHandler } from "../../lib/backStack";
  import { t } from "../../lib/i18n";
  import {
    DEFAULT_REMIND_TIME,
    localDate,
    toDateStr,
    toTimeStr,
    type TaskMeta,
  } from "../../lib/tasks/taskMeta";
  import { taskSheet, type TaskSheetRequest } from "../../lib/tasks/taskSheet.svelte";
  import { ensureReminderPermission } from "../../lib/tasks/reminders";
  import { lang } from "../../lib/i18n";
  import DatePickerDialog from "./DatePickerDialog.svelte";
  import TimePickerDialog from "./TimePickerDialog.svelte";

  interface Props {
    request: TaskSheetRequest;
  }
  let { request }: Props = $props();

  type RemindMode = "none" | "at" | "10m" | "1h" | "1d" | "custom";
  const OFFSETS: Record<"at" | "10m" | "1h" | "1d", number> = {
    at: 0,
    "10m": 10,
    "1h": 60,
    "1d": 1440,
  };

  const REMIND_LABEL = {
    at: "tasks.remind.at",
    "10m": "tasks.remind.10m",
    "1h": "tasks.remind.1h",
    "1d": "tasks.remind.1d",
  } as const;

  // Copies of the request, edited locally until Save (App remounts the sheet per request).
  const initial = untrack(() => request.meta);
  let dueDate = $state(initial.due ?? "");
  let dueTime = $state(initial.dueTime ?? "");
  let remindMode = $state<RemindMode>(detectMode(initial));
  let remindDate = $state(initial.remind?.split(" ")[0] ?? "");
  let remindTime = $state(initial.remind?.split(" ")[1] ?? "");
  let saving = $state(false);
  // The M3 date or time picker open over the sheet, and which field it fills.
  let picker = $state<{ kind: "date" | "time"; field: "due" | "remind" } | null>(null);

  function fieldDate(v: string): string {
    return v
      ? localDate(v).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" })
      : "";
  }

  function picked(v: string): void {
    if (!picker) return;
    const { kind, field } = picker;
    if (field === "due") {
      if (kind === "date") dueDate = v;
      else dueTime = v;
    } else if (kind === "date") remindDate = v;
    else remindTime = v;
    picker = null;
  }
  let permissionDenied = $state(false);

  function dueMoment(date: string, time: string): Date {
    return localDate(date, time || DEFAULT_REMIND_TIME);
  }

  function detectMode(m: TaskMeta): RemindMode {
    if (!m.remind) return "none";
    if (m.due) {
      const [d, tm] = m.remind.split(" ");
      const diff =
        (dueMoment(m.due, m.dueTime ?? "").getTime() - localDate(d, tm).getTime()) / 60000;
      for (const [k, v] of Object.entries(OFFSETS)) if (v === diff) return k as RemindMode;
    }
    return "custom";
  }

  function quickDue(days: number | "week"): void {
    const now = new Date();
    // "Next week" is next Monday.
    const add = days === "week" ? (8 - now.getDay()) % 7 || 7 : days;
    dueDate = toDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + add));
  }

  function clearDue(): void {
    dueDate = "";
    dueTime = "";
    if (remindMode !== "none" && remindMode !== "custom") remindMode = "none";
  }

  function pickRemind(mode: RemindMode): void {
    remindMode = mode;
    // Ask for notification permission as soon as a reminder is chosen, and say so if refused.
    if (mode !== "none") {
      void ensureReminderPermission().then((ok) => (permissionDenied = !ok));
    }
    if (mode === "custom" && !remindDate) {
      const base = dueDate ? dueMoment(dueDate, dueTime) : new Date(Date.now() + 3_600_000);
      remindDate = toDateStr(base);
      remindTime = dueDate && !dueTime ? DEFAULT_REMIND_TIME : toTimeStr(base);
    }
  }

  const relativeModes = $derived(Boolean(dueDate));

  /** The reminder as stored, or null. */
  const remindValue = $derived.by((): string | null => {
    if (remindMode === "none") return null;
    if (remindMode === "custom") {
      return remindDate ? `${remindDate} ${remindTime || DEFAULT_REMIND_TIME}` : null;
    }
    if (!dueDate) return null;
    const at = new Date(dueMoment(dueDate, dueTime).getTime() - OFFSETS[remindMode] * 60000);
    return `${toDateStr(at)} ${toTimeStr(at)}`;
  });

  const remindInPast = $derived(
    remindValue !== null &&
      localDate(remindValue.split(" ")[0], remindValue.split(" ")[1]).getTime() < Date.now(),
  );

  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    const meta: TaskMeta = {
      due: dueDate || null,
      dueTime: dueDate && dueTime ? dueTime : null,
      remind: remindValue,
    };
    try {
      await request.apply(meta);
      taskSheet.close();
    } finally {
      saving = false;
    }
  }

  async function removeAll(): Promise<void> {
    await request.apply({ due: null, dueTime: null, remind: null });
    taskSheet.close();
  }

  onMount(() => pushBackHandler(() => (taskSheet.close(), true)));
</script>

{#snippet field(
  label: string,
  shown: string,
  icon: string,
  disabled: boolean,
  open: () => void,
  clear?: () => void,
)}
  <div class="m3-field" class:filled={shown !== ""} class:disabled class:clearable={!!clear}>
    <!-- The whole box opens the picker; only the clear (×) button is separate. -->
    <button type="button" class="m3-field-btn" {disabled} onclick={open}>
      <span class="m3-field-text">
        <span class="m3-field-label">{label}</span>
        <span class="m3-field-value">{shown || "—"}</span>
      </span>
      {#if !clear}<span class="m3-field-icon" aria-hidden="true"
          ><Icon name={icon} size={20} /></span
        >{/if}
    </button>
    {#if clear}
      <button
        type="button"
        class="m3-field-icon m3-field-clear"
        aria-label={t("tasks.clearTime")}
        onclick={clear}><Icon name="x" size={18} /></button
      >
    {/if}
  </div>
{/snippet}

{#if picker?.kind === "date"}
  <DatePickerDialog
    value={picker.field === "due" ? dueDate : remindDate}
    onPick={picked}
    onClose={() => (picker = null)}
  />
{:else if picker?.kind === "time"}
  <TimePickerDialog
    value={picker.field === "due" ? dueTime : remindTime}
    onPick={picked}
    onClose={() => (picker = null)}
  />
{/if}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="modal-overlay task-sheet-overlay" onclick={() => taskSheet.close()}>
  <div
    class="modal task-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="task-sheet-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
  >
    <div class="task-sheet-handle" aria-hidden="true"></div>
    <div class="modal-header">
      <div class="task-sheet-heading">
        <h2 id="task-sheet-title">{t("tasks.sheet.title")}</h2>
        {#if request.text}<p class="task-sheet-subtitle">{request.text}</p>{/if}
      </div>
      <button class="icon-btn" onclick={() => taskSheet.close()} aria-label={t("common.close")}
        ><Icon name="x" size={20} /></button
      >
    </div>

    <div class="modal-body task-sheet-body">
      <section>
        <h3><Icon name="calendar" size={18} /> {t("tasks.due")}</h3>
        <div class="task-chips">
          <button
            type="button"
            class="task-chip"
            class:active={dueDate === toDateStr(new Date())}
            onclick={() => quickDue(0)}>{t("tasks.today")}</button
          >
          <button type="button" class="task-chip" onclick={() => quickDue(1)}
            >{t("tasks.tomorrow")}</button
          >
          <button type="button" class="task-chip" onclick={() => quickDue("week")}
            >{t("tasks.nextWeek")}</button
          >
          {#if dueDate}
            <button type="button" class="task-chip" onclick={clearDue}>
              <Icon name="x" size={14} />
              {t("tasks.noDate")}</button
            >
          {/if}
        </div>
        <div class="task-fields">
          {@render field(
            t("tasks.date"),
            fieldDate(dueDate),
            "calendar",
            false,
            () => (picker = { kind: "date", field: "due" }),
          )}
          {@render field(
            t("tasks.time"),
            dueTime,
            "clock",
            !dueDate,
            () => (picker = { kind: "time", field: "due" }),
            dueTime ? () => (dueTime = "") : undefined,
          )}
        </div>
      </section>

      <section>
        <h3><Icon name="alarm" size={18} /> {t("tasks.reminder")}</h3>
        <div class="task-chips">
          <button
            type="button"
            class="task-chip"
            class:active={remindMode === "none"}
            onclick={() => pickRemind("none")}>{t("tasks.remind.none")}</button
          >
          {#if relativeModes}
            {#each ["at", "10m", "1h", "1d"] as const as mode (mode)}
              <button
                type="button"
                class="task-chip"
                class:active={remindMode === mode}
                onclick={() => pickRemind(mode)}>{t(REMIND_LABEL[mode])}</button
              >
            {/each}
          {/if}
          <button
            type="button"
            class="task-chip"
            class:active={remindMode === "custom"}
            onclick={() => pickRemind("custom")}>{t("tasks.remind.custom")}</button
          >
        </div>
        {#if remindMode === "custom"}
          <div class="task-fields">
            {@render field(
              t("tasks.date"),
              fieldDate(remindDate),
              "calendar",
              false,
              () => (picker = { kind: "date", field: "remind" }),
            )}
            {@render field(
              t("tasks.time"),
              remindTime,
              "clock",
              false,
              () => (picker = { kind: "time", field: "remind" }),
            )}
          </div>
        {/if}
        {#if remindValue}
          <p class="task-sheet-hint" class:warn={remindInPast}>
            {remindInPast
              ? t("tasks.remind.past")
              : t("tasks.remind.when", {
                  when: localDate(
                    remindValue.split(" ")[0],
                    remindValue.split(" ")[1],
                  ).toLocaleString(undefined, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })}
          </p>
        {/if}
        {#if permissionDenied && remindMode !== "none"}
          <p class="task-sheet-hint warn">{t("tasks.remind.denied")}</p>
        {/if}
      </section>
    </div>

    <div class="modal-footer task-sheet-footer">
      {#if initial.due || initial.remind}
        <button type="button" class="task-text-btn danger" onclick={() => void removeAll()}
          >{t("tasks.clear")}</button
        >
      {/if}
      <span class="spacer"></span>
      <button type="button" class="task-text-btn" onclick={() => taskSheet.close()}
        >{t("common.cancel")}</button
      >
      <button type="button" class="primary" disabled={saving} onclick={() => void save()}
        >{t("common.save")}</button
      >
    </div>
  </div>
</div>
