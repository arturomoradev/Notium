<script lang="ts">
  import { onMount } from "svelte";
  import { pushBackHandler } from "../lib/backStack";
  import { call } from "../lib/ipc/commands";
  import Icon from "./editors/Icon.svelte";
  import { lang, t } from "../lib/i18n";
  import { formatError } from "../lib/vault/tree";
  import type { NoteSummaryDto, TrashItemDto } from "../lib/ipc/types";

  interface Props {
    onRestored: (note: NoteSummaryDto) => void;
    onClose: () => void;
    embedded?: boolean;
  }

  let { onRestored, onClose, embedded = false }: Props = $props();

  let root: HTMLDivElement;
  let items = $state<TrashItemDto[]>([]);
  let loading = $state(true);
  let error = $state("");
  let pendingDelete = $state<{ trashId: string; title: string } | null>(null);
  let pendingEmptyTrash = $state(false);

  async function loadTrash(): Promise<void> {
    loading = true;
    error = "";
    try {
      items = await call("trash_list");
    } catch (e) {
      error = formatError(e);
    } finally {
      loading = false;
    }
  }

  async function restoreItem(trashId: string): Promise<void> {
    error = "";
    try {
      const restored = await call("trash_restore", { trashId });
      await loadTrash();
      onRestored(restored);
    } catch (e) {
      error = formatError(e);
    }
  }

  async function confirmDeleteItem(): Promise<void> {
    if (!pendingDelete) return;
    const { trashId } = pendingDelete;
    error = "";
    try {
      await call("trash_delete_item", { trashId });
      pendingDelete = null;
      await loadTrash();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function confirmEmptyTrash(): Promise<void> {
    if (items.length === 0) return;
    error = "";
    try {
      await call("trash_empty");
      pendingEmptyTrash = false;
      items = [];
    } catch (e) {
      error = formatError(e);
    }
  }

  function formatDate(ts: number): string {
    if (!ts) return "";
    try {
      return new Date(ts * 1000).toLocaleString(lang, {
        dateStyle: "short",
        timeStyle: "short",
      });
    } catch {
      return "";
    }
  }

  function onDocMousedown(e: MouseEvent): void {
    if (!embedded && root && !root.contains(e.target as Node)) onClose();
  }

  onMount(() => {
    void loadTrash();
  });

  onMount(() => {
    if (embedded) return;
    return pushBackHandler(() => (onClose(), true));
  });
</script>

<svelte:window onmousedown={onDocMousedown} />

<div class:modal-overlay={!embedded} class:settings-embedded-host={embedded}>
  <div
    class="modal trash-modal"
    class:settings-embedded-modal={embedded}
    bind:this={root}
    role={embedded ? "region" : "dialog"}
    aria-label={t("app.trash")}
  >
    {#if !embedded}
      <div class="modal-header">
        <h2><Icon name="trash" size={16} /> {t("trash.title", { n: items.length })}</h2>
        <button class="icon-btn" onclick={onClose} aria-label={t("common.close")}
          ><Icon name="x" size={20} /></button
        >
      </div>
    {/if}

    <div class="modal-body trash-body">
      <div class="setting-hint">
        {t("trash.hint")}
      </div>
      {#if error}
        <div class="error-banner">{error}</div>
      {/if}

      {#if pendingDelete}
        <div class="vault-delete-confirm">
          <strong>{t("trash.confirmDelete", { title: pendingDelete.title })}</strong>
          <p>
            {t("trash.confirmDelete.body")} <strong>{t("trash.cannotUndo")}</strong>
          </p>
          <div class="vault-delete-actions">
            <button type="button" class="trash-btn" onclick={() => (pendingDelete = null)}>
              {t("common.cancel")}
            </button>
            <button type="button" class="danger-btn" onclick={() => void confirmDeleteItem()}>
              {t("trash.confirmDelete.yes")}
            </button>
          </div>
        </div>
      {/if}

      {#if pendingEmptyTrash}
        <div class="vault-delete-confirm">
          <strong>{t("trash.confirmEmpty", { n: items.length })}</strong>
          <p>
            {t("trash.confirmEmpty.body")} <strong>{t("vault.confirmDelete.irreversible")}</strong>
          </p>
          <div class="vault-delete-actions">
            <button type="button" class="trash-btn" onclick={() => (pendingEmptyTrash = false)}>
              {t("common.cancel")}
            </button>
            <button type="button" class="danger-btn" onclick={() => void confirmEmptyTrash()}>
              {t("trash.confirmEmpty.yes")}
            </button>
          </div>
        </div>
      {/if}

      {#if loading}
        <div class="list-caption">{t("trash.loading")}</div>
      {:else if items.length === 0}
        <div class="trash-empty">
          <Icon name="trash" size={28} />
          <span>{t("trash.empty")}</span>
        </div>
      {:else}
        <div class="trash-list">
          {#each items as item (item.trash_id)}
            <div class="trash-item">
              <strong class="trash-title">{item.title}</strong>
              <dl class="trash-details">
                <div>
                  <dt><Icon name="calendar" size={16} /> {t("trash.deletedAt")}</dt>
                  <dd>{formatDate(item.deleted_at)}</dd>
                </div>
                <div>
                  <dt><Icon name="file" size={16} /> {t("trash.size")}</dt>
                  <dd>{(item.size / 1024).toFixed(1)} KB</dd>
                </div>
                <div>
                  <dt><Icon name="clock" size={16} /> {t("trash.autoDelete")}</dt>
                  <dd>
                    <span class="badge md">
                      {item.days_remaining === 1
                        ? t("trash.oneDayLeft")
                        : t("trash.daysLeft", { n: item.days_remaining })}
                    </span>
                  </dd>
                </div>
              </dl>
              <div class="trash-actions">
                <button
                  type="button"
                  class="trash-btn restore"
                  title={t("trash.restoreTitle")}
                  onclick={() => void restoreItem(item.trash_id)}
                >
                  <Icon name="restore" size={18} />
                  {t("trash.restore")}
                </button>
                <button
                  type="button"
                  class="trash-btn danger"
                  title={t("trash.deleteForever")}
                  onclick={() => (pendingDelete = { trashId: item.trash_id, title: item.title })}
                >
                  <Icon name="trash" size={18} />
                  {t("trash.delete")}
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <div class="modal-footer trash-footer">
      <button
        type="button"
        class="danger-btn"
        disabled={items.length === 0 || pendingEmptyTrash}
        onclick={() => (pendingEmptyTrash = true)}
      >
        {t("trash.emptyButton")}
      </button>
      {#if !embedded}
        <button type="button" class="primary" onclick={onClose}>{t("common.close")}</button>
      {/if}
    </div>
  </div>
</div>
