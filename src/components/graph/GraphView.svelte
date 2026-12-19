<script lang="ts" module>
  /** Where each note was, and whether the user pinned it there, kept for the whole session so
   *  reopening the view, reloading after a save or switching modes doesn't scatter the graph. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain working state, never rendered.
  const remembered = new Map<string, { x: number; y: number; pinned: boolean }>();
</script>

<script lang="ts">
  /* eslint-disable svelte/prefer-svelte-reactivity -- the canvas is redrawn by hand; these
     maps and sets are plain working state, not something the markup reads. */
  // Graph view: every note as a dot and every link between notes as a line, laid out by a
  // small force simulation (src/lib/graph/forceLayout.ts) and drawn on a canvas, so it stays
  // smooth with thousands of notes. Drag the background to pan (it keeps gliding when flung),
  // wheel or pinch to zoom, click or tap a note to open it. Drag a note to move it: it follows
  // the finger on a bouncy spring and stays where it's dropped (pinned); right-click or
  // long-press it to let it go back into the layout. "Local" shows only the open note's
  // neighbourhood. Opens over the editor on every platform, blooming out from the centre.
  //
  // Motion follows Material 3 Expressive: springs from src/lib/motion.ts for everything that
  // follows a finger or can be retargeted (drag, hover, zoom), the spatial curves for the
  // one-shot entrance, and nothing moves under reduced motion.
  import { onMount } from "svelte";
  import Icon from "../editors/Icon.svelte";
  import { lang, t } from "../../lib/i18n";
  import { call } from "../../lib/ipc/commands";
  import type { GraphDto, NoteSummaryDto } from "../../lib/ipc/types";
  import { pushBackHandler } from "../../lib/backStack";
  import { formatError } from "../../lib/vault/tree";
  import { settingsStore } from "../../lib/stores/settings.svelte";
  import { ForceLayout, type SimLink, type SimNode } from "../../lib/graph/forceLayout";
  import { cubicBezier, exitFade, motion, Spring } from "../../lib/motion";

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
  /** Pinned notes among the shown ones, for the "release" button. */
  let pinnedCount = $state(0);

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
    /** Dropped here by the user: the layout leaves it alone. */
    pinned: boolean;
    /** Entrance delay in ms during the opening bloom (nearer the centre goes first). */
    delay: number;
    /** When a note added later (mode switch, new link) started popping in; 0 = shown. */
    born: number;
  }
  let nodes: VNode[] = [];
  let links: SimLink[] = [];
  let sim: ForceLayout | null = null;

  // Where each node was drawn on the last frame (screen px), for hit testing: the entrance
  // and the hover/drag scale move dots away from their layout position.
  let drawX = new Float32Array(0);
  let drawY = new Float32Array(0);
  let drawR = new Float32Array(0);

  // View transform: screen = world * k + (width / 2 + x, height / 2 + y).
  const view = { x: 0, y: 0, k: 1 };
  /** Keep fitting the whole graph in view until the user pans or zooms. */
  let autoFit = true;
  let hovered = -1;
  let frame = 0;
  let lastFrame = 0;

  const colors = { edge: "", node: "", orphan: "", active: "", text: "", bg: "", hi: "" };
  const reduceMotion =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ── Motion ────────────────────────────────────────────────────────────────────────────

  /** A curve sampled into a table, so 3000 dots can read it every frame for free. */
  function sampled(css: string): (p: number) => number {
    const f = cubicBezier(css);
    const lut = Float32Array.from({ length: 65 }, (_, i) => f(i / 64));
    return (p) => {
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      const x = p * 64;
      const i = Math.floor(x);
      return lut[i] + (lut[i + 1] - lut[i]) * (x - i);
    };
  }
  const spatial = motion("spatial-default");
  const pop = motion("spatial-fast");
  /** Travel out from the centre: the default spatial curve, which overshoots a little. */
  const easeTravel = sampled(spatial.easing);
  /** Size of a dot appearing: the fast spatial curve, the bounciest of the set. */
  const easePop = sampled(pop.easing);
  /** Spread of the bloom from the first dot to the last, on top of each dot's own travel. */
  const STAGGER = Math.round(spatial.duration * 0.6);

  /** Opening bloom: start time (-1 = on the next frame, 0 = none) and where it grows from. */
  let introStart = 0;
  const introFrom = { x: 0, y: 0 };
  /** Until when a note added later is still popping in. */
  let popUntil = 0;

  /** Animated size (1 = resting) of the dots that are hovered, dragged or just released. */
  const scales = new Map<number, Spring>();
  function scaleTo(i: number, target: number, from?: number): void {
    if (i < 0) return;
    let s = scales.get(i);
    if (!s) scales.set(i, (s = new Spring(1, "spatial-fast")));
    if (from !== undefined) s.value = from;
    s.target = target;
    requestDraw();
  }

  /** The note being dragged: its pinned position chases the finger through two springs. */
  let drag: { node: number; x: Spring; y: Spring; held: boolean } | null = null;

  /** Fling after a pan: velocity in px/ms, decaying like a scroll view's. */
  const glide = { vx: 0, vy: 0, active: false };
  /** Zoom fling after a pinch: speed in log-scale per ms around the last pinch centre. */
  const zoomGlide = { v: 0, ax: 0, ay: 0, active: false };
  /** Wheel zoom glides to its target scale, keeping the point under the cursor in place. */
  let wheelZoom: { k: Spring; ax: number; ay: number; wx: number; wy: number } | null = null;
  /** Zoom buttons and "fit all" glide the view on springs instead of jumping. */
  let viewAnim: { x: Spring; y: Spring; k: Spring } | null = null;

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

  function remember(n: VNode): void {
    remembered.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
  }

  /** Builds the shown nodes and links from `data`, the mode, the orphan toggle and the open note. */
  function rebuild(): void {
    if (!data) return;
    finishDrag();
    for (const n of nodes) remember(n);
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

    const fresh = nodes.length === 0;
    const now = performance.now();
    const shownBefore = new Set(nodes.map((n) => n.id));
    const map = new Map<number, number>();
    const next: VNode[] = [];
    data.nodes.forEach((n, i) => {
      if (!keep[i]) return;
      map.set(i, next.length);
      const pos = remembered.get(n.id);
      const pinned = !!pos?.pinned;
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
        fx: pinned ? pos!.x : null,
        fy: pinned ? pos!.y : null,
        degree: 0,
        pinned,
        delay: 0,
        born: fresh || reduceMotion || shownBefore.has(n.id) ? 0 : now,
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

    // Reopening with every position remembered: just settle, don't re-run the whole layout.
    const known = next.every((n) => remembered.has(n.id));
    const changed = fresh || next.length !== nodes.length || nextLinks.length !== links.length;
    nodes = next;
    links = nextLinks;
    hovered = -1;
    scales.clear();
    drawX = new Float32Array(nodes.length).fill(NaN);
    drawY = new Float32Array(nodes.length).fill(NaN);
    drawR = new Float32Array(nodes.length);
    sim = new ForceLayout(nodes, links);
    sim.alpha = fresh ? (known ? 0.3 : 1) : changed ? 0.5 : 0;
    shown = nodes.length;
    pinnedCount = nodes.filter((n) => n.pinned).length;
    if (fresh || reduceMotion) prewarm(fresh ? 160 : 400);
    if (fresh) {
      autoFit = true;
      startIntro();
    }
    if (!fresh && !reduceMotion && nodes.some((n) => n.born)) popUntil = now + pop.duration;
    requestDraw();
  }

  /** Runs ticks synchronously (within a time budget) so the first frame isn't a tangle. */
  function prewarm(budgetMs: number): void {
    if (!sim) return;
    const until = performance.now() + budgetMs;
    while (sim.running && performance.now() < until) sim.tick();
    if (reduceMotion) while (sim.running) sim.tick();
  }

  /** Opening bloom: every dot travels out from the open note (or the middle), nearest first. */
  function startIntro(): void {
    if (reduceMotion || !nodes.length) return;
    const active = activeId ? nodes.find((n) => n.id === activeId) : undefined;
    let cx = 0;
    let cy = 0;
    if (active) {
      cx = active.x;
      cy = active.y;
    } else {
      for (const n of nodes) {
        cx += n.x;
        cy += n.y;
      }
      cx /= nodes.length;
      cy /= nodes.length;
    }
    introFrom.x = cx;
    introFrom.y = cy;
    let far = 1;
    const d = nodes.map((n) => Math.hypot(n.x - cx, n.y - cy));
    for (const v of d) far = Math.max(far, v);
    // A slight random jitter keeps rings of equal distance from arriving as a hard line.
    nodes.forEach((n, i) => (n.delay = (d[i] / far) * STAGGER * (0.85 + Math.random() * 0.15)));
    introStart = -1;
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────────────

  const radius = (n: VNode) => 3.2 + Math.sqrt(n.degree) * 1.7;

  function requestDraw(): void {
    if (!frame) frame = requestAnimationFrame(step);
  }

  /** True while anything on screen is still moving. */
  function animating(now: number): boolean {
    return (
      !!sim?.running ||
      introStart !== 0 ||
      now < popUntil ||
      scales.size > 0 ||
      drag !== null ||
      glide.active ||
      zoomGlide.active ||
      viewAnim !== null ||
      wheelZoom !== null
    );
  }

  function step(now: number): void {
    frame = 0;
    // Seconds since the last frame, clamped so a hidden tab doesn't fling everything.
    const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 1 / 60;
    lastFrame = now;
    if (introStart === -1) introStart = now;

    if (drag) {
      const n = nodes[drag.node];
      n.fx = n.x = drag.x.step(dt);
      n.fy = n.y = drag.y.step(dt);
      if (!drag.held && drag.x.settled && drag.y.settled) drag = null;
    }
    for (const [i, s] of scales) {
      s.step(dt);
      if (s.settled && s.target === 1) scales.delete(i);
    }
    if (glide.active) {
      const ms = dt * 1000;
      view.x += glide.vx * ms;
      view.y += glide.vy * ms;
      // Same decay as a native scroll fling (time constant ≈ 325 ms).
      const decay = Math.exp(-ms / 325);
      glide.vx *= decay;
      glide.vy *= decay;
      if (Math.hypot(glide.vx, glide.vy) < 0.02) glide.active = false;
    }
    if (zoomGlide.active) {
      const ms = dt * 1000;
      zoomAt(zoomGlide.ax, zoomGlide.ay, Math.exp(zoomGlide.v * ms));
      zoomGlide.v *= Math.exp(-ms / 250);
      if (Math.abs(zoomGlide.v) < 0.00005) zoomGlide.active = false;
    }
    if (wheelZoom) {
      const z = wheelZoom;
      view.k = z.k.step(dt);
      view.x = z.ax - width / 2 - z.wx * view.k;
      view.y = z.ay - height / 2 - z.wy * view.k;
      if (z.k.settled) wheelZoom = null;
    }
    if (viewAnim) {
      view.x = viewAnim.x.step(dt);
      view.y = viewAnim.y.step(dt);
      view.k = viewAnim.k.step(dt);
      if (viewAnim.x.settled && viewAnim.y.settled && viewAnim.k.settled) viewAnim = null;
    }
    if (sim?.running) {
      sim.tick();
      if (autoFit && !viewAnim) fit(false);
    }
    draw(now);
    if (introStart > 0 && now - introStart > STAGGER + spatial.duration) introStart = 0;
    if (animating(now)) requestDraw();
    else lastFrame = 0;
  }

  /** The view that shows every note, leaving room for the floating bar. */
  function fitTarget(): { x: number; y: number; k: number } | null {
    if (!nodes.length || !width || !height) return null;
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
    return { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k + topBar / 2 };
  }

  function fit(animate = true): void {
    const target = fitTarget();
    if (!target) return;
    if (!animate || reduceMotion) {
      Object.assign(view, target);
      requestDraw();
      return;
    }
    animateView(target);
  }

  /** Glides the view to `target` on the smooth spring (keeps any motion under way). */
  function animateView(target: { x: number; y: number; k: number }): void {
    glide.active = false;
    zoomGlide.active = false;
    wheelZoom = null;
    if (reduceMotion) {
      Object.assign(view, target);
      requestDraw();
      return;
    }
    if (!viewAnim)
      viewAnim = {
        x: new Spring(view.x, "spatial-smooth"),
        y: new Spring(view.y, "spatial-smooth"),
        k: new Spring(view.k, "spatial-smooth"),
      };
    viewAnim.x.target = target.x;
    viewAnim.y.target = target.y;
    viewAnim.k.target = target.k;
    requestDraw();
  }

  /** Stops any gliding or spring of the view: the user's hand takes over. */
  function grabView(): void {
    glide.active = false;
    zoomGlide.active = false;
    viewAnim = null;
    wheelZoom = null;
  }

  function draw(now = performance.now()): void {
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

    // Where every dot is this frame, and how big: layout position, opening bloom, pop-in of
    // notes added later, and the hover/drag springs.
    const intro = introStart > 0 ? now - introStart : -1;
    const introAll = intro < 0 ? 1 : Math.min(1, intro / (STAGGER + spatial.duration));
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      let x = n.x;
      let y = n.y;
      let s = scales.get(i)?.value ?? 1;
      if (intro >= 0) {
        const p = (intro - n.delay) / spatial.duration;
        const e = easeTravel(p);
        x = introFrom.x + (x - introFrom.x) * e;
        y = introFrom.y + (y - introFrom.y) * e;
        s *= easePop((intro - n.delay) / pop.duration);
      } else if (n.born) {
        const p = (now - n.born) / pop.duration;
        if (p >= 1) n.born = 0;
        else s *= easePop(p);
      }
      drawX[i] = x * k + ox;
      drawY[i] = y * k + oy;
      drawR[i] = Math.max(1.8, radius(n) * k) * Math.max(0, s);
    }

    // Links: dim ones first in one path, then the highlighted ones on top. During the bloom
    // they fade in with it, so lines don't flash across the screen before their dots arrive.
    c.lineWidth = Math.max(0.6, Math.min(1.4, k));
    c.strokeStyle = colors.edge;
    c.globalAlpha = (focus >= 0 || q ? 0.12 : 0.4) * introAll * introAll;
    c.beginPath();
    const hiLinks: SimLink[] = [];
    for (const l of links) {
      const hi = focus >= 0 ? l.source === focus || l.target === focus : false;
      if (hi) {
        hiLinks.push(l);
        continue;
      }
      c.moveTo(drawX[l.source], drawY[l.source]);
      c.lineTo(drawX[l.target], drawY[l.target]);
    }
    c.stroke();
    if (hiLinks.length) {
      c.globalAlpha = 0.9 * introAll;
      c.strokeStyle = colors.node;
      c.lineWidth = Math.max(1, Math.min(2, k * 1.4));
      c.beginPath();
      for (const l of hiLinks) {
        c.moveTo(drawX[l.source], drawY[l.source]);
        c.lineTo(drawX[l.target], drawY[l.target]);
      }
      c.stroke();
    }

    // A soft halo under the dot being dragged, growing with its lift.
    if (drag) {
      const i = drag.node;
      const lift = Math.max(0, (scales.get(i)?.value ?? 1) - 1);
      if (lift > 0.01) {
        c.globalAlpha = Math.min(0.22, lift * 0.35);
        c.fillStyle = colors.node;
        c.beginPath();
        c.arc(drawX[i], drawY[i], drawR[i] * (1.4 + lift), 0, Math.PI * 2);
        c.fill();
      }
    }

    // Nodes.
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const sx = drawX[i];
      const sy = drawY[i];
      const r = drawR[i];
      if (r <= 0.05 || sx < -r || sy < -r || sx > width + r || sy > height + r) continue;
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
      c.arc(sx, sy, r, 0, Math.PI * 2);
      c.fill();
      if (n.pinned && r > 3) {
        // Pinned: a hole in the middle, like a pushpin seen from above.
        c.fillStyle = colors.bg;
        c.beginPath();
        c.arc(sx, sy, r * 0.36, 0, Math.PI * 2);
        c.fill();
      }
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
      const a = (special ? 1 : fade * (dimmed(i) ? 0.25 : 0.85)) * introAll;
      if (a <= 0.02 || drawR[i] <= 0.05) continue;
      const sx = drawX[i];
      const sy = drawY[i] + drawR[i] + 4;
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

  /** The node under a screen point (where it was last drawn), with a touch-friendly margin. */
  function hit(sx: number, sy: number, touch: boolean): number {
    const margin = touch ? 14 : 6;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (drawR[i] <= 0.05) continue;
      const dx = drawX[i] - sx;
      const dy = drawY[i] - sy;
      const r = drawR[i] + margin;
      const d = dx * dx + dy * dy;
      if (d < r * r && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  function setHovered(i: number): void {
    if (i === hovered) return;
    if (hovered >= 0 && drag?.node !== hovered) scaleTo(hovered, 1);
    hovered = i;
    if (i >= 0 && drag?.node !== i) scaleTo(i, 1.3);
    requestDraw();
  }

  interface Gesture {
    kind: "node" | "pan" | "pinch" | "done";
    node: number;
    startX: number;
    startY: number;
    moved: boolean;
    pinchDist: number;
    /** Pan speed in px/ms, smoothed, for the fling on release. */
    vx: number;
    vy: number;
    /** Pinch speed in log-scale per ms, smoothed, for the zoom fling on release. */
    zv: number;
    lastT: number;
  }
  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: Gesture | null = null;
  let longPress: number | undefined;
  let lastPointerType = "mouse";

  function newGesture(kind: Gesture["kind"], node: number, x: number, y: number): Gesture {
    return {
      kind,
      node,
      startX: x,
      startY: y,
      moved: kind !== "node" && kind !== "pan",
      pinchDist: 0,
      vx: 0,
      vy: 0,
      zv: 0,
      lastT: performance.now(),
    };
  }

  function local(e: PointerEvent | MouseEvent | WheelEvent): { x: number; y: number } {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onPointerDown(e: PointerEvent): void {
    lastPointerType = e.pointerType;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    canvas.setPointerCapture(e.pointerId);
    grabView();
    const p = local(e);
    pointers.set(e.pointerId, p);
    clearTimeout(longPress);
    if (pointers.size === 2) {
      dropNode();
      const [a, b] = [...pointers.values()];
      gesture = newGesture("pinch", -1, (a.x + b.x) / 2, (a.y + b.y) / 2);
      gesture.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      return;
    }
    const node = hit(p.x, p.y, e.pointerType !== "mouse");
    gesture = newGesture(node >= 0 ? "node" : "pan", node, p.x, p.y);
    if (node >= 0 && e.pointerType !== "mouse") {
      setHovered(node);
      // Long-press a pinned note to let it go (right-click does the same with a mouse).
      if (nodes[node].pinned)
        longPress = window.setTimeout(() => {
          if (gesture?.kind === "node" && !gesture.moved) {
            gesture.kind = "done";
            unpin(node);
          }
        }, 500);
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
          setHovered(h);
          canvas.style.cursor = h >= 0 ? "pointer" : "grab";
        }
      }
      return;
    }
    pointers.set(e.pointerId, p);
    if (!gesture || gesture.kind === "done") return;
    if (gesture.kind === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = dist / (gesture.pinchDist || dist);
      zoomAt(gesture.startX, gesture.startY, ratio);
      view.x += mid.x - gesture.startX;
      view.y += mid.y - gesture.startY;
      const nowT = performance.now();
      const ms = Math.max(1, nowT - gesture.lastT);
      gesture.zv = gesture.zv * 0.2 + (Math.log(ratio) / ms) * 0.8;
      gesture.vx = gesture.vx * 0.2 + ((mid.x - gesture.startX) / ms) * 0.8;
      gesture.vy = gesture.vy * 0.2 + ((mid.y - gesture.startY) / ms) * 0.8;
      gesture.lastT = nowT;
      gesture.startX = mid.x;
      gesture.startY = mid.y;
      gesture.pinchDist = dist;
      autoFit = false;
      requestDraw();
      return;
    }
    if (!gesture.moved && Math.hypot(p.x - gesture.startX, p.y - gesture.startY) < 5) return;
    gesture.moved = true;
    clearTimeout(longPress);
    if (gesture.kind === "node") {
      const w = toWorld(p.x, p.y);
      if (drag?.node !== gesture.node) pickUp(gesture.node);
      drag!.x.target = w.x;
      drag!.y.target = w.y;
      sim?.reheat(0.25);
      canvas.style.cursor = "grabbing";
    } else if (gesture.kind === "pan") {
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      view.x += dx;
      view.y += dy;
      const nowT = performance.now();
      const ms = Math.max(1, nowT - gesture.lastT);
      gesture.vx = gesture.vx * 0.2 + (dx / ms) * 0.8;
      gesture.vy = gesture.vy * 0.2 + (dy / ms) * 0.8;
      gesture.lastT = nowT;
      autoFit = false;
      canvas.style.cursor = "grabbing";
    }
    requestDraw();
  }

  /** Starts dragging a note: it lifts (grows with a bounce) and follows the pointer on a spring. */
  function pickUp(i: number): void {
    finishDrag();
    const n = nodes[i];
    drag = {
      node: i,
      x: new Spring(n.x, "spatial-fast"),
      y: new Spring(n.y, "spatial-fast"),
      held: true,
    };
    n.fx = n.x;
    n.fy = n.y;
    if (hovered >= 0 && hovered !== i) scaleTo(hovered, 1);
    hovered = i;
    scaleTo(i, 1.6);
  }

  /** Lets go of the dragged note: it settles where it was dropped and stays pinned there. */
  function dropNode(): void {
    if (!drag || !drag.held) return;
    const n = nodes[drag.node];
    drag.held = false;
    n.pinned = true;
    // Settle onto the drop point; the springs carry their momentum into a small wobble.
    remembered.set(n.id, { x: drag.x.target, y: drag.y.target, pinned: true });
    pinnedCount = nodes.filter((m) => m.pinned).length;
    scaleTo(drag.node, hovered === drag.node && lastPointerType === "mouse" ? 1.3 : 1);
    sim?.reheat(0.2);
    requestDraw();
  }

  /** Ends any drag at once (the graph is being rebuilt or a new drag starts). */
  function finishDrag(): void {
    if (!drag) return;
    const n = nodes[drag.node];
    if (n) {
      n.fx = n.x = drag.x.target;
      n.fy = n.y = drag.y.target;
      if (drag.held) n.pinned = true;
    }
    drag = null;
  }

  /** Releases a pinned note back into the layout, with a little squash so it's noticed. */
  function unpin(i: number): void {
    const n = nodes[i];
    if (!n?.pinned) return;
    if (drag?.node === i) drag = null;
    n.pinned = false;
    n.fx = null;
    n.fy = null;
    remember(n);
    pinnedCount = nodes.filter((m) => m.pinned).length;
    scaleTo(i, 1, 0.55);
    sim?.reheat(0.3);
    navigator.vibrate?.(12);
    requestDraw();
  }

  function unpinAll(): void {
    finishDrag();
    for (let i = 0; i < nodes.length; i++)
      if (nodes[i].pinned) {
        nodes[i].pinned = false;
        nodes[i].fx = nodes[i].fy = null;
        remember(nodes[i]);
        scaleTo(i, 1, 0.55);
      }
    pinnedCount = 0;
    sim?.reheat(0.5);
    requestDraw();
  }

  function onPointerUp(e: PointerEvent): void {
    pointers.delete(e.pointerId);
    clearTimeout(longPress);
    const g = gesture;
    if (pointers.size === 0) {
      dropNode();
      gesture = null;
      canvas.style.cursor = hovered >= 0 && e.pointerType === "mouse" ? "pointer" : "grab";
      if (g?.kind === "node" && !g.moved && e.type === "pointerup") {
        const n = nodes[g.node];
        if (n) onOpenNote(n.id);
        return;
      }
      // A flung pan keeps gliding, unless the finger stopped before lifting.
      if (
        g?.kind === "pan" &&
        g.moved &&
        !reduceMotion &&
        performance.now() - g.lastT < 60 &&
        Math.hypot(g.vx, g.vy) > 0.25
      ) {
        glide.vx = g.vx;
        glide.vy = g.vy;
        glide.active = true;
        requestDraw();
      }
      if (e.pointerType !== "mouse" && hovered >= 0) setHovered(-1);
    } else if (g?.kind === "pinch") {
      // One finger left: carry on as a pan from where it is. A pinch that was still opening or
      // closing as the fingers lifted keeps zooming a little and eases to a stop.
      const recent = performance.now() - g.lastT < 60;
      if (recent && !reduceMotion && Math.abs(g.zv) > 0.0004) {
        zoomGlide.v = Math.max(-0.004, Math.min(0.004, g.zv));
        zoomGlide.ax = g.startX;
        zoomGlide.ay = g.startY;
        zoomGlide.active = true;
        requestDraw();
      }
      const [rest] = [...pointers.values()];
      gesture = newGesture("pan", -1, rest.x, rest.y);
      gesture.moved = true;
      if (recent) {
        gesture.vx = g.vx;
        gesture.vy = g.vy;
        gesture.lastT = g.lastT;
      }
    }
  }

  function onPointerLeave(e: PointerEvent): void {
    if (e.pointerType === "mouse" && !pointers.size && hovered >= 0) setHovered(-1);
  }

  /** Right-click a pinned note to let it go. Touch long-press is handled with a timer. */
  function onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (lastPointerType !== "mouse") return;
    const p = local(e);
    const i = hit(p.x, p.y, false);
    if (i >= 0) unpin(i);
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
    glide.active = false;
    zoomGlide.active = false;
    viewAnim = null;
    autoFit = false;
    const p = local(e);
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015));
    if (reduceMotion) {
      zoomAt(p.x, p.y, factor);
      requestDraw();
      return;
    }
    // Each notch moves the target; the scale glides there, so a mouse wheel's coarse steps
    // become one continuous zoom. The world point under the cursor stays under it.
    const w = toWorld(p.x, p.y);
    const k = wheelZoom?.k ?? new Spring(view.k, "spatial-smooth");
    k.target = Math.max(0.05, Math.min(6, k.target * factor));
    wheelZoom = { k, ax: p.x, ay: p.y, wx: w.x, wy: w.y };
    requestDraw();
  }

  function zoomButton(factor: number): void {
    // Zoom around the middle of the screen, from wherever a running zoom is heading.
    const from = viewAnim
      ? { x: viewAnim.x.target, y: viewAnim.y.target, k: viewAnim.k.target }
      : { ...view };
    const k = Math.max(0.05, Math.min(6, from.k * factor));
    const f = k / from.k;
    autoFit = false;
    animateView({ x: from.x * f, y: from.y * f, k });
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
    if (autoFit && !viewAnim) fit(false);
    requestDraw();
  }

  /** Leaving: a quick fade with a slight shrink, faster than the entrance (never bounces). */
  function graphOut(node: Element) {
    return exitFade(node, { scale: 0.97 });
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
      clearTimeout(longPress);
      finishDrag();
      for (const n of nodes) remember(n);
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

<div class="graph-view" bind:this={host} out:graphOut>
  <canvas
    bind:this={canvas}
    class="graph-canvas"
    aria-label={t("graph.aria", { n: shown })}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerleave={onPointerLeave}
    oncontextmenu={onContextMenu}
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
    {#if pinnedCount > 0}
      <button
        type="button"
        class="floating-btn graph-unpin"
        aria-label={t("graph.unpinAll")}
        title={t("graph.unpinAll")}
        onclick={unpinAll}><Icon name="undo" size={18} /></button
      >
    {/if}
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
