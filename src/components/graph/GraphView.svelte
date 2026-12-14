<script lang="ts">
  /* eslint-disable svelte/prefer-svelte-reactivity -- the canvas is redrawn by hand; these
     maps and sets are plain working state, not something the markup reads. */
  // Graph view: every note as a dot and every link between notes as a line, laid out by a
  // small force simulation (src/lib/graph/forceLayout.ts) and drawn on a canvas, so it stays
  // smooth with thousands of notes. Drag the background to pan, wheel or pinch to zoom, drag a
  // note to move it, click or tap it to open it. "Local" shows only the open note's
  // neighbourhood. Opens over the editor on every platform.
  import { onMount } from "svelte";
  import Icon from "../editors/Icon.svelte";
  import { lang, t } from "../../lib/i18n";
  import { call } from "../../lib/ipc/commands";
  import type { GraphDto, NoteSummaryDto } from "../../lib/ipc/types";
  import { pushBackHandler } from "../../lib/backStack";
  import { formatError } from "../../lib/vault/tree";
  import { settingsStore } from "../../lib/stores/settings.svelte";
  import { ForceLayout, type SimLink, type SimNode } from "../../lib/graph/forceLayout";

  interface Props {
    /** The note list; a new list means the vault changed and the graph reloads. */
    notes: NoteSummaryDto[];
    activeId: string | null;
    onOpenNote: (noteId: string) => void;
    onClose: () => void;
  }
  let { notes, activeId, onOpenNote, onClose }: Props = $props();

  type Mode = "all" | "local";
  let mode = $state<Mode>("all");
  let showOrphans = $state(true);
  let query = $state("");
  let error = $state("");
  let loading = $state(true);
  let data = $state.raw<GraphDto | null>(null);
  /** Shown count, for the header. */
  let shown = $state(0);

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D | null = null;
  let width = 0;
  let height = 0;
  let dpr = 1;

  interface VNode extends SimNode {
    title: string;
    /** Lower-cased title for the filter. */
    key: string;
    /** Degree in the whole vault (orphans have 0), unlike `degree`, which counts shown links. */
    links: number;
    neighbours: number[];
  }
  let nodes: VNode[] = [];
  let links: SimLink[] = [];
  let sim: ForceLayout | null = null;
  /** Positions kept across reloads and mode changes, so the graph doesn't jump. */
  const remembered = new Map<string, { x: number; y: number }>();

  // View transform: screen = world * k + (width / 2 + x, height / 2 + y).
  const view = { x: 0, y: 0, k: 1 };
  /** Keep fitting the whole graph in view until the user pans or zooms. */
  let autoFit = true;
  let hovered = -1;
  let frame = 0;

  const colors = { edge: "", node: "", orphan: "", active: "", text: "", bg: "", hi: "" };
  const reduceMotion =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function readColors(): void {
    const cs = getComputedStyle(host);
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    colors.edge = v("--faint", "#938f99");
    colors.node = v("--accent", "#d0bcff");
    colors.orphan = v("--faint", "#938f99");
    colors.active = v("--tertiary", "#efb8c8");
    colors.text = v("--text", "#e6e0e9");
    colors.bg = v("--bg", "#141218");
    colors.hi = v("--accent-hover", "#eaddff");
  }

  // ── Data ──────────────────────────────────────────────────────────────────────────────

  let loadTimer: number | undefined;
  let loadSeq = 0;
  async function load(): Promise<void> {
    const seq = ++loadSeq;
    try {
      const g = await call("graph_get");
      if (seq !== loadSeq) return;
      data = g;
      error = "";
    } catch (e) {
      if (seq === loadSeq) error = formatError(e);
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  /** Builds the shown nodes and links from `data`, the mode, the orphan toggle and the open note. */
  function rebuild(): void {
    if (!data) return;
    for (const n of nodes) remembered.set(n.id, { x: n.x, y: n.y });
    const index = new Map<string, number>();
    data.nodes.forEach((n, i) => index.set(n.id, i));
    const adj: number[][] = data.nodes.map(() => []);
    for (const [s, tg] of data.edges) {
      const a = index.get(s);
      const b = index.get(tg);
      if (a === undefined || b === undefined) continue;
      adj[a].push(b);
      adj[b].push(a);
    }

    let keep: boolean[];
    const center = activeId !== null ? index.get(activeId) : undefined;
    if (mode === "local" && center !== undefined) {
      // The open note, its links and their links (two steps), like Obsidian's local graph.
      keep = data.nodes.map(() => false);
      let ring = [center];
      keep[center] = true;
      for (let depth = 0; depth < 2; depth++) {
        const next: number[] = [];
        for (const i of ring)
          for (const j of adj[i])
            if (!keep[j]) {
              keep[j] = true;
              next.push(j);
            }
        ring = next;
      }
    } else {
      keep = adj.map((a) => showOrphans || a.length > 0);
    }

    const map = new Map<number, number>();
    const next: VNode[] = [];
    data.nodes.forEach((n, i) => {
      if (!keep[i]) return;
      map.set(i, next.length);
      const pos = remembered.get(n.id);
      next.push({
        id: n.id,
        title: n.title,
        key: n.title.toLocaleLowerCase(lang),
        links: adj[i].length,
        neighbours: [],
        x: pos?.x ?? NaN,
        y: pos?.y ?? NaN,
        vx: 0,
        vy: 0,
        fx: null,
        fy: null,
        degree: 0,
      });
    });
    const nextLinks: SimLink[] = [];
    for (const [s, tg] of data.edges) {
      const a = map.get(index.get(s) ?? -1);
      const b = map.get(index.get(tg) ?? -1);
      if (a === undefined || b === undefined) continue;
      nextLinks.push({ source: a, target: b });
      next[a].neighbours.push(b);
      next[b].neighbours.push(a);
    }
    // New notes start next to a note they link to rather than on the outer spiral.
    let placedAll = true;
    for (const n of next) {
      if (Number.isFinite(n.x)) continue;
      const anchor = n.neighbours.map((j) => next[j]).find((m) => Number.isFinite(m.x));
      if (anchor) {
        n.x = anchor.x + (Math.random() - 0.5) * 30;
        n.y = anchor.y + (Math.random() - 0.5) * 30;
      } else placedAll = false;
    }
    if (!placedAll) ForceLayout.seed(next);

    const fresh = nodes.length === 0;
    const changed = fresh || next.length !== nodes.length || nextLinks.length !== links.length;
    nodes = next;
    links = nextLinks;
    hovered = -1;
    sim = new ForceLayout(nodes, links);
    sim.alpha = fresh ? 1 : changed ? 0.5 : 0;
    shown = nodes.length;
    if (fresh || reduceMotion) prewarm(fresh ? 160 : 400);
    if (fresh) autoFit = true;
    requestDraw();
  }

  /** Runs ticks synchronously (within a time budget) so the first frame isn't a tangle. */
  function prewarm(budgetMs: number): void {
    if (!sim) return;
    const until = performance.now() + budgetMs;
    while (sim.running && performance.now() < until) sim.tick();
    if (reduceMotion) while (sim.running) sim.tick();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────────────

  const radius = (n: VNode) => 3.2 + Math.sqrt(n.degree) * 1.7;

  function requestDraw(): void {
    if (!frame) frame = requestAnimationFrame(step);
  }

  function step(): void {
    frame = 0;
    if (sim?.running) {
      sim.tick();
      if (autoFit) fit(false);
    }
    draw();
    if (sim?.running) requestDraw();
  }

  function fit(animate = true): void {
    if (!nodes.length || !width || !height) return;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of nodes) {
      x0 = Math.min(x0, n.x);
      y0 = Math.min(y0, n.y);
      x1 = Math.max(x1, n.x);
      y1 = Math.max(y1, n.y);
    }
    const pad = 40;
    // Leave room for the floating bar (one row on desktop, three on a phone).
    const topBar = (host.querySelector(".graph-bar") as HTMLElement | null)?.offsetHeight ?? 64;
    const k = Math.min(
      2.2,
      Math.max(
        0.05,
        Math.min((width - pad * 2) / (x1 - x0 + 1), (height - topBar - pad * 2) / (y1 - y0 + 1)),
      ),
    );
    const target = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k + topBar / 2 };
    if (!animate || reduceMotion) {
      Object.assign(view, target);
      requestDraw();
      return;
    }
    const from = { ...view };
    const start = performance.now();
    const tween = (now: number) => {
      const p = Math.min(1, (now - start) / 260);
      const e = 1 - Math.pow(1 - p, 3);
      view.k = from.k + (target.k - from.k) * e;
      view.x = from.x + (target.x - from.x) * e;
      view.y = from.y + (target.y - from.y) * e;
      draw();
      if (p < 1) requestAnimationFrame(tween);
    };
    requestAnimationFrame(tween);
  }

  function draw(): void {
    if (!ctx) return;
    const c = ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);
    if (!nodes.length) return;
    const ox = width / 2 + view.x;
    const oy = height / 2 + view.y;
    const k = view.k;
    const q = query.trim().toLocaleLowerCase(lang);
    const focus = hovered;
    const lit = new Set<number>();
    if (focus >= 0) {
      lit.add(focus);
      for (const j of nodes[focus].neighbours) lit.add(j);
    }
    const activeIdx = activeId ? nodes.findIndex((n) => n.id === activeId) : -1;
    const matches = (n: VNode) => !q || n.key.includes(q);
    const dimmed = (i: number) => (focus >= 0 ? !lit.has(i) : !matches(nodes[i]));

    // Links: dim ones first in one path, then the highlighted ones on top.
    c.lineWidth = Math.max(0.6, Math.min(1.4, k));
    c.strokeStyle = colors.edge;
    c.globalAlpha = focus >= 0 || q ? 0.12 : 0.4;
    c.beginPath();
    const hiLinks: SimLink[] = [];
    for (const l of links) {
      const hi = focus >= 0 ? l.source === focus || l.target === focus : false;
      if (hi) {
        hiLinks.push(l);
        continue;
      }
      const s = nodes[l.source];
      const d = nodes[l.target];
      c.moveTo(s.x * k + ox, s.y * k + oy);
      c.lineTo(d.x * k + ox, d.y * k + oy);
    }
    c.stroke();
    if (hiLinks.length) {
      c.globalAlpha = 0.9;
      c.strokeStyle = colors.node;
      c.lineWidth = Math.max(1, Math.min(2, k * 1.4));
      c.beginPath();
      for (const l of hiLinks) {
        const s = nodes[l.source];
        const d = nodes[l.target];
        c.moveTo(s.x * k + ox, s.y * k + oy);
        c.lineTo(d.x * k + ox, d.y * k + oy);
      }
      c.stroke();
    }

    // Nodes.
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const sx = n.x * k + ox;
      const sy = n.y * k + oy;
      const r = Math.max(1.8, radius(n) * k);
      if (sx < -r || sy < -r || sx > width + r || sy > height + r) continue;
      c.globalAlpha = dimmed(i) ? 0.22 : 1;
      c.fillStyle =
        i === activeIdx
          ? colors.active
          : i === focus
            ? colors.hi
            : n.links
              ? colors.node
              : colors.orphan;
      c.beginPath();
      c.arc(sx, sy, i === focus ? r * 1.25 : r, 0, Math.PI * 2);
      c.fill();
      if (i === activeIdx) {
        c.globalAlpha = 0.6;
        c.strokeStyle = colors.active;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(sx, sy, r + 3.5, 0, Math.PI * 2);
        c.stroke();
      }
    }

    // Labels: everyone once zoomed in (or in a small graph), otherwise only the open note,
    // the hovered note and its neighbours, and search matches.
    // A small graph on a wide screen shows every label; on a phone they'd overlap.
    const fade = nodes.length <= 40 && width >= 600 ? 1 : Math.max(0, Math.min(1, (k - 1) / 0.5));
    c.font = `500 12px ${getComputedStyle(host).getPropertyValue("--font-ui") || "sans-serif"}`;
    c.textAlign = "center";
    c.textBaseline = "top";
    c.lineJoin = "round";
    c.lineWidth = 3;
    c.strokeStyle = colors.bg;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const special = i === activeIdx || lit.has(i) || (q !== "" && matches(n));
      const a = special ? 1 : fade * (dimmed(i) ? 0.25 : 0.85);
      if (a <= 0.02) continue;
      const sx = n.x * k + ox;
      const sy = n.y * k + oy + Math.max(1.8, radius(n) * k) + 4;
      if (sx < -150 || sx > width + 150 || sy < -20 || sy > height + 20) continue;
      const label = n.title.length > 40 ? n.title.slice(0, 39) + "…" : n.title;
      c.globalAlpha = a;
      c.strokeText(label, sx, sy);
      c.fillStyle = colors.text;
      c.fillText(label, sx, sy);
    }
    c.globalAlpha = 1;
  }

  // ── Interaction ───────────────────────────────────────────────────────────────────────

  const toWorld = (sx: number, sy: number) => ({
    x: (sx - width / 2 - view.x) / view.k,
    y: (sy - height / 2 - view.y) / view.k,
  });

  /** The node under a screen point, with a touch-friendly margin. */
  function hit(sx: number, sy: number, touch: boolean): number {
    const margin = touch ? 14 : 6;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const dx = n.x * view.k + width / 2 + view.x - sx;
      const dy = n.y * view.k + height / 2 + view.y - sy;
      const r = Math.max(1.8, radius(n) * view.k) + margin;
      const d = dx * dx + dy * dy;
      if (d < r * r && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  interface Gesture {
    kind: "node" | "pan" | "pinch";
    node: number;
    startX: number;
    startY: number;
    moved: boolean;
    pinchDist: number;
  }
  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: Gesture | null = null;

  function local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      releaseNode();
      const [a, b] = [...pointers.values()];
      gesture = {
        kind: "pinch",
        node: -1,
        startX: (a.x + b.x) / 2,
        startY: (a.y + b.y) / 2,
        moved: true,
        pinchDist: Math.hypot(a.x - b.x, a.y - b.y),
      };
      return;
    }
    const node = hit(p.x, p.y, e.pointerType !== "mouse");
    gesture = {
      kind: node >= 0 ? "node" : "pan",
      node,
      startX: p.x,
      startY: p.y,
      moved: false,
      pinchDist: 0,
    };
    if (node >= 0 && e.pointerType !== "mouse") {
      hovered = node;
      requestDraw();
    }
  }

  function onPointerMove(e: PointerEvent): void {
    const p = local(e);
    const prev = pointers.get(e.pointerId);
    if (!prev) {
      // Mouse hover without a button pressed.
      if (e.pointerType === "mouse") {
        const h = hit(p.x, p.y, false);
        if (h !== hovered) {
          hovered = h;
          canvas.style.cursor = h >= 0 ? "pointer" : "grab";
          requestDraw();
        }
      }
      return;
    }
    pointers.set(e.pointerId, p);
    if (!gesture) return;
    if (gesture.kind === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt(gesture.startX, gesture.startY, dist / (gesture.pinchDist || dist));
      view.x += mid.x - gesture.startX;
      view.y += mid.y - gesture.startY;
      gesture.startX = mid.x;
      gesture.startY = mid.y;
      gesture.pinchDist = dist;
      autoFit = false;
      requestDraw();
      return;
    }
    if (!gesture.moved && Math.hypot(p.x - gesture.startX, p.y - gesture.startY) < 5) return;
    gesture.moved = true;
    if (gesture.kind === "node") {
      const n = nodes[gesture.node];
      const w = toWorld(p.x, p.y);
      n.fx = w.x;
      n.fy = w.y;
      hovered = gesture.node;
      sim?.reheat(0.25);
      canvas.style.cursor = "grabbing";
    } else {
      view.x += p.x - prev.x;
      view.y += p.y - prev.y;
      autoFit = false;
      canvas.style.cursor = "grabbing";
    }
    requestDraw();
  }

  function releaseNode(): void {
    if (gesture?.kind === "node" && gesture.node >= 0) {
      const n = nodes[gesture.node];
      if (n) {
        n.fx = null;
        n.fy = null;
      }
    }
  }

  function onPointerUp(e: PointerEvent): void {
    pointers.delete(e.pointerId);
    const g = gesture;
    if (pointers.size === 0) {
      releaseNode();
      gesture = null;
      canvas.style.cursor = hovered >= 0 && e.pointerType === "mouse" ? "pointer" : "grab";
      if (g?.kind === "node" && !g.moved && e.type === "pointerup") {
        const n = nodes[g.node];
        if (n) onOpenNote(n.id);
        return;
      }
      if (e.pointerType !== "mouse" && hovered >= 0) {
        hovered = -1;
        requestDraw();
      }
    } else if (g?.kind === "pinch") {
      // One finger left: carry on as a pan from where it is.
      const [rest] = [...pointers.values()];
      gesture = {
        kind: "pan",
        node: -1,
        startX: rest.x,
        startY: rest.y,
        moved: true,
        pinchDist: 0,
      };
    }
  }

  function onPointerLeave(e: PointerEvent): void {
    if (e.pointerType === "mouse" && !pointers.size && hovered >= 0) {
      hovered = -1;
      requestDraw();
    }
  }

  function zoomAt(sx: number, sy: number, factor: number): void {
    const k = Math.max(0.05, Math.min(6, view.k * factor));
    const w = toWorld(sx, sy);
    view.k = k;
    view.x = sx - width / 2 - w.x * k;
    view.y = sy - height / 2 - w.y * k;
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    const p = local(e);
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(p.x, p.y, Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)));
    autoFit = false;
    requestDraw();
  }

  function zoomButton(factor: number): void {
    zoomAt(width / 2, height / 2, factor);
    autoFit = false;
    requestDraw();
  }

  function recenter(): void {
    autoFit = true;
    fit(true);
  }

  /** Enter in the filter opens the best match. */
  function onSearchKey(e: KeyboardEvent): void {
    if (e.key !== "Enter") return;
    const q = query.trim().toLocaleLowerCase(lang);
    if (!q) return;
    const best = nodes
      .filter((n) => n.key.includes(q))
      .sort(
        (a, b) => Number(b.key.startsWith(q)) - Number(a.key.startsWith(q)) || b.links - a.links,
      )[0];
    if (best) onOpenNote(best.id);
  }

  function resize(): void {
    const r = host.getBoundingClientRect();
    width = Math.max(1, r.width);
    height = Math.max(1, r.height);
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (autoFit) fit(false);
    requestDraw();
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────────────────

  onMount(() => {
    ctx = canvas.getContext("2d");
    readColors();
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    const popBack = pushBackHandler(() => (onClose(), true));
    return () => {
      ro.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      popBack();
      cancelAnimationFrame(frame);
      clearTimeout(loadTimer);
    };
  });

  // Reload when the vault changes (the note list is replaced after saves, sync and renames).
  let firstLoad = true;
  $effect(() => {
    void notes;
    clearTimeout(loadTimer);
    if (firstLoad) {
      firstLoad = false;
      void load();
    } else loadTimer = window.setTimeout(() => void load(), 400);
  });

  $effect(() => {
    void data;
    void mode;
    void showOrphans;
    void (mode === "local" ? activeId : null);
    rebuild();
  });

  $effect(() => {
    void settingsStore.resolvedTheme;
    if (!host) return;
    // The theme attribute is set right after the store changes.
    queueMicrotask(() => (readColors(), requestDraw()));
  });

  $effect(() => {
    void query;
    void activeId;
    requestDraw();
  });

  const hasActive = $derived(activeId !== null && notes.some((n) => n.note_id === activeId));
  $effect(() => {
    if (!hasActive && mode === "local") mode = "all";
  });
</script>

<div class="graph-view" bind:this={host}>
  <canvas
    bind:this={canvas}
    class="graph-canvas"
    aria-label={t("graph.aria", { n: shown })}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerleave={onPointerLeave}
  ></canvas>

  <div class="graph-bar">
    <div class="graph-title">
      <Icon name="graph" size={18} />
      <span>{t("graph.title")}</span>
      {#if !loading}<span class="graph-count">{t("graph.count", { n: shown })}</span>{/if}
    </div>
    <input
      class="graph-search"
      type="search"
      placeholder={t("graph.filter")}
      aria-label={t("graph.filter")}
      bind:value={query}
      onkeydown={onSearchKey}
    />
    <div class="seg graph-seg" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "all"}
        class:active={mode === "all"}
        onclick={() => (mode = "all")}>{t("graph.all")}</button
      >
      <button
        type="button"
        role="tab"
        aria-selected={mode === "local"}
        class:active={mode === "local"}
        disabled={!hasActive}
        title={hasActive ? t("graph.localHint") : t("graph.localNeedsNote")}
        onclick={() => (mode = "local")}>{t("graph.local")}</button
      >
    </div>
    <button
      type="button"
      class="graph-chip"
      class:active={showOrphans}
      aria-pressed={showOrphans}
      disabled={mode === "local"}
      onclick={() => (showOrphans = !showOrphans)}
    >
      {#if showOrphans}<Icon name="check" size={16} />{/if}
      {t("graph.orphans")}
    </button>
    <button
      type="button"
      class="floating-btn graph-close"
      aria-label={t("common.close")}
      title={t("common.close")}
      onclick={onClose}><Icon name="x" size={18} /></button
    >
  </div>

  <div class="graph-zoom">
    <button
      type="button"
      class="floating-btn"
      aria-label={t("graph.zoomIn")}
      title={t("graph.zoomIn")}
      onclick={() => zoomButton(1.3)}><Icon name="plus" size={18} /></button
    >
    <button
      type="button"
      class="floating-btn"
      aria-label={t("graph.zoomOut")}
      title={t("graph.zoomOut")}
      onclick={() => zoomButton(1 / 1.3)}><Icon name="minus" size={18} /></button
    >
    <button
      type="button"
      class="floating-btn"
      aria-label={t("graph.fit")}
      title={t("graph.fit")}
      onclick={recenter}><Icon name="center-focus" size={18} /></button
    >
  </div>

  {#if error}
    <div class="graph-empty">{error}</div>
  {:else if !loading && shown === 0}
    <div class="graph-empty">{t(data?.nodes.length ? "graph.noneShown" : "graph.empty")}</div>
  {/if}
</div>
