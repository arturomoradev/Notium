<script lang="ts">
  import { tick } from "svelte";
  import katex from "katex";
  import "katex/dist/katex.min.css";
  import type { EditorView } from "@codemirror/view";
  import Icon from "./Icon.svelte";
  import { t } from "../../lib/i18n";
  import { calcLocale } from "./calc/calcSetting";
  import { layout } from "../../lib/layout.svelte";
  import { editorStore } from "../../lib/stores/editor.svelte";
  import { pushBackHandler } from "../../lib/backStack";
  import { motion } from "../../lib/motion";
  import { keypad, optnMenu, VARIABLES, type Action, type CalcKey } from "./calc/sciCalc";
  import { sciCalc } from "./calc/sciCalcStore.svelte";
  import { showResult } from "./calc/sciCalc";

  // The number style of Ajustes (decimal comma or point), read when the pad opens.
  const lang = calcLocale();
  const pad = keypad(lang);
  const top = Object.fromEntries(pad.top.map((k) => [k.id, k])) as Record<string, CalcKey>;
  const phone = layout.mobilePlatform;
  // On PC the calculator docks under the note when the editor has room for its two-column
  // layout; in a smaller editor it takes the whole window, like on a phone.
  // 760px of the two-column container query + 20px padding + 16px side margins (app.css).
  const DOCK_MIN_WIDTH = 796;
  const DOCK_MIN_HEIGHT = 640;
  let roomy = $state(true);
  const full = $derived(phone || !roomy);

  let root: HTMLDivElement;
  let inputEl: HTMLDivElement | undefined = $state();

  function view(): EditorView | undefined {
    let v: EditorView | undefined;
    editorStore.getEngine()?.exec((x) => {
      v = x;
    });
    return v;
  }

  function render(latex: string, display = false): string {
    return katex.renderToString(latex, {
      displayMode: display,
      throwOnError: false,
      // Only our own caret and slot markers: the line is built from keys, never typed HTML.
      trust: (ctx) => ctx.command === "\\htmlClass",
      strict: false,
    });
  }

  /** The line as LaTeX with the caret and empty slots drawn in. */
  function displayLatex(text: string, caret: number, showCaret: boolean): string {
    const MARK = "⁂";
    let s = text.slice(0, caret) + MARK + text.slice(caret);
    s = s.replace(/\{⁂\}/g, "{\\htmlClass{sci-slot sci-slot-on}{\\square}}");
    s = s.replace(/\[⁂\]/g, "[\\htmlClass{sci-slot sci-slot-on}{\\square}]");
    s = s.replace(/(?<=[}\]A-Za-z^_])\{\}/g, "{\\htmlClass{sci-slot}{\\square}}");
    s = s.replace(/\[\]/g, "[\\htmlClass{sci-slot}{\\square}]");
    s = s.replace(MARK, showCaret ? "\\htmlClass{sci-caret}{\\vphantom{0}}" : "");
    return s || "\\vphantom{0}";
  }

  const inputHtml = $derived(
    render(displayLatex(sciCalc.line.text, sciCalc.line.caret, !sciCalc.fresh), true),
  );
  const outputHtml = $derived.by(() => {
    const latex = sciCalc.resultLatex;
    return latex === null ? "" : render(latex, true);
  });
  const errorText = $derived(
    sciCalc.error === null
      ? ""
      : ["divzero", "domain", "overflow"].includes(sciCalc.error)
        ? t("sci.mathError")
        : t("sci.syntaxError"),
  );

  // Keep the caret in sight on long lines.
  $effect(() => {
    void inputHtml;
    requestAnimationFrame(() =>
      inputEl
        ?.querySelector(".sci-caret, .sci-slot-on")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  });

  function press(k: CalcKey): void {
    sciCalc.press(k, view);
    if (!phone) root?.focus({ preventScroll: true });
  }

  function runAction(a: Action): void {
    sciCalc.panel = null;
    sciCalc.run(a, view);
    if (!phone) root?.focus({ preventScroll: true });
  }

  function nav(cmd: "left" | "right" | "up" | "down"): void {
    sciCalc.run({ label: cmd, command: cmd }, view);
  }

  /** What the key shows now: its Shift or Alpha function while that layer is active. */
  function face(k: CalcKey): { label: string; layer: "base" | "shift" | "alpha"; off: boolean } {
    if (sciCalc.layer === "shift" && k.id !== "shift" && k.id !== "alpha")
      return k.shift
        ? { label: k.shift.label, layer: "shift", off: false }
        : { label: k.base.label, layer: "base", off: true };
    if (sciCalc.layer === "alpha" && k.id !== "shift" && k.id !== "alpha")
      return k.alpha
        ? { label: k.alpha.label, layer: "alpha", off: false }
        : { label: k.base.label, layer: "base", off: true };
    return { label: k.base.label, layer: "base", off: false };
  }

  // A key never takes focus from where typing goes (the calculator on PC, nothing on Android).
  const keep = (e: Event) => e.preventDefault();

  // On PC the calculator takes keystrokes while it has focus: digits, operators, Enter, arrows.
  const TYPED: Record<string, Action> = {
    "+": { label: "+", latex: "+", postfix: true },
    "-": { label: "−", latex: "-", postfix: true },
    "*": { label: "×", latex: "\\times ", postfix: true },
    "/": { label: "÷", latex: "\\div ", postfix: true },
    "^": { label: "^", latex: "^{@}", postfix: true },
    "(": { label: "(", latex: "(" },
    ")": { label: ")", latex: ")" },
    "!": { label: "!", latex: "!", postfix: true },
    "%": { label: "%", latex: "\\%", postfix: true },
    ".": { label: ".", latex: lang === "es" ? "{,}" : "." },
    ",": { label: ",", latex: lang === "es" ? "{,}" : "." },
  };
  function onKeydown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let a: Action | null = null;
    if (/^[0-9]$/.test(e.key)) a = { label: e.key, latex: e.key };
    else if (TYPED[e.key]) a = TYPED[e.key];
    else if (e.key === "Enter" || e.key === "=") a = { label: "=", command: "exe" };
    else if (e.key === "Backspace") a = { label: "DEL", command: "del" };
    else if (e.key === "Delete") a = { label: "DEL→", command: "delForward" };
    else if (e.key === "Escape") a = { label: "EXIT", command: "exit" };
    else if (e.key.startsWith("Arrow"))
      a = { label: e.key, command: e.key.slice(5).toLowerCase() as "left" };
    if (!a) return;
    e.preventDefault();
    sciCalc.run(a, view);
  }

  $effect(() => {
    // Full screen on a phone: the system keyboard goes away; the back gesture closes menus, then the calculator.
    if (phone) (document.activeElement as HTMLElement | null)?.blur();
    else root?.focus({ preventScroll: true });
    document.documentElement.classList.add("sci-calc-open");
    const off = pushBackHandler(() => {
      if (sciCalc.panel) sciCalc.panel = null;
      else sciCalc.setOpen(false);
      return true;
    });
    return () => {
      off();
      document.documentElement.classList.remove("sci-calc-open");
    };
  });

  // The editor's size decides between docked and full window (the anchor spans the editor).
  $effect(() => {
    const pane = root?.parentElement;
    if (phone || !pane) return;
    let first = true;
    const measure = () => {
      // A little slack before docking again, so a window resized right at the edge doesn't flicker.
      const slack = roomy ? 0 : 24;
      const next =
        pane.clientWidth >= DOCK_MIN_WIDTH + slack &&
        (pane.parentElement?.clientHeight ?? 0) >= DOCK_MIN_HEIGHT + slack;
      if (next === roomy) return;
      if (first) roomy = next;
      else void morph(() => (roomy = next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    if (pane.parentElement) ro.observe(pane.parentElement);
    measure();
    first = false;
    return () => ro.disconnect();
  });

  /**
   * Docked ⇄ full window as an M3 Expressive container transform: the panel's shape morphs
   * between the docked card (28 px corners) and the window (square corners) on the spatial
   * spring, while its keys fade through so they never look stretched.
   */
  async function morph(change: () => void): Promise<void> {
    // App motion tokens: the spatial spring overshoots a little and settles, effects
    // (opacity) never overshoot. Reduced motion zeroes the spatial duration.
    const SPATIAL = motion("spatial-default");
    const EFFECTS = motion("effects-default");
    const before = root?.getBoundingClientRect();
    const wasFull = full;
    change();
    await tick();
    if (SPATIAL.duration === 0 || !root || !before) return;
    const after = root.getBoundingClientRect();
    if (!wasFull) {
      // Growing: reveal the full window from the card's outline.
      const inset = `${before.top - after.top}px ${after.right - before.right}px ${after.bottom - before.bottom}px ${before.left - after.left}px`;
      root.animate(
        [{ clipPath: `inset(${inset} round 28px)` }, { clipPath: "inset(0 round 0)" }],
        SPATIAL,
      );
    } else {
      // Shrinking: the window gathers into the card, landing with the spring's small overshoot.
      root.animate(
        [
          {
            transformOrigin: "top left",
            transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width}, ${before.height / after.height})`,
            borderRadius: "0px",
          },
          { transformOrigin: "top left", transform: "none", borderRadius: "28px" },
        ],
        SPATIAL,
      );
    }
    // Fade through: the content dips out, then comes back in its new layout with a slight lift.
    root.querySelector<HTMLElement>(".sci-body")?.animate(
      [
        { opacity: 0, transform: "scale(0.96)" },
        { opacity: 0, transform: "scale(0.96)", offset: 0.15 },
        { opacity: 1, transform: "none" },
      ],
      { duration: SPATIAL.duration, easing: EFFECTS.easing },
    );
  }

  // On PC the note scrolls so its caret line stays above the calculator.
  $effect(() => {
    if (full || !root) return;
    const sync = () => {
      const h = root.offsetHeight + 28;
      document.documentElement.style.setProperty("--sci-calc-h", `${h}px`);
      // Scroll by the overlap: CodeMirror's own margin gives up once it's over half the view.
      const v = view();
      const caret = v?.coordsAtPos(v.state.selection.main.head);
      const top = root.getBoundingClientRect().top - 28;
      if (v && caret && caret.bottom > top) v.scrollDOM.scrollTop += caret.bottom - top;
    };
    const ro = new ResizeObserver(sync);
    ro.observe(root);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--sci-calc-h");
    };
  });

  // After inserting full screen, back to the note to see it.
  $effect(() => {
    if (full && sciCalc.flash === "inserted") sciCalc.setOpen(false);
  });

  const angleLabel = $derived({ deg: "D", rad: "R", grad: "G" }[sciCalc.settings.angle]);
  const hasMemory = $derived(!!sciCalc.memory.M && !sciCalc.memory.M.isZero());
</script>

{#snippet key(k: CalcKey, extra = "")}
  {@const f = face(k)}
  <div class="sci-cell {extra}">
    <div class="sci-hints" aria-hidden="true">
      <span class="sci-hint-shift">{k.shift?.label ?? ""}</span>
      <span class="sci-hint-alpha">{k.alpha?.label ?? ""}</span>
    </div>
    <button
      type="button"
      class="sci-key k-{k.kind ?? 'fn'} on-{f.layer}"
      class:off={f.off}
      class:active={(k.id === "shift" && sciCalc.layer === "shift") ||
        (k.id === "alpha" && sciCalc.layer === "alpha") ||
        (k.id === "sto" && sciCalc.storing)}
      title={k.base.label}
      aria-label={f.label}
      onpointerdown={keep}
      onclick={() => press(k)}>{f.label}</button
    >
  </div>
{/snippet}

<div
  class="sci-calc"
  class:full
  bind:this={root}
  role="dialog"
  aria-label={t("sci.label")}
  tabindex="-1"
  onkeydown={onKeydown}
>
  <div class="sci-body">
    <div class="sci-screen">
      <div class="sci-status" aria-hidden="true">
        <span class:lit={sciCalc.layer === "shift"} class="st-shift">S</span>
        <span class:lit={sciCalc.layer === "alpha"} class="st-alpha">A</span>
        <span class:lit={sciCalc.storing}>STO</span>
        <span class:lit={hasMemory}>M</span>
        <span class="lit">{angleLabel}</span>
        {#if sciCalc.settings.fix !== null}<span class="lit">FIX{sciCalc.settings.fix}</span>{/if}
        <span class="sci-flash">
          {#if sciCalc.flash?.includes("=")}<!-- `A=…`: the value is LaTeX -->
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html render(sciCalc.flash)}
          {:else}{sciCalc.flash === "inserted" ? t("sci.inserted") : (sciCalc.flash ?? "")}{/if}
        </span>
      </div>
      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
      <div class="sci-input" bind:this={inputEl}>{@html inputHtml}</div>
      <div class="sci-output" aria-live="polite">
        {#if errorText}<span class="sci-error">{errorText}</span>
        {:else}<!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html outputHtml}{/if}
      </div>

      {#if sciCalc.panel === "optn"}
        <div class="sci-panel" role="menu">
          {#each optnMenu() as g (g.group)}
            <div class="sci-panel-group">
              <span class="sci-panel-title">{t(`sci.optn.${g.group}` as "sci.optn.calculus")}</span>
              <div class="sci-panel-items">
                {#each g.items as a (a.label)}
                  <button
                    type="button"
                    role="menuitem"
                    onpointerdown={keep}
                    onclick={() => runAction(a)}>{a.label}</button
                  >
                {/each}
              </div>
            </div>
          {/each}
        </div>
      {:else if sciCalc.panel === "setup"}
        <div class="sci-panel">
          <div class="sci-panel-group">
            <span class="sci-panel-title">{t("sci.setup.angle")}</span>
            <div class="sci-seg">
              {#each [["deg", "Deg"], ["rad", "Rad"], ["grad", "Gra"]] as [v, l] (v)}
                <button
                  type="button"
                  class:active={sciCalc.settings.angle === v}
                  onpointerdown={keep}
                  onclick={() => sciCalc.setSetting("angle", v as "deg")}>{l}</button
                >
              {/each}
            </div>
          </div>
          <div class="sci-panel-group">
            <span class="sci-panel-title">{t("sci.setup.fractions")}</span>
            <div class="sci-seg">
              <button
                type="button"
                class:active={sciCalc.settings.fractions === "auto"}
                onpointerdown={keep}
                onclick={() => sciCalc.setSetting("fractions", "auto")}>a/b</button
              >
              <button
                type="button"
                class:active={sciCalc.settings.fractions === "decimal"}
                onpointerdown={keep}
                onclick={() => sciCalc.setSetting("fractions", "decimal")}
                >0{lang === "es" ? "," : "."}5</button
              >
            </div>
          </div>
          <div class="sci-panel-group">
            <span class="sci-panel-title">{t("sci.setup.decimals")}</span>
            <div class="sci-seg">
              {#each [null, 0, 1, 2, 3, 4, 6] as n (String(n))}
                <button
                  type="button"
                  class:active={sciCalc.settings.fix === n}
                  onpointerdown={keep}
                  onclick={() => sciCalc.setSetting("fix", n)}>{n === null ? "Norm" : n}</button
                >
              {/each}
            </div>
          </div>
        </div>
      {:else if sciCalc.panel === "recall"}
        <div class="sci-panel">
          <div class="sci-panel-items vars">
            {#each [...VARIABLES, "Ans"] as name (name)}
              {@const val = name === "Ans" ? sciCalc.ans : sciCalc.memory[name]}
              <button
                type="button"
                onpointerdown={keep}
                onclick={() =>
                  runAction(
                    name === "Ans"
                      ? { label: "Ans", latex: "\\mathrm{Ans}" }
                      : { label: name, variable: name },
                  )}
              >
                <b>{name}</b>
                <span
                  >{val
                    ? showResult(val, true, "decimal", lang, sciCalc.settings)?.replace("{,}", ",")
                    : "0"}</span
                >
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <div class="sci-keys">
      <div class="sci-top">
        <div class="sci-top-side">
          {@render key(top.shift)}
          {@render key(top.alpha)}
          {@render key(top.optn)}
          {@render key(top.cube)}
        </div>
        <div class="sci-dpad" role="group" aria-label={t("sci.arrows")}>
          <button
            type="button"
            class="d-up"
            aria-label="▲"
            onpointerdown={keep}
            onclick={() => nav("up")}><Icon name="chevron-up" size={18} /></button
          >
          <button
            type="button"
            class="d-left"
            aria-label="◀"
            onpointerdown={keep}
            onclick={() => nav("left")}><Icon name="chevron-left" size={18} /></button
          >
          <button
            type="button"
            class="d-right"
            aria-label="▶"
            onpointerdown={keep}
            onclick={() => nav("right")}><Icon name="chevron-right" size={18} /></button
          >
          <button
            type="button"
            class="d-down"
            aria-label="▼"
            onpointerdown={keep}
            onclick={() => nav("down")}><Icon name="chevron-down" size={18} /></button
          >
        </div>
        <div class="sci-top-side">
          {@render key(top.exit)}
          {@render key(top.insert)}
          {@render key(top.abs)}
          {@render key(top.logb)}
        </div>
      </div>
      <div class="sci-rows">
        {#each pad.rows as row, r (r)}
          <div class="sci-row" style="--cols: {row.length}">
            {#each row as k (k.id)}{@render key(k)}{/each}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>
