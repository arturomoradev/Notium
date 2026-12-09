<script lang="ts">
  // Material 3 time picker (24 h): hour and minute boxes over a clock dial, with the
  // keyboard mode M3 offers for typing the time. Hours use two rings (00-11 outside, 12-23
  // inside); picking an hour moves on to the minutes.
  import { onMount } from "svelte";
  import Icon from "../editors/Icon.svelte";
  import { pushBackHandler } from "../../lib/backStack";
  import { t } from "../../lib/i18n";

  interface Props {
    /** `HH:mm` or "" (opens on the next full hour). */
    value: string;
    onPick: (value: string) => void;
    onClose: () => void;
  }
  let { value, onPick, onClose }: Props = $props();

  let hour = $state(0);
  let minute = $state(0);
  let mode = $state<"hour" | "minute">("hour");
  let keyboard = $state(false);
  let dial = $state<HTMLDivElement>();
  let dragging = false;

  onMount(() => {
    if (/^\d{1,2}:\d{2}$/.test(value)) {
      [hour, minute] = value.split(":").map(Number);
    } else {
      hour = (new Date().getHours() + 1) % 24;
      minute = 0;
    }
    return pushBackHandler(() => (onClose(), true));
  });

  const pad = (n: number): string => String(n).padStart(2, "0");

  const SIZE = 256;
  const C = SIZE / 2;
  const OUTER = 104;
  const INNER = 68;

  function pos(index: number, of: number, r: number): { x: number; y: number } {
    const a = (index / of) * 2 * Math.PI;
    return { x: C + r * Math.sin(a), y: C - r * Math.cos(a) };
  }

  const outerHours = Array.from({ length: 12 }, (_, i) => i);
  const innerHours = Array.from({ length: 12 }, (_, i) => i + 12);
  const minuteLabels = Array.from({ length: 12 }, (_, i) => i * 5);

  const hand = $derived.by(() => {
    if (mode === "hour") {
      const inner = hour >= 12;
      return { ...pos(hour % 12, 12, inner ? INNER : OUTER), r: inner ? INNER : OUTER };
    }
    return { ...pos(minute, 60, OUTER), r: OUTER };
  });

  function pick(e: PointerEvent): void {
    if (!dial) return;
    const box = dial.getBoundingClientRect();
    const dx = e.clientX - box.left - box.width / 2;
    const dy = e.clientY - box.top - box.height / 2;
    const scale = box.width / SIZE;
    let angle = Math.atan2(dx, -dy);
    if (angle < 0) angle += 2 * Math.PI;
    if (mode === "hour") {
      const i = Math.round(angle / (Math.PI / 6)) % 12;
      const inner = Math.hypot(dx, dy) / scale < (OUTER + INNER) / 2;
      hour = inner ? i + 12 : i;
    } else {
      minute = Math.round(angle / (Math.PI / 30)) % 60;
    }
  }

  function down(e: PointerEvent): void {
    dragging = true;
    dial?.setPointerCapture(e.pointerId);
    pick(e);
  }
  function move(e: PointerEvent): void {
    if (dragging) pick(e);
  }
  function up(): void {
    if (!dragging) return;
    dragging = false;
    if (mode === "hour") mode = "minute";
  }

  function typed(kind: "hour" | "minute", raw: string): void {
    const n = Math.max(0, Math.min(kind === "hour" ? 23 : 59, Number(raw.replace(/\D/g, "")) || 0));
    if (kind === "hour") hour = n;
    else minute = n;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="m3-picker-scrim" onclick={onClose}>
  <div
    class="m3-picker m3-time-picker"
    role="dialog"
    aria-modal="true"
    aria-label={t("picker.time")}
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
  >
    <span class="m3-picker-supporting">{keyboard ? t("picker.timeInput") : t("picker.time")}</span>

    <div class="m3-time-display">
      {#if keyboard}
        <label class="m3-time-field">
          <input
            class="m3-time-box selected"
            inputmode="numeric"
            maxlength="2"
            value={pad(hour)}
            aria-label={t("picker.hour")}
            onfocus={(e) => e.currentTarget.select()}
            onchange={(e) => typed("hour", e.currentTarget.value)}
          />
          <span>{t("picker.hour")}</span>
        </label>
        <span class="m3-time-sep">:</span>
        <label class="m3-time-field">
          <input
            class="m3-time-box"
            inputmode="numeric"
            maxlength="2"
            value={pad(minute)}
            aria-label={t("picker.minute")}
            onfocus={(e) => e.currentTarget.select()}
            onchange={(e) => typed("minute", e.currentTarget.value)}
          />
          <span>{t("picker.minute")}</span>
        </label>
      {:else}
        <button
          type="button"
          class="m3-time-box"
          class:selected={mode === "hour"}
          aria-label={t("picker.hour")}
          onclick={() => (mode = "hour")}>{pad(hour)}</button
        >
        <span class="m3-time-sep">:</span>
        <button
          type="button"
          class="m3-time-box"
          class:selected={mode === "minute"}
          aria-label={t("picker.minute")}
          onclick={() => (mode = "minute")}>{pad(minute)}</button
        >
      {/if}
    </div>

    {#if !keyboard}
      <div
        class="m3-dial"
        bind:this={dial}
        role="slider"
        tabindex="0"
        aria-label={mode === "hour" ? t("picker.hour") : t("picker.minute")}
        aria-valuemin={0}
        aria-valuemax={mode === "hour" ? 23 : 59}
        aria-valuenow={mode === "hour" ? hour : minute}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        onkeydown={(e) => {
          const step =
            e.key === "ArrowUp" || e.key === "ArrowRight"
              ? 1
              : e.key === "ArrowDown" || e.key === "ArrowLeft"
                ? -1
                : 0;
          if (!step) return;
          e.preventDefault();
          if (mode === "hour") hour = (hour + step + 24) % 24;
          else minute = (minute + step + 60) % 60;
        }}
      >
        <svg viewBox="0 0 {SIZE} {SIZE}" aria-hidden="true">
          <line class="m3-dial-track" x1={C} y1={C} x2={hand.x} y2={hand.y} />
          <circle class="m3-dial-center" cx={C} cy={C} r="4" />
          <circle class="m3-dial-handle" cx={hand.x} cy={hand.y} r="24" />
        </svg>
        {#key mode}
          <div class="m3-dial-labels">
            {#if mode === "hour"}
              {#each outerHours as h (h)}
                {@const p = pos(h, 12, OUTER)}
                <span
                  class="m3-dial-num"
                  class:on={h === hour}
                  style:left="{p.x}px"
                  style:top="{p.y}px">{pad(h)}</span
                >
              {/each}
              {#each innerHours as h (h)}
                {@const p = pos(h % 12, 12, INNER)}
                <span
                  class="m3-dial-num inner"
                  class:on={h === hour}
                  style:left="{p.x}px"
                  style:top="{p.y}px">{h}</span
                >
              {/each}
            {:else}
              {#each minuteLabels as m (m)}
                {@const p = pos(m, 60, OUTER)}
                <span
                  class="m3-dial-num"
                  class:on={m === minute}
                  style:left="{p.x}px"
                  style:top="{p.y}px">{pad(m)}</span
                >
              {/each}
            {/if}
          </div>
        {/key}
      </div>
    {/if}

    <div class="m3-picker-actions">
      <button
        type="button"
        class="m3-icon-btn"
        aria-label={keyboard ? t("picker.useDial") : t("picker.useKeyboard")}
        title={keyboard ? t("picker.useDial") : t("picker.useKeyboard")}
        onclick={() => (keyboard = !keyboard)}
        ><Icon name={keyboard ? "clock" : "keyboard"} size={22} /></button
      >
      <span class="spacer"></span>
      <button type="button" class="task-text-btn" onclick={onClose}>{t("common.cancel")}</button>
      <button
        type="button"
        class="task-text-btn"
        onclick={() => onPick(`${pad(hour)}:${pad(minute)}`)}>{t("picker.ok")}</button
      >
    </div>
  </div>
</div>
