import { test } from "node:test";
import assert from "node:assert/strict";
import { ForceLayout } from "../src/lib/graph/forceLayout.ts";

const mk = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    x: NaN,
    y: NaN,
    vx: 0,
    vy: 0,
    fx: null,
    fy: null,
    degree: 0,
  }));

test("linked notes end up closer than unrelated ones, with finite positions", () => {
  const nodes = mk(12);
  // Two rings of six notes each, no link between them.
  const links = [];
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 6; i++) links.push({ source: r * 6 + i, target: r * 6 + ((i + 1) % 6) });
  ForceLayout.seed(nodes);
  const sim = new ForceLayout(nodes, links);
  while (sim.running) sim.tick();
  for (const n of nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  const d = (a, b) => Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
  assert.ok(d(0, 1) < d(0, 7), `ring neighbours ${d(0, 1)} vs other ring ${d(0, 7)}`);
  assert.equal(nodes[0].degree, 2);
});

test("coincident and pinned nodes don't break the layout", () => {
  const nodes = mk(5).map((n) => ({ ...n, x: 0, y: 0 }));
  nodes[0].fx = 50;
  nodes[0].fy = 50;
  const sim = new ForceLayout(nodes, [{ source: 0, target: 1 }]);
  for (let i = 0; i < 50; i++) sim.tick();
  assert.equal(nodes[0].x, 50);
  for (const n of nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  assert.ok(new Set(nodes.map((n) => `${n.x},${n.y}`)).size === 5, "stacked notes spread out");
});

test("a 3000-note vault settles quickly", () => {
  const nodes = mk(3000);
  const links = [];
  for (let i = 1; i < 3000; i++) links.push({ source: i, target: Math.floor(Math.random() * i) });
  ForceLayout.seed(nodes);
  const sim = new ForceLayout(nodes, links);
  const t0 = performance.now();
  for (let i = 0; i < 60; i++) sim.tick();
  const perTick = (performance.now() - t0) / 60;
  assert.ok(perTick < 40, `tick took ${perTick.toFixed(1)} ms`);
});

test("springs settle on their target, bounce when expressive and snap with reduced motion", async () => {
  const { Spring } = await import("../src/lib/motion.ts");
  const run = (s, seconds) => {
    let peak = -Infinity;
    for (let t = 0; t < seconds; t += 1 / 60) peak = Math.max(peak, s.step(1 / 60));
    return peak;
  };
  const bouncy = new Spring(0, "spatial-fast", 1);
  bouncy.target = 100;
  const peak = run(bouncy, 2);
  assert.ok(peak > 101, `fast spatial spring should overshoot, peaked at ${peak}`);
  assert.ok(bouncy.settled && Math.abs(bouncy.value - 100) < 0.01);

  // Retargeting mid-flight keeps the velocity instead of jumping.
  const s = new Spring(0, "spatial-default", 1);
  s.target = 50;
  run(s, 0.1);
  const before = s.value;
  s.target = -50;
  s.step(1 / 60);
  assert.ok(Math.abs(s.value - before) < 10, "no jump on retarget");

  const still = new Spring(0, "spatial-default", 0);
  still.target = 10;
  assert.equal(still.step(1 / 60), 10);
});
