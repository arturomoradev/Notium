<script lang="ts">
  import { onMount } from "svelte";
  import { pushBackHandler } from "../lib/backStack";
  import { call } from "../lib/ipc/commands";
  import Icon from "./editors/Icon.svelte";
  import { t } from "../lib/i18n";
  import { formatError } from "../lib/vault/tree";
  import type { VaultBackupBundleDto, VaultInfoDto, VaultProfileDto } from "../lib/ipc/types";

  interface Props {
    currentVault: VaultInfoDto | null;
    isDesktop: boolean;
    firstRun?: boolean;
    onSwitched: (info: VaultInfoDto) => void;
    onClose: () => void;
  }

  let {
    currentVault,
    isDesktop,
    firstRun = false,
    onRestoredOrSwitched,
    onSwitched,
    onClose,
  }: Props & { onRestoredOrSwitched?: () => void } = $props();

  let root: HTMLDivElement;
  let profiles = $state<VaultProfileDto[]>([]);
  let initialVaultName = $state("");
  let newVaultName = $state("");
  let customPath = $state("");
  let error = $state("");
  let statusMsg = $state("");
  let importInput = $state<HTMLInputElement>();

  // Export progress state
  let exporting = $state(false);
  let exportProgress = $state(0);
  let exportStage = $state("");

  // Delete confirmation state
  let pendingDeleteVault = $state<VaultProfileDto | null>(null);

  // Move-to-another-folder state (desktop)
  let pendingMove = $state<{ path: string; provider: string | null } | null>(null);
  let moving = $state(false);

  /** Errors from `vault_move` come as `vault_move:<key>`; show their own message. */
  function moveError(e: unknown): string {
    const detail = (e as { detail?: unknown } | null)?.detail;
    if (typeof detail === "string" && detail.startsWith("vault_move:")) {
      const key = `vault.move.err.${detail.slice("vault_move:".length)}`;
      const msg = t(key as Parameters<typeof t>[0]);
      if (msg !== key) return msg;
    }
    return formatError(e);
  }

  interface AndroidStorageBridge {
    hasStorageAccess: () => boolean;
    requestStorageAccess: () => void;
    pickVaultFolder: () => void;
  }

  /** The Android bridge for a vault in shared storage (absent on desktop and web). */
  function androidStorage(): AndroidStorageBridge | null {
    const bridge = (window as unknown as { NotiumAndroid?: Partial<AndroidStorageBridge> })
      .NotiumAndroid;
    return bridge?.pickVaultFolder && bridge.hasStorageAccess && bridge.requestStorageAccess
      ? (bridge as AndroidStorageBridge)
      : null;
  }
  const canPickPhoneFolder = $derived(!isDesktop && androidStorage() !== null);

  /** Waits for one `notium:android-*` answer from MainActivity. */
  function nextAndroidEvent<T>(name: string, start: () => void): Promise<T> {
    return new Promise((resolve) => {
      const handler = (ev: Event) => {
        window.removeEventListener(name, handler);
        resolve((ev as CustomEvent<T>).detail);
      };
      window.addEventListener(name, handler);
      start();
    });
  }

  // Android: explanation shown before asking for "All files access".
  let askingStorage = $state(false);

  // First run, after the name: keep the notes inside Notium or in a chosen folder.
  let locationStep = $state(false);
  /** The welcome flow is still running: the dialog cannot be dismissed. */
  const welcoming = $derived(firstRun || locationStep);

  function keepInternal(): void {
    locationStep = false;
    onClose();
  }

  async function grantStorageAndPick(): Promise<void> {
    const bridge = androidStorage();
    if (!bridge) return;
    askingStorage = false;
    const res = await nextAndroidEvent<{ granted: boolean }>("notium:android-storage-access", () =>
      bridge.requestStorageAccess(),
    );
    if (!res?.granted) {
      statusMsg = t("vault.phone.denied");
      return;
    }
    await pickPhoneFolder();
  }

  async function pickPhoneFolder(): Promise<void> {
    const bridge = androidStorage();
    if (!bridge) return;
    const res = await nextAndroidEvent<{ path: string | null; error?: string }>(
      "notium:android-vault-folder",
      () => bridge.pickVaultFolder(),
    );
    if (res?.path) {
      await offerTarget(res.path, null);
    } else if (res?.error === "not_internal" || res?.error === "not_local") {
      error = t("vault.phone.notInternal");
    }
  }

  // A picked folder that already is a Notium vault (e.g. left by an earlier install).
  let pendingOpen = $state<string | null>(null);

  /** Confirm moving into `path`, or opening it when it already is a vault. */
  async function offerTarget(path: string, provider: string | null): Promise<void> {
    if (await call("vault_is_vault", { path })) pendingOpen = path;
    else pendingMove = { path, provider };
  }

  async function openExistingVault(): Promise<void> {
    const path = pendingOpen;
    if (!path) return;
    pendingOpen = null;
    locationStep = false;
    await switchVault(path);
  }

  async function pickMoveTarget(): Promise<void> {
    error = "";
    statusMsg = "";
    try {
      if (!isDesktop) {
        // Without shared-storage access, explain first; the vault stays private if refused.
        if (androidStorage()?.hasStorageAccess()) await pickPhoneFolder();
        else askingStorage = true;
        return;
      }
      const selected = await call("vault_pick_folder", { title: t("vault.move.pick") });
      if (!selected) return;
      const provider = await call("vault_cloud_provider", { path: selected });
      await offerTarget(selected, provider);
    } catch (e) {
      error = formatError(e);
    }
  }

  async function confirmMove(): Promise<void> {
    const target = pendingMove;
    if (!target || moving) return;
    error = "";
    statusMsg = "";
    moving = true;
    try {
      const res = await call("vault_move", { path: target.path });
      pendingMove = null;
      await loadProfiles();
      onSwitched(res.info);
      statusMsg = res.original_removed
        ? t("vault.moved", { path: res.info.root })
        : t("vault.moved.leftover", { path: res.info.root, old: res.old_root });
      if (locationStep && res.original_removed) keepInternal();
    } catch (e) {
      error = moveError(e);
      pendingMove = null;
    } finally {
      moving = false;
    }
  }

  async function loadProfiles(): Promise<void> {
    try {
      profiles = await call("vault_list_profiles");
    } catch (e) {
      error = formatError(e);
    }
  }

  async function saveInitialVaultName(): Promise<void> {
    const trimmed = initialVaultName.trim();
    if (!trimmed) {
      error = t("vault.nameRequired");
      return;
    }
    error = "";
    statusMsg = "";
    try {
      const info = await call("vault_rename_current", { name: trimmed });
      await loadProfiles();
      // Next first-run step: where the notes are kept (only where a folder can be picked).
      if (isDesktop || canPickPhoneFolder) locationStep = true;
      onSwitched(info);
      if (!locationStep) onClose();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function switchVault(path: string): Promise<void> {
    error = "";
    statusMsg = "";
    try {
      const info = await call("vault_open", { path });
      await loadProfiles();
      onSwitched(info);
      onClose();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function createNamedVault(): Promise<void> {
    const trimmed = newVaultName.trim();
    if (!trimmed) return;
    error = "";
    statusMsg = "";
    try {
      const info = await call("vault_create_named", { name: trimmed });
      newVaultName = "";
      await loadProfiles();
      onSwitched(info);
      onClose();
    } catch (e) {
      error = formatError(e);
    }
  }

  async function confirmDeleteVault(): Promise<void> {
    const target = pendingDeleteVault;
    if (!target) return;
    error = "";
    statusMsg = "";
    try {
      const nextInfo = await call("vault_delete_profile", { path: target.path });
      pendingDeleteVault = null;
      await loadProfiles();
      onSwitched(nextInfo);
      statusMsg = t("vault.deleted", { name: target.name });
    } catch (e) {
      error = formatError(e);
      pendingDeleteVault = null;
    }
  }

  async function openCustomPath(): Promise<void> {
    const trimmed = customPath.trim();
    if (!trimmed) return;
    await switchVault(trimmed);
  }

  async function browseFolder(): Promise<void> {
    error = "";
    try {
      const selected = await call("vault_pick_folder", { title: t("vault.pickFolder") });
      if (selected) {
        customPath = selected;
        await switchVault(selected);
      }
    } catch (e) {
      error = formatError(e);
    }
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function saveWithAndroidBridge(
    filename: string,
    jsonContent: string,
  ): Promise<{ ok: boolean; message: string }> {
    const bridge = (
      window as unknown as { NotiumAndroid?: { saveJsonDocument: (f: string, c: string) => void } }
    ).NotiumAndroid;
    if (!bridge?.saveJsonDocument) {
      return { ok: false, message: t("vault.unavailable") };
    }
    return new Promise((resolve) => {
      const handler = (ev: Event) => {
        window.removeEventListener("notium:android-export-result", handler);
        const detail = (ev as CustomEvent<{ ok: boolean; message: string }>).detail;
        resolve(detail ?? { ok: false, message: "Cancelado" });
      };
      window.addEventListener("notium:android-export-result", handler);
      bridge.saveJsonDocument(filename, jsonContent);
    });
  }

  async function exportVault(): Promise<void> {
    if (exporting) return;
    error = "";
    statusMsg = "";
    exporting = true;
    exportProgress = 8;
    exportStage = t("vault.export.collecting");

    try {
      const bundle = await call("vault_export_bundle");
      const total = Math.max(1, bundle.entries.length);

      for (let i = 0; i < bundle.entries.length; i++) {
        const entry = bundle.entries[i];
        const shortName = entry.rel_path.split("/").pop() ?? entry.rel_path;
        exportProgress = Math.round(15 + ((i + 1) / total) * 65);
        exportStage = `Empaquetando (${i + 1}/${bundle.entries.length}): ${shortName}`;
        await sleep(Math.min(45, Math.max(12, Math.floor(240 / total))));
      }

      exportProgress = 88;
      exportStage = t("vault.export.generating");
      await sleep(60);
      const json = JSON.stringify(bundle, null, 2);
      const filename = `${bundle.vault_name}-backup-${bundle.exported_at}.notium.json`;

      exportProgress = 95;
      exportStage = t("vault.export.choose");

      // 1. Native Android Storage Access Framework (ACTION_CREATE_DOCUMENT)
      const hasAndroidBridge = Boolean(
        (window as unknown as { NotiumAndroid?: { saveJsonDocument?: unknown } }).NotiumAndroid
          ?.saveJsonDocument,
      );
      if (hasAndroidBridge) {
        const res = await saveWithAndroidBridge(filename, json);
        if (!res.ok) {
          exportStage = "";
          statusMsg = t("vault.export.cancelled");
          return;
        }
        exportProgress = 100;
        exportStage = t("vault.export.done");
        statusMsg = t("vault.export.savedNative", { n: bundle.entries.length });
        return;
      }

      // 2. Desktop File System Access API (Windows Explorer "Save As" picker)
      const savePicker = (
        window as unknown as {
          showSaveFilePicker?: (opts: unknown) => Promise<{
            createWritable: () => Promise<{
              write: (d: string) => Promise<void>;
              close: () => Promise<void>;
            }>;
          }>;
        }
      ).showSaveFilePicker;

      if (typeof savePicker === "function") {
        try {
          const handle = await savePicker({
            suggestedName: filename,
            types: [
              {
                description: t("vault.export.fileType"),
                accept: { "application/json": [".json"] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(json);
          await writable.close();
          exportProgress = 100;
          exportStage = t("vault.export.done");
          statusMsg = t("vault.export.savedPicker", { n: bundle.entries.length });
          return;
        } catch (pickerErr) {
          const msg = String(pickerErr);
          if (
            msg.includes("AbortError") ||
            msg.toLowerCase().includes("aborted") ||
            msg.toLowerCase().includes("cancel")
          ) {
            statusMsg = t("vault.export.cancelled");
            return;
          }
          throw pickerErr;
        }
      }

      // 3. Fallback browser download
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      exportProgress = 100;
      statusMsg = t("vault.export.downloaded", { file: filename, n: bundle.entries.length });
    } catch (e) {
      error = formatError(e);
    } finally {
      setTimeout(() => {
        exporting = false;
      }, 450);
    }
  }

  async function importVaultFile(file?: File): Promise<void> {
    if (!file) return;
    error = "";
    statusMsg = "";
    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as VaultBackupBundleDto;
      const info = await call("vault_import_bundle", { bundle });
      statusMsg = t("vault.imported", { n: bundle.entries.length, name: info.name });
      onSwitched(info);
      onRestoredOrSwitched?.();
    } catch (e) {
      error = formatError(e);
    }
  }

  function onDocMousedown(e: MouseEvent): void {
    if (welcoming) return;
    if (root && !root.contains(e.target as Node)) onClose();
  }

  onMount(() => {
    void loadProfiles();
  });

  onMount(() => pushBackHandler(() => (welcoming ? false : (onClose(), true))));
</script>

<svelte:window onmousedown={onDocMousedown} />

{#snippet moveFlow()}
  {#if pendingOpen}
    <div class="vault-delete-confirm vault-move-confirm">
      <strong>{t("vault.existing.title")}</strong>
      <p><code>{pendingOpen}</code></p>
      <p>{t("vault.existing.body", { name: currentVault?.name ?? "Notium" })}</p>
      <div class="vault-delete-actions">
        <button type="button" class="trash-btn" onclick={() => (pendingOpen = null)}>
          {t("common.cancel")}
        </button>
        <button type="button" class="primary" onclick={() => void openExistingVault()}>
          {t("vault.existing.open")}
        </button>
      </div>
    </div>
  {:else if askingStorage}
    <div class="vault-delete-confirm vault-move-confirm">
      <strong>{t("vault.phone.permTitle")}</strong>
      <p>{t("vault.phone.permBody")}</p>
      <div class="vault-delete-actions">
        <button type="button" class="trash-btn" onclick={() => (askingStorage = false)}>
          {t("common.cancel")}
        </button>
        <button type="button" class="primary" onclick={() => void grantStorageAndPick()}>
          {t("vault.phone.permYes")}
        </button>
      </div>
    </div>
  {:else if pendingMove}
    <div class="vault-delete-confirm vault-move-confirm">
      <strong>{t("vault.move.confirm", { name: currentVault?.name ?? "Notium" })}</strong>
      <p><code>{pendingMove.path}</code></p>
      <p>{t("vault.move.confirmBody")}</p>
      {#if pendingMove.provider}
        <p class="vault-move-cloud">
          {t("vault.move.cloud", { provider: pendingMove.provider })}
        </p>
      {/if}
      <div class="vault-delete-actions">
        <button
          type="button"
          class="trash-btn"
          disabled={moving}
          onclick={() => (pendingMove = null)}
        >
          {t("common.cancel")}
        </button>
        <button type="button" class="primary" disabled={moving} onclick={() => void confirmMove()}>
          {moving ? t("vault.moving") : t("vault.move.yes")}
        </button>
      </div>
    </div>
  {:else}
    <div class="vault-input-row">
      <button type="button" class="trash-btn" onclick={() => void pickMoveTarget()}
        >{t("vault.move.button")}</button
      >
    </div>
  {/if}
{/snippet}

<div class="modal-overlay">
  <div class="modal vault-modal" bind:this={root} role="dialog" aria-label={t("vault.title")}>
    <div class="modal-header">
      <h2>
        <Icon name="folder" size={16} />
        {locationStep ? t("vault.where.title") : firstRun ? t("vault.welcome") : t("vault.title")}
      </h2>
      {#if !welcoming}
        <button class="icon-btn" onclick={onClose} aria-label={t("common.close")}
          ><Icon name="x" size={20} /></button
        >
      {/if}
    </div>

    <div class="modal-body vault-body">
      {#if error}
        <div class="error-banner">{error}</div>
      {/if}
      {#if statusMsg}
        <div class="reload-banner">{statusMsg}</div>
      {/if}

      {#if locationStep}
        <div class="vault-section">
          <strong>{t("vault.where.question")}</strong>
          {#if askingStorage || pendingMove || pendingOpen}
            {@render moveFlow()}
          {:else}
            <div class="vault-where-options">
              <button type="button" class="vault-where-option" onclick={keepInternal}>
                <strong>{t("vault.where.internal")}</strong>
                <span class="setting-hint">{t("vault.where.internal.hint")}</span>
              </button>
              <button
                type="button"
                class="vault-where-option"
                onclick={() => void pickMoveTarget()}
              >
                <strong>{t("vault.where.folder")}</strong>
                <span class="setting-hint"
                  >{isDesktop
                    ? t("vault.where.folder.hint")
                    : t("vault.where.folder.hintPhone")}</span
                >
              </button>
            </div>
            <span class="setting-hint">{t("vault.where.later")}</span>
          {/if}
        </div>
      {:else if firstRun}
        <div class="vault-section">
          <strong>{t("vault.firstName")}</strong>
          <span class="setting-hint">{t("vault.firstName.hint")}</span>
          <div class="vault-input-row stacked">
            <input
              type="text"
              placeholder={t("vault.firstName.placeholder")}
              bind:value={initialVaultName}
              onkeydown={(e) => e.key === "Enter" && void saveInitialVaultName()}
            />
            <button type="button" class="primary" onclick={() => void saveInitialVaultName()}>
              {t("vault.start")}
            </button>
          </div>
        </div>
      {:else}
        <div class="vault-section">
          <div class="vault-active-row">
            <div>
              <strong>{t("vault.active", { name: currentVault?.name ?? "Notium" })}</strong>
              <div class="setting-hint">{currentVault?.root ?? ""}</div>
            </div>
          </div>
        </div>

        {#if pendingDeleteVault}
          <div class="vault-delete-confirm">
            <strong>{t("vault.confirmDelete", { name: pendingDeleteVault.name })}</strong>
            <p>
              {t("vault.confirmDelete.before")} <code>{pendingDeleteVault.path}</code>
              {t("vault.confirmDelete.after")}
              <strong>{t("vault.confirmDelete.irreversible")}</strong>
            </p>
            <div class="vault-delete-actions">
              <button type="button" class="trash-btn" onclick={() => (pendingDeleteVault = null)}>
                {t("common.cancel")}
              </button>
              <button type="button" class="danger-btn" onclick={() => void confirmDeleteVault()}>
                {t("vault.confirmDelete.yes")}
              </button>
            </div>
          </div>
        {/if}

        <div class="vault-section">
          <strong>{t("vault.available", { n: profiles.length })}</strong>
          <div class="vault-list">
            {#each profiles as p (p.path)}
              <div class="vault-row" class:active={p.active}>
                <div class="vault-row-info">
                  <strong
                    >{p.name}
                    {#if p.active}<span class="badge md">{t("vault.activeBadge")}</span
                      >{/if}</strong
                  >
                  <span class="trash-meta">{p.path}</span>
                </div>
                <div class="trash-actions">
                  {#if !p.active}
                    <button
                      type="button"
                      class="trash-btn restore"
                      onclick={() => void switchVault(p.path)}
                    >
                      {t("vault.open")}
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="trash-btn danger"
                    title={t("vault.deleteTitle")}
                    onclick={() => (pendingDeleteVault = p)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        </div>

        <div class="vault-section">
          <strong>{t("vault.create")}</strong>
          <div class="vault-input-row">
            <input
              type="text"
              placeholder={t("vault.create.placeholder")}
              bind:value={newVaultName}
              onkeydown={(e) => e.key === "Enter" && void createNamedVault()}
            />
            <button type="button" class="primary" onclick={() => void createNamedVault()}
              >{t("vault.create.button")}</button
            >
          </div>
        </div>

        {#if isDesktop}
          <div class="vault-section">
            <strong>{t("vault.openFolder")}</strong>
            <div class="vault-input-row">
              <input
                type="text"
                placeholder={t("vault.openFolder.placeholder")}
                bind:value={customPath}
                onkeydown={(e) => e.key === "Enter" && void openCustomPath()}
              />
              <button type="button" class="trash-btn" onclick={() => void browseFolder()}
                >{t("vault.browse")}</button
              >
              <button type="button" class="trash-btn restore" onclick={() => void openCustomPath()}
                >{t("vault.openPath")}</button
              >
            </div>
          </div>
        {/if}

        {#if isDesktop || canPickPhoneFolder}
          <div class="vault-section">
            <strong>{isDesktop ? t("vault.move") : t("vault.phone")}</strong>
            <span class="setting-hint"
              >{isDesktop ? t("vault.move.hint") : t("vault.phone.hint")}</span
            >
            {@render moveFlow()}
          </div>
        {/if}

        <div class="vault-section">
          <strong>{t("vault.backup")}</strong>
          <span class="setting-hint">{t("vault.backup.hint")}</span>

          {#if exporting}
            <div class="export-progress-wrap" role="status" aria-live="polite">
              <div class="export-progress-head">
                <span>{exportStage}</span>
                <strong>{exportProgress}%</strong>
              </div>
              <div class="export-progress-bar">
                <div class="export-progress-fill" style="width: {exportProgress}%"></div>
              </div>
            </div>
          {/if}

          <div class="vault-backup-btns">
            <button
              type="button"
              class="trash-btn restore"
              disabled={exporting}
              onclick={() => void exportVault()}
            >
              {exporting ? t("vault.exporting") : t("vault.export")}
            </button>
            <button
              type="button"
              class="trash-btn"
              disabled={exporting}
              onclick={() => importInput?.click()}
            >
              {t("vault.import")}
            </button>
            <input
              bind:this={importInput}
              class="hidden-file"
              type="file"
              accept=".json,application/json"
              onchange={(e) => void importVaultFile(e.currentTarget.files?.[0])}
            />
          </div>
        </div>
      {/if}
    </div>

    {#if !welcoming}
      <div class="modal-footer">
        <button type="button" class="primary" onclick={onClose}>{t("common.close")}</button>
      </div>
    {/if}
  </div>
</div>
