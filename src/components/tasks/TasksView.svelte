<script lang="ts">
  // The vault's tasks, grouped by note: tick them off, set their date and reminder, or jump
  // to the line in its note. Lives in the sidebar as its own view (next to Files, Search, Tags).
  import { SvelteSet } from "svelte/reactivity";
  import Icon from "../editors/Icon.svelte";
  import { marquee } from "../../lib/marquee";
  import { lang, t } from "../../lib/i18n";
  import {
    formatShortDate,
    isOverdue,
    setTaskMeta,
    toDateStr,
    toggleTaskLine,
    type ExtractedTask,
  } from "../../lib/tasks/taskMeta";
  import { describeRecurrence, parseRecurrence } from "../../lib/tasks/recurrence";
  import { taskSheet } from "../../lib/tasks/taskSheet.svelte";
  import { vaultTasks, type NoteTasks } from "../../lib/tasks/vaultTasks.svelte";
  import { longPressDrag } from "../../lib/tasks/longPressDrag";

  interface Props {
    activeId: string | null;
    onOpenTask: (noteId: string, line: number, raw: string) => void;
    onError: (msg: string) => void;
  }
  let { activeId, onOpenTask, onError }: Props = $props();

  type Filter = "open" | "done";
  let filter = $state<Filter>("open");
  let query = $state("");
  const collapsed = new SvelteSet<string>();
  // Ticked here a moment ago: they stay listed (struck through) so a mis-tap can be undone.
  const justToggled = new SvelteSet<string>();

  const words = $derived({
    today: t("tasks.today"),
    tomorrow: t("tasks.tomorrow"),
    yesterday: t("tasks.yesterday"),
  });

  const keyOf = (noteId: string, tk: ExtractedTask): string => `${noteId}|${tk.text}`;

  const groups = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase(lang);
    const out: { note: NoteTasks; tasks: ExtractedTask[] }[] = [];
    for (const note of Object.values(vaultTasks.byNote)) {
      const titleHit = q !== "" && note.title.toLocaleLowerCase(lang).includes(q);
      const tasks = note.tasks.filter((tk) => {
        const wanted =
          filter === "open"
            ? !tk.checked || justToggled.has(keyOf(note.noteId, tk))
            : tk.checked || justToggled.has(keyOf(note.noteId, tk));
        return wanted && (!q || titleHit || tk.text.toLocaleLowerCase(lang).includes(q));
      });
      if (tasks.length) out.push({ note, tasks });
    }
    return out.sort((a, b) => a.note.title.localeCompare(b.note.title, lang));
  });

  const totals = $derived.by(() => {
    let open = 0;
    let overdue = 0;
    for (const n of Object.values(vaultTasks.byNote)) {
      for (const tk of n.tasks) {
        if (tk.checked) continue;
        open++;
        if (isOverdue(tk.meta)) overdue++;
      }
    }
    return { open, overdue };
  });

  function setFilter(f: Filter): void {
    filter = f;
    justToggled.clear();
  }

  async function toggle(note: NoteTasks, tk: ExtractedTask): Promise<void> {
    const key = keyOf(note.noteId, tk);
    justToggled.add(key);
    try {
      await vaultTasks.editTask(note.noteId, tk, (line) =>
        toggleTaskLine(line, !tk.checked, toDateStr(new Date())),
      );
    } catch (e) {
      justToggled.delete(key);
      onError(String(e).includes("task-moved") ? t("tasks.moved") : String(e));
    }
  }

  function editMeta(note: NoteTasks, tk: ExtractedTask): void {
    taskSheet.open({
      text: tk.text,
      meta: tk.meta,
      apply: async (meta) => {
        try {
          await vaultTasks.editTask(note.noteId, tk, (line) => setTaskMeta(line, meta));
        } catch (e) {
          onError(String(e).includes("task-moved") ? t("tasks.moved") : String(e));
        }
      },
    });
  }

  // Press and hold ⋮ to drag a task to another place in its note.
  let drop = $state<{ noteId: string; line: number; after: boolean } | null>(null);
  let listEl = $state<HTMLDivElement>();

  function dragTask(node: HTMLElement, arg: { note: NoteTasks; tk: ExtractedTask }) {
    let { note, tk } = arg;
    const off = longPressDrag(node, {
      label: () => tk.text,
      scroller: () => listEl ?? null,
      onTap: () => editMeta(note, tk),
      onStart: () => true,
      onMove: (x, y) => {
        const row = document
          .elementsFromPoint(x, y)
          .find((el) => el instanceof HTMLElement && el.classList.contains("task-row")) as
          HTMLElement | undefined;
        if (!row || row.dataset.note !== note.noteId) {
          drop = null;
          return;
        }
        const r = row.getBoundingClientRect();
        drop = {
          noteId: note.noteId,
          line: Number(row.dataset.line),
          after: y > r.top + r.height / 2,
        };
      },
      onEnd: (dropped) => {
        const d = drop;
        drop = null;
        if (!dropped || !d) return;
        const target = vaultTasks.byNote[d.noteId]?.tasks.find((x) => x.line === d.line);
        if (!target || target.line === tk.line) return;
        vaultTasks.moveTask(d.noteId, tk, target, d.after).catch((e) => {
          onError(String(e).includes("task-moved") ? t("tasks.moved") : String(e));
        });
      },
    });
    return {
      update(next: { note: NoteTasks; tk: ExtractedTask }) {
        ({ note, tk } = next);
      },
      destroy: off,
    };
  }

  function toggleGroup(id: string): void {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
  }
