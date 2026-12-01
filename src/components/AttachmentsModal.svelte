<script lang="ts">
  import { onMount } from "svelte";
  import { pushBackHandler } from "../lib/backStack";
  import Icon from "./editors/Icon.svelte";
  import { t } from "../lib/i18n";
  import { formatError } from "../lib/vault/tree";
  import type { AttachmentItemDto } from "../lib/ipc/types";
  import { call, readAttachment } from "../lib/ipc/commands";

  interface Props {
    onOpenNote: (noteId: string) => void;
    onClose: () => void;
    embedded?: boolean;
  }

  let { onOpenNote, onClose, embedded = false }: Props = $props();

  let root: HTMLDivElement;
  let items = $state<AttachmentItemDto[]>([]);
  let loading = $state(true);
  let error = $state("");
  let filter = $state<"all" | "images" | "orphans">("all");
  let searchQuery = $state("");
  let pendingDelete = $state<AttachmentItemDto | null>(null);
  let pendingDeleteOrphans = $state(false);
  let copiedPath = $state("");
  let previews = $state<Record<string, string>>({});
  let failedPreviews = $state<Record<string, boolean>>({});

  function isImage(filename: string): boolean {
    const ext = filename.split(".").pop()?.toLowerCase() ?? "";
    return ["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico"].includes(ext);
  }

  function getMime(filename: string): string {
    const ext = filename.split(".").pop()?.toLowerCase() ?? "";
    switch (ext) {
      case "png":
        return "image/png";
      case "jpg":
      case "jpeg":
        return "image/jpeg";
      case "webp":
        return "image/webp";
      case "gif":
        return "image/gif";
      case "svg":
        return "image/svg+xml";
      case "ico":
        return "image/x-icon";
      default:
        return "application/octet-stream";
    }
  }

  async function loadAttachments(): Promise<void> {
    loading = true;
    error = "";
    try {
      items = await call("attachment_list");
      void loadPreviews();
    } catch (e) {
      error = formatError(e);
    } finally {
      loading = false;
    }
  }

  async function loadPreviews(): Promise<void> {
    const imageItems = items.filter((it) => isImage(it.filename) && !previews[it.path]);
    for (const it of imageItems) {
      try {
        const u8 = await readAttachment(it.path);
        const mime = getMime(it.filename);
        const blob = new Blob([u8], { type: mime });
        const url = URL.createObjectURL(blob);
        previews = { ...previews, [it.path]: url };
      } catch {
        // Skip unreadable preview
      }
    }
  }

  async function deleteAttachment(item: AttachmentItemDto): Promise<void> {
    error = "";
    try {
      await call("attachment_delete", { path: item.path });
      if (previews[item.path]) {
        URL.revokeObjectURL(previews[item.path]);
        const copy = { ...previews };
        delete copy[item.path];
        previews = copy;
      }
      pendingDelete = null;
      await loadAttachments();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function deleteOrphans(): Promise<void> {
    error = "";
    try {
      await call("attachment_delete_orphans");
      pendingDeleteOrphans = false;
      await loadAttachments();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function copyEmbed(filename: string): Promise<void> {
    const tag = `![[${filename}]]`;
    try {
      await navigator.clipboard.writeText(tag);
      copiedPath = filename;
      setTimeout(() => {
        if (copiedPath === filename) copiedPath = "";
      }, 2000);
    } catch (e) {
      error = t("att.copyFailed", { msg: formatError(e) });
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let imagesCount = $derived(items.filter((it) => isImage(it.filename)).length);
  let orphansCount = $derived(items.filter((it) => it.is_orphan).length);

  let filteredItems = $derived(
    items.filter((it) => {
      if (filter === "images" && !isImage(it.filename)) return false;
      if (filter === "orphans" && !it.is_orphan) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = it.filename.toLowerCase().includes(q);
        const matchesRef = it.referencing_notes.some((r) => r.title.toLowerCase().includes(q));
        if (!matchesName && !matchesRef) return false;
      }
      return true;
    }),
  );

  function onDocMousedown(e: MouseEvent): void {
    if (!embedded && root && !root.contains(e.target as Node)) onClose();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (!embedded && e.key === "Escape") onClose();
  }

  onMount(() => {
    void loadAttachments();
    return () => {
      for (const url of Object.values(previews)) {
        URL.revokeObjectURL(url);
      }
    };
  });

  onMount(() => {
    if (embedded) return;
    return pushBackHandler(() => (onClose(), true));
  });
</script>

<svelte:window onmousedown={onDocMousedown} onkeydown={onKeydown} />

<div class:modal-overlay={!embedded} class:settings-embedded-host={embedded}>
  <div
    class="modal attachments-modal"
    class:settings-embedded-modal={embedded}
    bind:this={root}
    role={embedded ? "region" : "dialog"}
    aria-label={t("app.attachments")}
  >
    {#if !embedded}
      <div class="modal-header">
        <h2>{t("att.title", { n: items.length })}</h2>
        <button class="icon-btn" onclick={onClose} aria-label={t("common.close")}>✕</button>
      </div>
    {/if}

    <div class="modal-body attachments-body">
      <div class="attachments-toolbar">
        <div class="attachments-tabs">
          <button
            type="button"
            class="att-tab-btn"
            class:active={filter === "all"}
            onclick={() => (filter = "all")}
          >
            {t("att.all", { n: items.length })}
          </button>
          <button
            type="button"
            class="att-tab-btn"
            class:active={filter === "images"}
            onclick={() => (filter = "images")}
          >
            {t("att.images", { n: imagesCount })}
          </button>
          <button
            type="button"
            class="att-tab-btn"
            class:active={filter === "orphans"}
            onclick={() => (filter = "orphans")}
          >
            {t("att.orphans", { n: orphansCount })}
          </button>
        </div>

        {#if orphansCount > 0}
          <button
            type="button"
            class="danger-btn small"
            onclick={() => (pendingDeleteOrphans = true)}
          >
            {t("att.deleteOrphans", { n: orphansCount })}
          </button>
        {/if}
      </div>

      <div class="attachments-search">
        <input
          type="text"
          placeholder={t("att.search")}
          bind:value={searchQuery}
        />
      </div>

      {#if error}
        <div class="error-banner">{error}</div>
      {/if}

      {#if pendingDelete}
        <div class="vault-delete-confirm">
          <strong>{t("att.confirmDelete", { name: pendingDelete.filename })}</strong>
          {#if !pendingDelete.is_orphan}
            <p>{t("att.inUse", { n: pendingDelete.referencing_notes.length })}</p>
          {:else}
            <p>{t("att.isOrphan")}</p>
          {/if}
          <div class="vault-delete-actions">
            <button type="button" class="trash-btn" onclick={() => (pendingDelete = null)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              class="danger-btn"
              onclick={() => void deleteAttachment(pendingDelete!)}
            >
              {t("att.confirmDelete.yes")}
            </button>
          </div>
        </div>
      {/if}

      {#if pendingDeleteOrphans}
        <div class="vault-delete-confirm">
          <strong>{t("att.confirmOrphans", { n: orphansCount })}</strong>
          <p>
            {t("att.confirmOrphans.body")} <strong>{t("trash.cannotUndo")}</strong>
          </p>
          <div class="vault-delete-actions">
            <button type="button" class="trash-btn" onclick={() => (pendingDeleteOrphans = false)}>
              {t("common.cancel")}
            </button>
            <button type="button" class="danger-btn" onclick={() => void deleteOrphans()}>
              {t("att.confirmOrphans.yes")}
            </button>
          </div>
        </div>
      {/if}

      {#if loading}
        <div class="list-caption">{t("att.loading")}</div>
      {:else if items.length === 0}
        <div class="trash-empty">
          <Icon name="attachment" size={28} />
          <span>{t("att.none")} <code>attachments/</code>.</span>
        </div>
      {:else if filteredItems.length === 0}
        <div class="trash-empty">
          <span>{t("att.noMatch")}</span>
        </div>
      {:else}
        <div class="attachments-grid">
          {#each filteredItems as item (item.att_id)}
            <div class="attachment-card" class:is-orphan={item.is_orphan}>
              <div class="att-preview">
                {#if previews[item.path] && !failedPreviews[item.path]}
                  <img
                    src={previews[item.path]}
                    alt={item.filename}
                    loading="lazy"
                    onerror={() => {
                      failedPreviews = { ...failedPreviews, [item.path]: true };
                    }}
                  />
                {:else if isImage(item.filename)}
                  <div class="att-placeholder">🖼️</div>
                {:else}
                  <div class="att-placeholder">📄</div>
                {/if}
              </div>

              <div class="att-meta">
                <span class="att-filename" title={item.filename}>{item.filename}</span>
                <span class="att-size">{formatBytes(item.file_size)}</span>

                <div class="att-status">
                  {#if item.is_orphan}
                    <span class="badge orphan-badge">{t("att.orphanBadge")}</span>
                  {:else}
                    <span class="att-refs-label">{t("att.usedIn")}</span>
                    <div class="att-refs-list">
                      {#each item.referencing_notes as ref (ref.note_id)}
                        <button
                          type="button"
                          class="att-ref-pill"
                          title={t("att.openNote", { title: ref.title })}
                          onclick={() => {
                            onOpenNote(ref.note_id);
                            onClose();
                          }}
                        >
                          📄 {ref.title}
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
              </div>

              <div class="att-actions">
                <button
                  type="button"
                  class="trash-btn small"
                  title={t("att.copySyntax", { name: item.filename })}
                  onclick={() => void copyEmbed(item.filename)}
                >
                  {copiedPath === item.filename ? t("common.copied") : t("att.copyEmbed")}
                </button>
                <button
                  type="button"
                  class="trash-btn danger small"
                  title={t("att.delete")}
                  onclick={() => (pendingDelete = item)}
                  aria-label={t("tree.delete")}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    {#if !embedded}
      <div class="modal-footer">
        <button type="button" class="primary" onclick={onClose}>{t("common.close")}</button>
      </div>
    {/if}
  </div>
</div>
