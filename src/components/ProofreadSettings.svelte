<script lang="ts">
  // Settings › Corrector: the writing profile shared by every device (personal
  // dictionary, text shortcuts and rules turned off). See docs/SPELLCHECK_PLAN.md §4.
  import { onDestroy, onMount } from "svelte";
  import { t } from "../lib/i18n";
  import {
    PROOFREAD_CHANGED,
    mutedRules,
    personalWords,
    reloadWritingProfile,
    removeShortcut,
    removeWord,
    addWord,
    setRuleMuted,
    setShortcut,
    textShortcuts,
  } from "../lib/proofread/client";
  import {
    forgetLearning,
    learnWordsAutomatically,
    setLearnWordsAutomatically,
    vocabularySize,
  } from "../lib/proofread/learn";

  let words = $state<string[]>([]);
  let shortcuts = $state<[string, string][]>([]);
  let muted = $state<string[]>([]);
  let newWord = $state("");
  let newKey = $state("");
  let newTo = $state("");
  let wordFilter = $state("");
  let autoWords = $state(learnWordsAutomatically());
  let vocab = $state(vocabularySize());

  const shownWords = $derived(
    wordFilter.trim() ? words.filter((w) => w.includes(wordFilter.trim().toLowerCase())) : words,
  );

  function refresh(): void {
    words = personalWords().sort((a, b) => a.localeCompare(b));
    shortcuts = [...textShortcuts()].sort(([a], [b]) => a.localeCompare(b));
    muted = mutedRules().sort();
  }

  /** Message of a rule id, as the editor menu shows it. */
  function ruleLabel(rule: string): string {
    const key = `proofread.rule.${rule}` as Parameters<typeof t>[0];
    const msg = t(key);
    return msg === key ? rule : msg;
  }

  async function submitWord(): Promise<void> {
    const w = newWord.trim();
    if (!w || /\s/.test(w)) return;
    newWord = "";
    await addWord(w);
  }

  async function submitShortcut(): Promise<void> {
    const key = newKey.trim();
    const to = newTo.trim();
    if (!key || !to || /\s/.test(key)) return;
    newKey = "";
    newTo = "";
    await setShortcut(key, to);
  }

  onMount(() => {
    refresh();
    void reloadWritingProfile().then(refresh);
    window.addEventListener(PROOFREAD_CHANGED, refresh);
  });
  onDestroy(() => window.removeEventListener(PROOFREAD_CHANGED, refresh));
</script>

<div class="proofread-settings">
  <p class="setting-hint">{t("settings.proofread.synced")}</p>

  <section>
    <h3>{t("settings.proofread.shortcuts")}</h3>
    <p class="setting-hint">{t("settings.proofread.shortcuts.hint")}</p>
    <form
      class="sync-input-row"
      onsubmit={(e) => {
        e.preventDefault();
        void submitShortcut();
      }}
    >
      <input
        class="sync-input key"
        placeholder={t("settings.proofread.shortcuts.key")}
        aria-label={t("settings.proofread.shortcuts.key")}
        autocapitalize="off"
        spellcheck="false"
        bind:value={newKey}
      />
      <input
        class="sync-input"
        placeholder={t("settings.proofread.shortcuts.to")}
        aria-label={t("settings.proofread.shortcuts.to")}
        bind:value={newTo}
      />
      <button type="submit" class="trash-btn restore" disabled={!newKey.trim() || !newTo.trim()}
        >{t("settings.proofread.add")}</button
      >
    </form>
    {#if shortcuts.length}
      <ul class="pr-list">
        {#each shortcuts as [key, to] (key)}
          <li>
            <span><code>{key}</code> → {to}</span>
            <button
              type="button"
              class="trash-btn danger small"
              aria-label={t("settings.proofread.remove")}
              onclick={() => void removeShortcut(key)}>{t("settings.proofread.remove")}</button
            >
          </li>
        {/each}
      </ul>
    {:else}
      <p class="setting-hint">{t("settings.proofread.shortcuts.empty")}</p>
    {/if}
  </section>

  <section>
    <h3>{t("settings.proofread.words", { n: words.length })}</h3>
    <form
      class="sync-input-row"
      onsubmit={(e) => {
        e.preventDefault();
        void submitWord();
      }}
    >
      <input
        class="sync-input"
        placeholder={t("settings.proofread.words.placeholder")}
        aria-label={t("settings.proofread.words.placeholder")}
        autocapitalize="off"
        spellcheck="false"
        bind:value={newWord}
      />
      <button type="submit" class="trash-btn restore" disabled={!newWord.trim()}
        >{t("settings.proofread.add")}</button
      >
    </form>
    {#if words.length > 10}
      <input
        class="sync-input"
        type="search"
        placeholder={t("settings.proofread.words.filter")}
        aria-label={t("settings.proofread.words.filter")}
        bind:value={wordFilter}
      />
    {/if}
    {#if shownWords.length}
      <ul class="pr-list">
        {#each shownWords as word (word)}
          <li>
            <span>{word}</span>
            <button
              type="button"
              class="trash-btn danger small"
              aria-label={t("settings.proofread.remove")}
              onclick={() => void removeWord(word)}>{t("settings.proofread.remove")}</button
            >
          </li>
        {/each}
      </ul>
    {:else if !words.length}
      <p class="setting-hint">{t("settings.proofread.words.empty")}</p>
    {/if}
  </section>

  <section>
    <h3>{t("settings.proofread.learn")}</h3>
    <div class="setting">
      <div class="setting-label">
        <span>{t("settings.proofread.learn.auto")}</span>
        <span class="setting-hint">{t("settings.proofread.learn.hint")}</span>
        <span class="setting-hint">{t("settings.proofread.learn.vocab", { n: vocab })}</span>
      </div>
      <button
        type="button"
        class="switch"
        class:on={autoWords}
        role="switch"
        aria-checked={autoWords}
        aria-label={t("settings.proofread.learn.auto")}
        onclick={() => ((autoWords = !autoWords), setLearnWordsAutomatically(autoWords))}
      >
        <span class="knob"></span>
      </button>
    </div>
    <button
      type="button"
      class="trash-btn danger small forget"
      disabled={vocab === 0}
      onclick={() => (forgetLearning(), (vocab = 0))}>{t("settings.proofread.learn.forget")}</button
    >
  </section>

  <section>
    <h3>{t("settings.proofread.mutedTitle")}</h3>
    {#if muted.length}
      <ul class="pr-list">
        {#each muted as rule (rule)}
          <li>
            <span>{ruleLabel(rule)}</span>
            <button
              type="button"
              class="trash-btn restore small"
              onclick={() => void setRuleMuted(rule, false)}
              >{t("settings.proofread.unmute")}</button
            >
          </li>
        {/each}
      </ul>
    {:else}
      <p class="setting-hint">{t("settings.proofread.mutedEmpty")}</p>
    {/if}
  </section>
</div>

<style>
  .proofread-settings {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  .key {
    max-width: 30%;
  }
  .pr-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    max-height: 280px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .pr-list li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 6px 6px 12px;
    font-size: 13px;
  }
  .pr-list li + li {
    border-top: 1px solid var(--border);
  }
  .pr-list span {
    overflow-wrap: anywhere;
  }
  .forget {
    align-self: flex-start;
  }
  .small {
    min-height: 26px;
    padding: 3px 10px;
  }
</style>
