<script lang="ts">
  import {
    BUILT_IN_THEMES,
    EDITOR_COLOR_KEYS,
    editorColorsStore,
  } from "../lib/stores/editorColors.svelte";
  import { settingsStore } from "../lib/stores/settings.svelte";
  import Icon from "./editors/Icon.svelte";
  import { marquee } from "../lib/marquee";
  import { t } from "../lib/i18n";

  let listOpen = $state(false);
  let selectRoot = $state<HTMLDivElement>();
  // Close the theme list on a click outside it or Escape.
  $effect(() => {
    if (!listOpen) return;
    const outside = (e: PointerEvent) => {
      if (!selectRoot?.contains(e.target as Node)) listOpen = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // don't close the whole settings modal
      listOpen = false;
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", esc, true);
    };
  });

  const allThemes = $derived([...BUILT_IN_THEMES, ...editorColorsStore.themes]);
  const active = $derived(editorColorsStore.activeTheme);
  // The selected theme, when it's one of the user's (only those can be deleted).
  const activeSaved = $derived(editorColorsStore.themes.find((t) => t.name === active));
  let newName = $state("");
  let themeMessage = $state("");
  // Deleting asks twice: the first click arms the button for that theme.
  let confirmDelete = $state<string | null>(null);

  function saveTheme(): void {
    themeMessage = editorColorsStore.saveTheme(newName);
    if (editorColorsStore.activeTheme === newName.trim()) newName = "";
  }

  // Colours are kept per theme; this page edits the one on screen.
  const theme = $derived(settingsStore.resolvedTheme);
  const colors = $derived(editorColorsStore.colors[theme]);
  let message = $state("");
  let fileInput: HTMLInputElement;

  async function importFile(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    message = editorColorsStore.importFile(file.name, await file.text(), theme);
  }
</script>

