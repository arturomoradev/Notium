<script lang="ts">
  // Material 3 modal date picker: headline with the chosen date, month navigation,
  // a calendar grid (today outlined, selection filled) and Cancel / OK.
  import { onMount } from "svelte";
  import Icon from "../editors/Icon.svelte";
  import { pushBackHandler } from "../../lib/backStack";
  import { lang, t } from "../../lib/i18n";
  import { localDate, toDateStr } from "../../lib/tasks/taskMeta";

  interface Props {
    /** `YYYY-MM-DD` or "" (opens on today). */
    value: string;
    onPick: (value: string) => void;
    onClose: () => void;
  }
  let { value, onPick, onClose }: Props = $props();

  const today = toDateStr(new Date());
  // The picker edits its own copy until OK.
  let selected = $state("");
  let year = $state(0);
  let month = $state(0); // 0-11
  let yearMode = $state(false);
  let slide = $state<"next" | "prev" | "">("");

  onMount(() => {
    selected = value;
    const base = localDate(value || today);
    year = base.getFullYear();
    month = base.getMonth();
    return pushBackHandler(() => (onClose(), true));
  });

  // Weeks start on Monday in Spanish, Sunday in English.
  const firstDay = lang === "es" ? 1 : 0;
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 7 + ((i + firstDay) % 7)).toLocaleDateString(lang, { weekday: "narrow" }),
  );

  // "diciembre de 2026" -> "Diciembre de 2026" (CSS capitalize would also raise "De").
  const monthLabel = $derived.by(() => {
    const s = new Date(year, month, 1).toLocaleDateString(lang, { month: "long", year: "numeric" });
    return s.charAt(0).toLocaleUpperCase(lang) + s.slice(1);
  });

  const headline = $derived(
    selected
      ? localDate(selected).toLocaleDateString(lang, {
          weekday: "short",
          day: "numeric",
          month: "short",
        })
      : t("picker.noDate"),
  );

  const cells = $derived.by(() => {
    const lead = (new Date(year, month, 1).getDay() - firstDay + 7) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    const out: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) out.push(toDateStr(new Date(year, month, d)));
    while (out.length % 7) out.push(null);
    return out;
  });

  const years = $derived(Array.from({ length: 21 }, (_, i) => new Date().getFullYear() - 5 + i));

  function shift(delta: number): void {
    slide = delta > 0 ? "next" : "prev";
    const d = new Date(year, month + delta, 1);
    year = d.getFullYear();
    month = d.getMonth();
  }

  function onKey(e: KeyboardEvent): void {
    if (!selected) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const d = localDate(selected);
    d.setDate(d.getDate() + step);
    selected = toDateStr(d);
    year = d.getFullYear();
    month = d.getMonth();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="m3-picker-scrim" onclick={onClose}>
  <div
    class="m3-picker m3-date-picker"
    role="dialog"
    aria-modal="true"
    aria-label={t("picker.date")}
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={onKey}
  >
    <div class="m3-picker-header">
      <span class="m3-picker-supporting">{t("picker.date")}</span>
      <span class="m3-picker-headline">{headline}</span>
    </div>
    <div class="m3-picker-divider"></div>

    <div class="m3-date-nav">
      <button
        type="button"
        class="m3-date-month"
        aria-expanded={yearMode}
        onclick={() => (yearMode = !yearMode)}
      >
        <span>{monthLabel}</span>
        <Icon name={yearMode ? "chevron-up" : "chevron-down"} size={18} />
      </button>
      {#if !yearMode}
        <div class="m3-date-arrows">
          <button
            type="button"
            class="m3-icon-btn"
            aria-label={t("picker.prevMonth")}
            onclick={() => shift(-1)}><Icon name="chevron-left" size={22} /></button
          >
          <button
            type="button"
            class="m3-icon-btn"
            aria-label={t("picker.nextMonth")}
            onclick={() => shift(1)}><Icon name="chevron-right" size={22} /></button
          >
        </div>
      {/if}
    </div>

    {#if yearMode}
      <div class="m3-year-grid">
        {#each years as y (y)}
          <button
            type="button"
            class="m3-year"
            class:selected={y === year}
            class:current={y === new Date().getFullYear()}
            onclick={() => ((year = y), (yearMode = false))}>{y}</button
          >
        {/each}
      </div>
    {:else}
      <div class="m3-date-grid" aria-hidden="true">
        {#each weekdays as w, i (i)}<span class="m3-weekday">{w}</span>{/each}
      </div>
      {#key `${year}-${month}`}
        <div class="m3-date-grid m3-date-days {slide}" role="grid">
          {#each cells as c, i (c ?? `e${i}`)}
            {#if c}
              <button
                type="button"
                class="m3-day"
                class:today={c === today}
                class:selected={c === selected}
                aria-pressed={c === selected}
                aria-label={localDate(c).toLocaleDateString(lang, { dateStyle: "full" })}
                onclick={() => (selected = c)}>{Number(c.slice(8))}</button
              >
            {:else}
              <span></span>
            {/if}
          {/each}
        </div>
      {/key}
    {/if}

    <div class="m3-picker-actions">
      <button
        type="button"
        class="task-text-btn"
        onclick={() => {
          selected = today;
          const d = new Date();
          year = d.getFullYear();
          month = d.getMonth();
        }}>{t("tasks.today")}</button
      >
      <span class="spacer"></span>
      <button type="button" class="task-text-btn" onclick={onClose}>{t("common.cancel")}</button>
      <button
        type="button"
        class="task-text-btn"
        disabled={!selected}
        onclick={() => onPick(selected)}>{t("picker.ok")}</button
      >
    </div>
  </div>
</div>
