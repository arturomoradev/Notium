<script lang="ts">
  import { untrack, onMount } from "svelte";
  import { pushBackHandler } from "../lib/backStack";
  import { fade } from "svelte/transition";
  import { cubicBezier, motion } from "../lib/motion";
  import { call } from "../lib/ipc/commands";
  import { listen } from "@tauri-apps/api/event";
  import Icon from "./editors/Icon.svelte";
  import AttachmentsModal from "./AttachmentsModal.svelte";
  import TrashModal from "./TrashModal.svelte";
  import ToolbarConfig from "./editors/ToolbarConfig.svelte";
  import EditorColorsSettings from "./EditorColorsSettings.svelte";
  import { settingsStore } from "../lib/stores/settings.svelte";
  import type { ImageQuality, SettingsDto, SyncStatusDto } from "../lib/ipc/types";
  import { formatError } from "../lib/vault/tree";
  import { lang, languageSetting, setLanguage, t, type LanguageSetting } from "../lib/i18n";
  import { snippets } from "../lib/i18n/snippets";
  import {
    checkForUpdate,
    setUpdateFrequency,
    updateCheckSupported,
    updateFrequency,
    type UpdateFrequency,
    type UpdateInfo,
  } from "../lib/updateCheck";
  import { openExternal } from "../lib/openExternal";
  import { marqueeEnabled, setMarqueeEnabled } from "../lib/marquee";
  import { proofreadEnabled, setProofreadEnabled } from "../lib/proofread/client";
  import ProofreadSettings from "./ProofreadSettings.svelte";
  import {
    CALC_MODES,
    CURRENCIES,
    NUMBER_STYLES,
    calcMode,
    currencyChoice,
    numberStyle,
    setCalcMode,
  } from "./editors/calc/calcSetting";
  import { saveCurrency, saveNumberStyle } from "../lib/stores/numberPrefs";

  type SettingsPage =
    "general" | "colors" | "toolbar" | "proofread" | "sync" | "attachments" | "trash" | "snippets";
  type SettingsTab = "home" | SettingsPage;
  type SnippetSection = "shortcuts" | "callouts" | "markdown";

  interface Props {
    settings: SettingsDto;
    initialTab?: SettingsPage;
    onSave: (settings: SettingsDto) => void;
    onOpenNote: (noteId: string) => void;
    onCreateDemoNotes?: () => void;
    onClose: () => void;
  }

  let {
    settings,
    initialTab = "general",
    onSave,
    onOpenNote,
    onCreateDemoNotes,
    onClose,
  }: Props = $props();

  const settingsOptions: Array<{
    id: SettingsPage;
    icon: string;
    label: string;
    description: string;
  }> = [
    {
      id: "general",
      icon: "settings",
      label: t("settings.page.general"),
      description: t("settings.page.general.desc"),
    },
    {
      id: "colors",
      icon: "palette",
      label: t("settings.page.colors"),
      description: t("settings.page.colors.desc"),
    },
    {
      id: "toolbar",
      icon: "wrench",
      label: t("settings.page.toolbar"),
      description: t("settings.page.toolbar.desc"),
    },
    {
      id: "proofread",
      icon: "pencil",
      label: t("settings.page.proofread"),
      description: t("settings.page.proofread.desc"),
    },
    {
      id: "sync",
      icon: "cloud",
      label: t("settings.page.sync"),
      description: t("settings.page.sync.desc"),
    },
    {
      id: "attachments",
      icon: "attachment",
      label: t("settings.page.attachments"),
      description: t("settings.page.attachments.desc"),
    },
    {
      id: "trash",
      icon: "trash",
      label: t("settings.page.trash"),
      description: t("settings.page.trash.desc"),
    },
    {
      id: "snippets",
      icon: "book",
      label: t("settings.page.snippets"),
      description: t("settings.page.snippets.desc"),
    },
  ];

  // App motion tokens (reduced motion already shortens them).
  const overlayFade = motion("effects-default");
  const fadeIn = { duration: overlayFade.duration, easing: cubicBezier(overlayFade.easing) };
  let root: HTMLDivElement;
  let activeTab = $state<SettingsTab>(
    untrack(() => (initialTab === "general" ? "home" : initialTab)),
  );
  let settingsQuery = $state("");
  const filteredSettingsOptions = $derived(
    settingsOptions.filter((option) => {
      const query = settingsQuery.trim().toLocaleLowerCase(lang);
      return (
        !query || `${option.label} ${option.description}`.toLocaleLowerCase(lang).includes(query)
      );
    }),
  );
  const activeTitle = $derived(
    settingsOptions.find((option) => option.id === activeTab)?.label ?? t("settings.title"),
  );
  let snippetSection = $state<SnippetSection>("callouts");
  let copiedKey = $state("");
  let rebuildingIndex = $state(false);
  let rebuildStatus = $state("");

  // Sync state
  let syncStatus = $state<SyncStatusDto | null>(null);
  let serverUrl = $state("");
  let authToken = $state("");
  let deviceId = $state("");
  let syncVaultId = $state("default");
  let syncEnabled = $state(false);
  let autoSync = $state(true);
  let intervalSecs = $state(20);
  let attachmentsWifiOnly = $state(false);
  // Only Android tells metered networks apart; desktop always counts as Wi-Fi.
  const isAndroid = !!(window as unknown as { NotiumAndroid?: unknown }).NotiumAndroid;
  // The Windows app keeps syncing from the tray and can start with Windows.
  const isWindowsApp = "__TAURI_INTERNALS__" in window && /Windows/i.test(navigator.userAgent);
  let autostart = $state(false);
  let savingSync = $state(false);
  let syncActionMsg = $state("");
  let isSyncingNow = $state(false);

  async function loadSync(): Promise<void> {
    try {
      const st = await call("get_sync_status");
      syncStatus = st;
      serverUrl = st.server_url;
      deviceId = st.device_id;
      syncVaultId = st.vault_id || "default";
      syncEnabled = st.enabled;
      attachmentsWifiOnly = !!st.attachments_wifi_only;
    } catch (e) {
      console.warn("Failed to get sync status", e);
    }
  }

  onMount(() => {
    void loadSync();
    if (isWindowsApp) void call("autostart_get").then((on) => (autostart = on));
    const unlisten = listen<SyncStatusDto>("sync://status-changed", (event) => {
      syncStatus = event.payload;
      serverUrl = event.payload.server_url;
      deviceId = event.payload.device_id;
      syncVaultId = event.payload.vault_id || "default";
      syncEnabled = event.payload.enabled;
      attachmentsWifiOnly = !!event.payload.attachments_wifi_only;
    });
    return () => {
      void unlisten.then((u) => u());
    };
  });

  async function saveSync(): Promise<void> {
    savingSync = true;
    syncActionMsg = "";
    try {
      if (serverUrl.trim().length > 0 && (autoSync || syncEnabled)) {
        syncEnabled = true;
      }
      const updated = await call("configure_sync_server", {
        config: {
          server_url: serverUrl,
          auth_token: authToken,
          device_id: deviceId,
          vault_id: syncVaultId.trim() || "default",
          enabled: syncEnabled,
          auto_sync: autoSync,
          interval_secs: intervalSecs,
          attachments_wifi_only: attachmentsWifiOnly,
        },
      });
      syncStatus = updated;
      syncVaultId = updated.vault_id || "default";
      syncActionMsg = t("sync.saved");
    } catch (e) {
      syncActionMsg = t("sync.saveError", { msg: formatError(e) });
    } finally {
      savingSync = false;
    }
  }

  async function triggerSyncNow(): Promise<void> {
    isSyncingNow = true;
    syncActionMsg = "";
    try {
      const res = await call("sync_now");
      syncStatus = res;
      if (res.state === "error") {
        syncActionMsg = t("common.error", {
          msg: res.last_error ? formatError(res.last_error) : t("sync.failed"),
        });
      } else {
        syncActionMsg = t("sync.done");
      }
    } catch (e) {
      syncActionMsg = t("sync.errorMsg", { msg: formatError(e) });
    } finally {
      isSyncingNow = false;
    }
  }

  async function togglePauseSync(): Promise<void> {
    try {
      if (syncStatus?.state === "paused") {
        syncStatus = await call("resume_sync");
      } else {
        syncStatus = await call("pause_sync");
      }
    } catch (e) {
      syncActionMsg = t("common.error", { msg: formatError(e) });
    }
  }

  async function rebuildIndex(): Promise<void> {
    rebuildingIndex = true;
    rebuildStatus = "";
    try {
      const res = await call("vault_rebuild_index");
      rebuildStatus = t("settings.rebuild.done", {
        scanned: res.scanned,
        updated: res.updated,
        adopted: res.adopted,
      });
    } catch (e) {
      rebuildStatus = t("settings.rebuild.error", { msg: formatError(e) });
    } finally {
      rebuildingIndex = false;
    }
  }

  let sourceMode = $state(untrack(() => settings.source_mode));
  let latexCalc = $state(calcMode());
  let numStyle = $state(numberStyle());
  let currency = $state(currencyChoice());
  let theme = $state<"dark" | "light" | "system">(
    untrack(() =>
      settings.theme === "light" || settings.theme === "system" ? settings.theme : "dark",
    ),
  );
  let fontSize = $state<number>(untrack(() => settings.font_size ?? 15));
  let imageQuality = $state<ImageQuality>(untrack(() => settings.image_quality ?? "1080p"));
  const imageQualities: ImageQuality[] = ["720p", "1080p", "1440p"];
  const language: LanguageSetting = languageSetting();
  const languages: Array<{ id: LanguageSetting; label: string }> = [
    { id: "system", label: t("settings.language.system") },
    { id: "es", label: "Español" },
    { id: "en", label: "English" },
  ];

  let marqueeOn = $state(marqueeEnabled());
  let proofreadOn = $state(proofreadEnabled());
  let updateFreq = $state<UpdateFrequency>(updateFrequency());
  const updateFreqs: UpdateFrequency[] = ["daily", "weekly", "monthly", "manual"];
  let updateStatus = $state("");
  let updateFound = $state<UpdateInfo | null>(null);
  async function checkUpdatesNow(): Promise<void> {
    updateStatus = t("settings.updates.checking");
    updateFound = null;
    try {
      updateFound = await checkForUpdate();
      updateStatus = updateFound
        ? t("app.updateAvailable", { version: updateFound.version })
        : t("settings.updates.upToDate");
    } catch (e) {
      updateStatus = t("settings.updates.failed", { msg: formatError(e) });
    }
  }

  function copySnippet(code: string, key: string): void {
    void navigator.clipboard?.writeText(code);
    copiedKey = key;
    setTimeout(() => {
      if (copiedKey === key) copiedKey = "";
    }, 1500);
  }

  // The colours page has no Save button, so the theme is stored as soon as it is picked.
  async function applyTheme(next: "dark" | "light" | "system"): Promise<void> {
    theme = next;
    try {
      await settingsStore.save({ ...settingsStore.settings, theme: next });
    } catch (e) {
      console.error(formatError(e));
    }
  }

  function save(): void {
    const size = Math.min(32, Math.max(10, Math.round(fontSize || 15)));
    onSave({ source_mode: sourceMode, theme, font_size: size, image_quality: imageQuality });
  }

  function openSettingsPage(page: SettingsPage): void {
    settingsQuery = "";
    activeTab = page;
  }

  function showSettingsHome(): void {
    settingsQuery = "";
    activeTab = "home";
  }

  function onDocMousedown(e: MouseEvent): void {
    if (root && !root.contains(e.target as Node)) onClose();
  }

  // Drag-to-dismiss from the grabber/header (the body keeps native scrolling).
  let dragY = $state(0);
  let dragging = $state(false);
  let dragStartY = 0;
  let dragStartT = 0;
  let dragPointer: number | null = null;

  function onDragStart(e: PointerEvent): void {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    dragPointer = e.pointerId;
    dragStartY = e.clientY;
    dragStartT = e.timeStamp;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onDragMove(e: PointerEvent): void {
    if (e.pointerId !== dragPointer) return;
    const dy = e.clientY - dragStartY;
    if (!dragging && dy < 6) return;
    dragging = true;
    dragY = Math.max(0, dy);
  }

  function onDragEnd(e: PointerEvent): void {
    if (e.pointerId !== dragPointer) return;
    dragPointer = null;
    if (!dragging) return;
    dragging = false;
    const velocity = dragY / Math.max(1, e.timeStamp - dragStartT);
    if (dragY > root.offsetHeight * 0.3 || (dragY > 40 && velocity > 0.5)) {
      dragY = root.offsetHeight;
      setTimeout(onClose, motion("spatial-fast").duration);
    } else {
      dragY = 0;
    }
  }

  onMount(() =>
    pushBackHandler(() => {
      if (activeTab === "home") onClose();
      else showSettingsHome();
      return true;
    }),
  );
</script>

<svelte:window onmousedown={onDocMousedown} />

<div class="modal-overlay settings-overlay" transition:fade={fadeIn}>
  <div
    class="modal settings-modal"
    class:settings-sheet={true}
    class:dragging
    style:translate={dragY ? `0 ${dragY}px` : null}
    bind:this={root}
    role="dialog"
    aria-modal="true"
    aria-label={activeTitle}
    transition:fade={fadeIn}
  >
    <div
      class="settings-drag-zone"
      role="presentation"
      onpointerdown={onDragStart}
      onpointermove={onDragMove}
      onpointerup={onDragEnd}
      onpointercancel={onDragEnd}
    >
      <div class="settings-grabber" aria-hidden="true"></div>
      <div class="modal-header settings-header">
        {#if activeTab === "home"}
          <span class="settings-header-spacer" aria-hidden="true"></span>
        {:else}
          <button
            class="icon-btn settings-back"
            onclick={showSettingsHome}
            aria-label={t("settings.back")}
          >
            <Icon name="chevron-right" size={18} />
          </button>
        {/if}
        <h2>{activeTitle}</h2>
        <button class="icon-btn settings-close" onclick={onClose} aria-label={t("common.close")}
          ><Icon name="x" size={20} /></button
        >
      </div>
    </div>

    <div
      class="modal-body settings-body"
      class:settings-body-embedded={activeTab === "attachments" ||
        activeTab === "trash" ||
        activeTab === "toolbar"}
    >
      {#if activeTab === "home"}
        <div class="settings-home">
          <label class="settings-search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder={t("settings.search")}
              aria-label={t("settings.searchLabel")}
              autocomplete="off"
              bind:value={settingsQuery}
            />
          </label>

          <div class="settings-section-label">{t("settings.options")}</div>
          <div class="settings-option-list">
            {#each filteredSettingsOptions as option (option.id)}
              <button
                type="button"
                class="settings-option"
                onclick={() => openSettingsPage(option.id)}
              >
                <span class="settings-option-icon"><Icon name={option.icon} size={19} /></span>
                <span class="settings-option-copy">
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
                </span>
                <span class="settings-option-chevron"><Icon name="chevron-right" size={16} /></span>
              </button>
            {/each}
            {#if filteredSettingsOptions.length === 0}
              <div class="settings-no-results">{t("settings.noResults")}</div>
            {/if}
          </div>
        </div>
      {:else if activeTab === "general"}
        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.language")}</strong>
            <span class="setting-hint">{t("settings.language.hint")}</span>
          </div>
          <div class="seg">
            {#each languages as l (l.id)}
              <button
                type="button"
                class:active={language === l.id}
                onclick={() => setLanguage(l.id)}>{l.label}</button
              >
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.proofread")}</strong>
            <span class="setting-hint">{t("settings.proofread.hint")}</span>
          </div>
          <button
            type="button"
            class="switch"
            class:on={proofreadOn}
            role="switch"
            aria-checked={proofreadOn}
            aria-label={t("settings.proofread")}
            onclick={() => ((proofreadOn = !proofreadOn), setProofreadEnabled(proofreadOn))}
          >
            <span class="knob"></span>
          </button>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.marquee")}</strong>
            <span class="setting-hint">{t("settings.marquee.hint")}</span>
          </div>
          <button
            type="button"
            class="switch"
            class:on={marqueeOn}
            role="switch"
            aria-checked={marqueeOn}
            aria-label={t("settings.marquee")}
            onclick={() => ((marqueeOn = !marqueeOn), setMarqueeEnabled(marqueeOn))}
          >
            <span class="knob"></span>
          </button>
        </div>

        {#if updateCheckSupported}
          <div class="setting">
            <div class="setting-label">
              <strong>{t("settings.updates")}</strong>
              <span class="setting-hint">{t("settings.updates.hint")}</span>
              <button
                type="button"
                class="trash-btn restore"
                style="align-self: flex-start"
                onclick={() => void checkUpdatesNow()}>{t("settings.updates.checkNow")}</button
              >
              {#if updateStatus}
                <span class="setting-hint" role="status">
                  {updateStatus}
                  {#if updateFound}
                    <a
                      href={updateFound.url}
                      onclick={(e) => (e.preventDefault(), openExternal(updateFound!.url))}
                      >{t("app.updateDownload")}</a
                    >
                  {/if}
                </span>
              {/if}
            </div>
            <div class="seg">
              {#each updateFreqs as f (f)}
                <button
                  type="button"
                  class:active={updateFreq === f}
                  onclick={() => ((updateFreq = f), setUpdateFrequency(f))}
                  >{t(`settings.updates.${f}`)}</button
                >
              {/each}
            </div>
          </div>
        {/if}

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.sourceMode")}</strong>
            <span class="setting-hint">{t("settings.sourceMode.hint")}</span>
          </div>
          <button
            type="button"
            class="switch"
            class:on={sourceMode}
            role="switch"
            aria-checked={sourceMode}
            aria-label={t("settings.sourceMode.label")}
            onclick={() => (sourceMode = !sourceMode)}
          >
            <span class="knob"></span>
          </button>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.latexCalc")}</strong>
            <span class="setting-hint">{t("settings.latexCalc.hint")}</span>
          </div>
          <div class="seg">
            {#each CALC_MODES as m (m)}
              <button
                type="button"
                class:active={latexCalc === m}
                onclick={() => ((latexCalc = m), setCalcMode(m))}
                >{t(`settings.latexCalc.${m}`)}</button
              >
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.numberStyle")}</strong>
            <span class="setting-hint">{t("settings.numberStyle.hint")}</span>
          </div>
          <div class="seg">
            {#each NUMBER_STYLES as s (s)}
              <button
                type="button"
                class:active={numStyle === s}
                onclick={() => ((numStyle = s), saveNumberStyle(s))}
                >{t(`settings.numberStyle.${s}`)}</button
              >
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.currency")}</strong>
            <span class="setting-hint">{t("settings.currency.hint")}</span>
          </div>
          <div class="seg">
            {#each CURRENCIES as c (c)}
              <button
                type="button"
                class:active={currency === c}
                onclick={() => ((currency = c), saveCurrency(c))}
                >{c === "auto" ? t("settings.currency.auto") : c}</button
              >
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.images")}</strong>
            <span class="setting-hint">{t("settings.images.hint")}</span>
          </div>
          <div class="seg">
            {#each imageQualities as q (q)}
              <button
                type="button"
                class:active={imageQuality === q}
                onclick={() => (imageQuality = q)}
              >
                {q}
              </button>
            {/each}
          </div>
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.fontSize")}</strong>
            <span class="setting-hint">{t("settings.fontSize.hint")}</span>
          </div>
          <input
            type="number"
            class="sync-input"
            style="width: 90px;"
            min="10"
            max="32"
            step="1"
            inputmode="numeric"
            bind:value={fontSize}
          />
        </div>

        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.maintenance")}</strong>
            <span class="setting-hint">{t("settings.maintenance.hint")}</span>
          </div>
          <button
            type="button"
            class="trash-btn"
            disabled={rebuildingIndex}
            onclick={() => void rebuildIndex()}
          >
            {rebuildingIndex ? t("settings.rebuilding") : t("settings.rebuild")}
          </button>
        </div>
        {#if rebuildStatus}
          <div
            class="setting-hint"
            style="color: var(--accent); margin-top: -6px; margin-bottom: 6px;"
          >
            {rebuildStatus}
          </div>
        {/if}

        {#if onCreateDemoNotes}
          <div class="setting">
            <div class="setting-label">
              <strong>{t("settings.demo")}</strong>
              <span class="setting-hint">{t("settings.demo.hint")}</span>
            </div>
            <button
              type="button"
              class="trash-btn restore"
              onclick={() => {
                onCreateDemoNotes();
                onClose();
              }}
            >
              {t("settings.demo.button")}
            </button>
          </div>
        {/if}
      {:else if activeTab === "sync"}
        <div class="sync-tab-container">
          <!-- Status Banner Card -->
          <div
            class="sync-status-card"
            class:syncing={syncStatus?.state === "syncing" || isSyncingNow}
            class:error={syncStatus?.state === "error"}
            class:synced={syncStatus?.state === "synced"}
          >
            <div class="sync-status-header">
              <div class="sync-status-title">
                <Icon
                  name={syncStatus?.state === "synced"
                    ? "check"
                    : syncStatus?.state === "syncing" || isSyncingNow
                      ? "sync"
                      : syncStatus?.state === "error"
                        ? "alert"
                        : "cloud"}
                  size={20}
                />
                <div>
                  <strong>
                    {#if syncStatus?.state === "synced"}
                      {t("sync.state.synced")}
                    {:else if syncStatus?.state === "syncing" || isSyncingNow}
                      {t("sync.state.syncing")}
                    {:else if syncStatus?.state === "paused"}
                      {t("sync.state.paused")}
                    {:else if syncStatus?.state === "error"}
                      {t("sync.state.error")}
                    {:else}
                      {t("sync.state.off")}
                    {/if}
                  </strong>
                  <div class="setting-hint">
                    {#if syncStatus?.last_synced_at}
                      {t("sync.lastSync", {
                        time: new Date(syncStatus.last_synced_at * 1000).toLocaleTimeString(lang),
                        pending: syncStatus.pending_ops,
                      })}
                    {:else}
                      {t("sync.pendingLocal", { pending: syncStatus?.pending_ops || 0 })}
                    {/if}
                  </div>
                </div>
              </div>

              <div class="sync-header-actions">
                <button
                  type="button"
                  class="trash-btn"
                  disabled={!syncEnabled || isSyncingNow}
                  onclick={() => void triggerSyncNow()}
                >
                  <Icon name="sync" size={14} />
                  {isSyncingNow ? t("sync.state.syncing") : t("sync.now")}
                </button>
                {#if syncEnabled}
                  <button type="button" class="trash-btn" onclick={() => void togglePauseSync()}>
                    {syncStatus?.state === "paused" ? t("sync.resume") : t("sync.pause")}
                  </button>
                {/if}
              </div>
            </div>

            {#if syncStatus?.last_error}
              <div class="sync-error-banner">
                <Icon name="alert" size={16} />
                <span>{formatError(syncStatus.last_error)}</span>
              </div>
            {/if}
          </div>

          <!-- Settings Form -->
          <div class="setting">
            <div class="setting-label">
              <strong>{t("sync.enable")}</strong>
              <span class="setting-hint">{t("sync.enable.hint")}</span>
            </div>
            <button
              type="button"
              class="switch"
              class:on={syncEnabled}
              role="switch"
              aria-checked={syncEnabled}
              aria-label={t("sync.enable.label")}
              onclick={() => (syncEnabled = !syncEnabled)}
            >
              <span class="knob"></span>
            </button>
          </div>

          <div class="sync-form-group">
            <label class="sync-field-label" for="sync-server-url">
              <strong>{t("sync.serverUrl")}</strong>
              <span class="setting-hint">{t("sync.serverUrl.hint")}</span>
            </label>
            <input
              id="sync-server-url"
              type="url"
              class="sync-input"
              placeholder={t("sync.serverUrl.placeholder")}
              bind:value={serverUrl}
            />
          </div>

          <div class="sync-form-group">
            <label class="sync-field-label" for="sync-auth-token">
              <strong>{t("sync.token")}</strong>
              <span class="setting-hint">{t("sync.token.hint")}</span>
            </label>
            <input
              id="sync-auth-token"
              type="password"
              class="sync-input"
              placeholder={t("sync.token.placeholder")}
              bind:value={authToken}
            />
          </div>

          <div class="sync-form-group">
            <label class="sync-field-label" for="sync-vault-id">
              <strong>{t("sync.vaultId")}</strong>
              <span class="setting-hint">{t("sync.vaultId.hint")}</span>
            </label>
            <input
              id="sync-vault-id"
              type="text"
              class="sync-input"
              placeholder="default"
              bind:value={syncVaultId}
            />
          </div>

          <div class="sync-form-group">
            <label class="sync-field-label" for="sync-device-id">
              <strong>{t("sync.deviceId")}</strong>
              <span class="setting-hint">{t("sync.deviceId.hint")}</span>
            </label>
            <div class="sync-input-row">
              <input
                id="sync-device-id"
                type="text"
                class="sync-input mono"
                value={deviceId}
                readonly
              />
            </div>
          </div>

          <div class="setting">
            <div class="setting-label">
              <strong>{t("sync.auto")}</strong>
              <span class="setting-hint">{t("sync.auto.hint")}</span>
            </div>
            <button
              type="button"
              class="switch"
              class:on={autoSync}
              role="switch"
              aria-checked={autoSync}
              aria-label={t("sync.auto.label")}
              onclick={() => (autoSync = !autoSync)}
            >
              <span class="knob"></span>
            </button>
          </div>

          {#if isWindowsApp}
            <div class="setting">
              <div class="setting-label">
                <strong>{t("sync.autostart")}</strong>
                <span class="setting-hint">{t("sync.autostart.hint")}</span>
              </div>
              <button
                type="button"
                class="switch"
                class:on={autostart}
                role="switch"
                aria-checked={autostart}
                aria-label={t("sync.autostart")}
                onclick={() =>
                  void call("autostart_set", { enabled: !autostart })
                    .then((on) => (autostart = on))
                    .catch((e) => (syncActionMsg = t("common.error", { msg: formatError(e) })))}
              >
                <span class="knob"></span>
              </button>
            </div>
          {/if}

          {#if isAndroid}
            <div class="setting">
              <div class="setting-label">
                <strong>{t("sync.wifiOnly")}</strong>
                <span class="setting-hint">{t("sync.wifiOnly.hint")}</span>
              </div>
              <button
                type="button"
                class="switch"
                class:on={attachmentsWifiOnly}
                role="switch"
                aria-checked={attachmentsWifiOnly}
                aria-label={t("sync.wifiOnly")}
                onclick={() => (attachmentsWifiOnly = !attachmentsWifiOnly)}
              >
                <span class="knob"></span>
              </button>
            </div>
          {/if}

          {#if syncActionMsg}
            <div class="setting-hint" style="color: var(--accent); margin-top: 4px;">
              {syncActionMsg}
            </div>
          {/if}

          <div class="sync-save-row">
            <button
              type="button"
              class="primary"
              disabled={savingSync}
              onclick={() => void saveSync()}
            >
              {savingSync ? t("common.saving") : t("sync.saveConfig")}
            </button>
          </div>
        </div>
      {:else if activeTab === "attachments"}
        <AttachmentsModal embedded={true} {onOpenNote} {onClose} />
      {:else if activeTab === "colors"}
        <div class="setting">
          <div class="setting-label">
            <strong>{t("settings.theme")}</strong>
            <span class="setting-hint">{t("settings.theme.hint")}</span>
          </div>
          <div class="seg">
            <button
              type="button"
              class:active={theme === "system"}
              onclick={() => void applyTheme("system")}
            >
              {t("settings.theme.system")}
            </button>
            <button
              type="button"
              class:active={theme === "dark"}
              onclick={() => void applyTheme("dark")}
            >
              {t("settings.theme.dark")}
            </button>
            <button
              type="button"
              class:active={theme === "light"}
              onclick={() => void applyTheme("light")}
            >
              {t("settings.theme.light")}
            </button>
          </div>
        </div>

        <EditorColorsSettings />
      {:else if activeTab === "proofread"}
        <ProofreadSettings />
      {:else if activeTab === "toolbar"}
        <ToolbarConfig embedded={true} {onClose} />
      {:else if activeTab === "trash"}
        <TrashModal embedded={true} onRestored={(note) => onOpenNote(note.note_id)} {onClose} />
      {:else}
        <div class="snippets-subnav">
          <button
            type="button"
            class:active={snippetSection === "callouts"}
            onclick={() => (snippetSection = "callouts")}
          >
            {t("snippets.callouts")}
          </button>
          <button
            type="button"
            class:active={snippetSection === "markdown"}
            onclick={() => (snippetSection = "markdown")}
          >
            {t("snippets.markdown")}
          </button>
          <button
            type="button"
            class:active={snippetSection === "shortcuts"}
            onclick={() => (snippetSection = "shortcuts")}
          >
            {t("snippets.shortcuts")}
          </button>
        </div>

        {#if snippetSection === "shortcuts"}
          <div class="snippets-list">
            {#each snippets.shortcuts as item (item.keys)}
              <div class="shortcut-row">
                <kbd class="shortcut-kbd">{item.keys}</kbd>
                <span class="shortcut-desc">{item.desc}</span>
              </div>
            {/each}
          </div>
        {:else if snippetSection === "callouts"}
          <div class="snippets-list">
            {#each snippets.callouts as item (item.title)}
              <div class="snippet-card">
                <div class="snippet-card-head">
                  <div>
                    <strong>{item.title}</strong>
                    <div class="setting-hint">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    class="trash-btn"
                    onclick={() => copySnippet(item.code, item.title)}
                  >
                    {copiedKey === item.title ? t("common.copied") : t("common.copy")}
                  </button>
                </div>
                <pre class="snippet-pre">{item.code}</pre>
              </div>
            {/each}
          </div>
        {:else}
          <div class="snippets-list">
            {#each snippets.markdown as item (item.title)}
              <div class="snippet-card">
                <div class="snippet-card-head">
                  <div>
                    <strong>{item.title}</strong>
                    <div class="setting-hint">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    class="trash-btn"
                    onclick={() => copySnippet(item.code, item.title)}
                  >
                    {copiedKey === item.title ? t("common.copied") : t("common.copy")}
                  </button>
                </div>
                <pre class="snippet-pre">{item.code}</pre>
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    </div>

    {#if activeTab === "general" || activeTab === "sync" || activeTab === "snippets"}
      <div class="modal-footer">
        {#if activeTab === "general"}
          <button class="primary" onclick={save}>{t("common.save")}</button>
        {:else}
          <button class="primary" onclick={onClose}>{t("common.close")}</button>
        {/if}
      </div>
    {/if}
  </div>
</div>