<div class="setting">
  <div class="setting-label">
    <strong>{t("colors.saved")}</strong>
    <span class="setting-hint">{t("colors.saved.hint")}</span>
    {#if themeMessage}<span class="setting-hint">{themeMessage}</span>{/if}
  </div>
  <div class="ec-pick">
    <!-- Own dropdown, not <select>: native options can't scroll long names (marquee). -->
    <div class="ec-select" bind:this={selectRoot}>
      <button
        type="button"
        class="ec-name ec-select-btn"
        aria-label={t("colors.saved")}
        aria-haspopup="listbox"
        aria-expanded={listOpen}
        onclick={() => (listOpen = !listOpen)}
      >
        <span class="ec-select-text" use:marquee
          ><span class="marquee-inner">{active ?? t("colors.custom")}</span></span
        >
        <span aria-hidden="true">▾</span>
      </button>
      {#if listOpen}
        <div class="ec-select-list" role="listbox" aria-label={t("colors.saved")}>
          {#each allThemes as th (th.name)}
            <button
              type="button"
              role="option"
              aria-selected={active === th.name}
              class="ec-select-option"
              class:selected={active === th.name}
              onclick={() => {
                editorColorsStore.applySaved(th);
                listOpen = false;
                confirmDelete = null;
                themeMessage = "";
              }}
            >
              <span class="ec-select-text" use:marquee
                ><span class="marquee-inner">{th.name}{th.builtIn ? t("colors.builtIn") : ""}</span
                ></span
              >
            </button>
          {/each}
        </div>
      {/if}
    </div>
    {#if activeSaved}
      <button
        type="button"
        class="danger-btn"
        aria-label={t("colors.deleteThemeNamed", { name: activeSaved.name })}
        title={t("colors.deleteTheme")}
        onclick={() => {
          const name = activeSaved!.name;
          if (confirmDelete !== name) {
            confirmDelete = name;
            return;
          }
          editorColorsStore.deleteTheme(name);
          confirmDelete = null;
          themeMessage = t("colors.themeDeleted", { name });
        }}
      >
        {#if confirmDelete === activeSaved.name}{t("colors.confirmDelete")}{:else}<Icon
            name="trash"
            size={15}
          />{/if}
      </button>
    {/if}
  </div>
</div>

<div class="setting">
  <div class="setting-label">
    <strong>{t("colors.saveAs")}</strong>
    <span class="setting-hint">{t("colors.saveAs.hint")}</span>
  </div>
  <form
    class="ec-pick"
    onsubmit={(e) => {
      e.preventDefault();
      saveTheme();
    }}
  >
    <input class="ec-name" type="text" placeholder={t("colors.themeName")} bind:value={newName} />
    <button type="submit" class="trash-btn" disabled={!newName.trim()}>{t("common.save")}</button>
  </form>
</div>

<div class="settings-section-label">{t("colors.section")}</div>
<div class="setting-hint ec-intro">
  {theme === "dark" ? t("colors.intro.dark") : t("colors.intro.light")}
</div>

{#each EDITOR_COLOR_KEYS as { key, label } (key)}
  <div class="setting">
    <div class="setting-label">
      <strong>{label}</strong>
      {#if !colors[key]}<span class="setting-hint">{t("colors.default")}</span>{/if}
    </div>
    <div class="ec-pick">
      <input
        type="color"
        class:ec-unset={!colors[key]}
        value={colors[key] ?? "#888888"}
        aria-label={label}
        oninput={(e) => editorColorsStore.set(theme, key, e.currentTarget.value)}
      />
      <button
        type="button"
        class="ec-reset"
        disabled={!colors[key]}
        title={t("colors.resetOne")}
        aria-label={t("colors.resetNamed", { name: label })}
        onclick={() => editorColorsStore.set(theme, key, null)}>↺</button
      >
    </div>
  </div>
{/each}

<div class="setting">
  <div class="setting-label">
    <strong>{t("colors.loadFile")}</strong>
    <span class="setting-hint">{t("colors.loadFile.hint")}</span>
    {#if editorColorsStore.customCss}
      <span class="setting-hint"
        >{t("colors.activeCss", { name: editorColorsStore.customCss.name })}</span
      >
    {/if}
    {#if message}<span class="setting-hint">{message}</span>{/if}
  </div>
  <div class="ec-file">
    <input
      bind:this={fileInput}
      type="file"
      accept=".css,.json,text/css,application/json"
      hidden
      onchange={importFile}
    />
    <button type="button" class="trash-btn" onclick={() => fileInput.click()}
      >{t("colors.loadButton")}</button
    >
    {#if editorColorsStore.customCss}
      <button
        type="button"
        class="trash-btn"
        onclick={() => {
          editorColorsStore.clearCustomCss();
          message = t("colors.cssRemoved");
        }}>{t("colors.removeCss")}</button
      >
    {/if}
  </div>
</div>

<div class="setting">
  <div class="setting-label">
    <strong>{t("colors.resetAll")}</strong>
    <span class="setting-hint">{t("colors.resetAll.hint")}</span>
  </div>
  <button
    type="button"
    class="danger-btn"
    onclick={() => {
      editorColorsStore.resetAll();
      message = "";
    }}>{t("colors.reset")}</button
  >
</div>

<style>
  .ec-intro {
    margin-bottom: 8px;
  }
  .ec-select {
    position: relative;
  }
  .ec-select-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    text-align: left;
  }
  .ec-select-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .ec-select-list {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 5;
    width: 200px;
    max-height: 240px;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--panel);
    box-shadow: var(--shadow);
  }
  .ec-select-option {
    display: flex;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .ec-select-option:hover,
  .ec-select-option.selected {
    background: var(--panel-2);
  }
  .ec-name {
    width: 160px;
    height: 30px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-2);
    color: var(--text);
    font: inherit;
  }
  .ec-pick,
  .ec-file {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  input[type="color"] {
    width: 40px;
    height: 28px;
    padding: 0 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-2);
    cursor: pointer;
  }
  .ec-unset {
    opacity: 0.45;
  }
  .ec-reset {
    width: 28px;
    height: 28px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }
  .ec-reset:disabled {
    opacity: 0.3;
    cursor: default;
  }
</style>