</script>

<div class="tasks-view">
  <div class="tasks-head">
    <input class="tasks-search" placeholder={t("tasks.filter")} bind:value={query} />
    <div class="seg tasks-seg" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={filter === "open"}
        class:active={filter === "open"}
        onclick={() => setFilter("open")}>{t("tasks.open")}</button
      >
      <button
        type="button"
        role="tab"
        aria-selected={filter === "done"}
        class:active={filter === "done"}
        onclick={() => setFilter("done")}>{t("tasks.done")}</button
      >
    </div>
    <div class="tasks-summary">
      {t("tasks.summary", { n: totals.open })}
      {#if totals.overdue}<span class="tasks-overdue-count"
          >· {t("tasks.summary.overdue", { n: totals.overdue })}</span
        >{/if}
    </div>
  </div>

  <div class="tree tasks-list" bind:this={listEl}>
    {#each groups as g (g.note.noteId)}
      {@const isCollapsed = collapsed.has(g.note.noteId)}
      <section class="task-group">
        <div class="task-group-head" class:active={g.note.noteId === activeId}>
          <button
            type="button"
            class="task-group-toggle"
            aria-expanded={!isCollapsed}
            onclick={() => toggleGroup(g.note.noteId)}
          >
            <Icon name={isCollapsed ? "chevron-right" : "chevron-down"} size={14} />
            <span class="tree-title" use:marquee
              ><span class="marquee-inner">{g.note.title}</span></span
            >
            <span class="badge md">{g.tasks.length}</span>
          </button>
          <button
            type="button"
            class="desktop-tool-btn"
            title={t("tasks.openNote")}
            aria-label={t("tasks.openNote")}
            onclick={() => onOpenTask(g.note.noteId, -1, "")}
          >
            <Icon name="external-link" size={14} />
          </button>
        </div>
        {#if !isCollapsed}
          <ul class="task-rows">
            {#each g.tasks as tk (tk.line + tk.raw)}
              {@const overdue = !tk.checked && isOverdue(tk.meta)}
              <li
                class="task-row"
                class:checked={tk.checked}
                class:drop-before={drop?.noteId === g.note.noteId &&
                  drop.line === tk.line &&
                  !drop.after}
                class:drop-after={drop?.noteId === g.note.noteId &&
                  drop.line === tk.line &&
                  drop.after}
                data-note={g.note.noteId}
                data-line={tk.line}
                style:--indent={tk.indent.length}
              >
                <input
                  type="checkbox"
                  class="cm-task-checkbox"
                  checked={tk.checked}
                  aria-label={tk.text}
                  onchange={() => void toggle(g.note, tk)}
                />
                <button
                  type="button"
                  class="task-row-main"
                  title={t("tasks.goTo")}
                  onclick={() => onOpenTask(g.note.noteId, tk.line, tk.raw)}
                >
                  <span class="task-row-text">{tk.text || "…"}</span>
                  {#if tk.meta.due || tk.meta.remind || tk.meta.repeat}
                    <span class="task-row-meta">
                      {#if tk.meta.due}
                        <span class="task-row-chip" class:overdue>
                          <Icon name="calendar" size={12} />
                          {formatShortDate(tk.meta.due, lang, words)}{tk.meta.dueTime
                            ? ` ${tk.meta.dueTime}`
                            : ""}
                        </span>
                      {/if}
                      {#if tk.meta.repeat}
                        {@const rule = parseRecurrence(tk.meta.repeat)}
                        <span class="task-row-chip" title={t("tasks.repeat")}>
                          <Icon name="repeat" size={12} />
                          {rule ? describeRecurrence(rule, lang) : tk.meta.repeat}
                        </span>
                      {/if}
                      {#if tk.meta.remind}
                        <span class="task-row-chip">
                          <Icon name="alarm" size={12} />
                          {tk.meta.remind.split(" ")[0] === tk.meta.due
                            ? tk.meta.remind.split(" ")[1]
                            : `${formatShortDate(tk.meta.remind.split(" ")[0], lang, words)} ${
                                tk.meta.remind.split(" ")[1]
                              }`}
                        </span>
                      {/if}
                    </span>
                  {/if}
                </button>
                <button
                  type="button"
                  class="desktop-tool-btn task-row-menu"
                  title={t("tasks.menuDrag")}
                  aria-label={t("tasks.menu")}
                  use:dragTask={{ note: g.note, tk }}
                >
                  <Icon name="dots" size={16} />
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}

    {#if groups.length === 0}
      <div class="tasks-empty">
        {#if vaultTasks.loading}
          {t("tasks.loading")}
        {:else}
          <Icon name="task-alt" size={36} />
          <p>
            {query.trim()
              ? t("drawer.noResults")
              : filter === "open"
                ? t("tasks.empty.open")
                : t("tasks.empty.done")}
          </p>
          {#if filter === "open" && !query.trim()}<p class="tasks-empty-hint">
              {t("tasks.empty.hint")}
            </p>{/if}
        {/if}
      </div>
    {/if}
  </div>
</div>
