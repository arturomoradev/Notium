// Force-directed layout for the graph view, written for this app instead of pulling in d3:
// many-body repulsion through a Barnes–Hut quadtree (O(n log n), fine for thousands of notes),
// springs along the links and a weak pull to the centre so orphans stay in view. Same model
// and defaults as d3-force (velocity Verlet with decay, cooling `alpha`).

export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned position while the node is dragged. */
  fx: number | null;
  fy: number | null;
  /** Number of links, used for the node size and the spring strength. */
  degree: number;
}

export interface SimLink {
  source: number;
  target: number;
}

export interface LayoutOptions {
  /** Repulsion between nodes (negative pushes apart). */
  charge: number;
  /** Rest length of a link. */
  linkDistance: number;
  /** Pull towards the centre, per tick and unit of distance. */
  gravity: number;
  /** Barnes–Hut accuracy: a cell is treated as one body when size / distance < theta. */
  theta: number;
  /** Velocity kept after each tick. */
  velocityDecay: number;
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  charge: -60,
  linkDistance: 46,
  gravity: 0.04,
  theta: 0.9,
  velocityDecay: 0.6,
};

const ALPHA_MIN = 0.001;
const ALPHA_DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 300);

interface Quad {
  x0: number;
  y0: number;
  size: number;
  /** Total charge weight and its centre of mass. */
  mass: number;
  cx: number;
  cy: number;
  /** Leaf body (index) while the cell holds a single node. */
  body: number;
  children: (Quad | null)[] | null;
}

function newQuad(x0: number, y0: number, size: number): Quad {
  return { x0, y0, size, mass: 0, cx: 0, cy: 0, body: -1, children: null };
}

export class ForceLayout {
  nodes: SimNode[];
  links: SimLink[];
  alpha = 1;
  opts: LayoutOptions;
  private linkStrength: number[] = [];
  private linkBias: number[] = [];

  constructor(nodes: SimNode[], links: SimLink[], opts: Partial<LayoutOptions> = {}) {
    this.nodes = nodes;
    this.links = links;
    this.opts = { ...DEFAULT_LAYOUT, ...opts };
    this.prepareLinks();
  }

  /** Places nodes without a position on a sunflower spiral, like d3 does. */
  static seed(nodes: SimNode[]): void {
    const r0 = 10;
    const angle = Math.PI * (3 - Math.sqrt(5));
    nodes.forEach((n, i) => {
      if (Number.isFinite(n.x) && Number.isFinite(n.y)) return;
      const r = r0 * Math.sqrt(0.5 + i);
      n.x = r * Math.cos(i * angle);
      n.y = r * Math.sin(i * angle);
      n.vx = 0;
      n.vy = 0;
    });
  }

  private prepareLinks(): void {
    const count = new Array(this.nodes.length).fill(0);
    for (const l of this.links) {
      count[l.source]++;
      count[l.target]++;
    }
    this.nodes.forEach((n, i) => (n.degree = count[i]));
    // d3 defaults: weaker springs on hubs so they don't collapse their neighbourhood.
    this.linkStrength = this.links.map(
      (l) => 1 / Math.max(1, Math.min(count[l.source], count[l.target])),
    );
    this.linkBias = this.links.map((l) => count[l.source] / (count[l.source] + count[l.target]));
  }

  /** True while the layout is still moving noticeably. */
  get running(): boolean {
    return this.alpha >= ALPHA_MIN;
  }

  reheat(alpha = 0.3): void {
    this.alpha = Math.max(this.alpha, alpha);
  }

  tick(): void {
    const { nodes } = this;
    if (nodes.length === 0) return;
    this.alpha += (0 - this.alpha) * ALPHA_DECAY;
    const alpha = this.alpha;
    this.applyLinks(alpha);
    this.applyCharge(alpha);
    const g = this.opts.gravity * alpha;
    const keep = this.opts.velocityDecay;
    for (const n of nodes) {
      n.vx -= n.x * g;
      n.vy -= n.y * g;
      if (n.fx !== null && n.fy !== null) {
        n.x = n.fx;
        n.y = n.fy;
        n.vx = 0;
        n.vy = 0;
      } else {
        n.vx *= keep;
        n.vy *= keep;
        n.x += n.vx;
        n.y += n.vy;
      }
    }
  }

  private applyLinks(alpha: number): void {
    const { nodes, links } = this;
    const dist = this.opts.linkDistance;
    for (let i = 0; i < links.length; i++) {
      const s = nodes[links[i].source];
      const t = nodes[links[i].target];
      let x = t.x + t.vx - s.x - s.vx || jiggle();
      let y = t.y + t.vy - s.y - s.vy || jiggle();
      let l = Math.sqrt(x * x + y * y);
      l = ((l - dist) / l) * alpha * this.linkStrength[i];
      x *= l;
      y *= l;
      const b = this.linkBias[i];
      t.vx -= x * b;
      t.vy -= y * b;
      s.vx += x * (1 - b);
      s.vy += y * (1 - b);
    }
  }

  private applyCharge(alpha: number): void {
    const { nodes } = this;
    const root = this.buildTree();
    const strength = this.opts.charge;
    const theta2 = this.opts.theta * this.opts.theta;
    const stack: Quad[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      stack.length = 0;
      stack.push(root);
      while (stack.length) {
        const q = stack.pop()!;
        if (q.mass === 0) continue;
        let dx = q.cx - n.x;
        let dy = q.cy - n.y;
        let d2 = dx * dx + dy * dy;
        const far = (q.size * q.size) / theta2 < d2;
        if (q.children && !far) {
          for (const c of q.children) if (c) stack.push(c);
          continue;
        }
        if (q.body === i) continue;
        if (dx === 0) dx = jiggle();
        if (dy === 0) dy = jiggle();
        d2 = dx * dx + dy * dy;
        if (d2 < 1) d2 = Math.sqrt(d2);
        const w = (strength * alpha * q.mass) / d2;
        n.vx += dx * w;
        n.vy += dy * w;
      }
    }
  }

  private buildTree(): Quad {
    const { nodes } = this;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of nodes) {
      if (n.x < x0) x0 = n.x;
      if (n.y < y0) y0 = n.y;
      if (n.x > x1) x1 = n.x;
      if (n.y > y1) y1 = n.y;
    }
    const size = Math.max(x1 - x0, y1 - y0, 1) + 1;
    const root = newQuad(x0, y0, size);
    for (let i = 0; i < nodes.length; i++) insert(root, nodes, i, 0);
    accumulate(root, nodes);
    return root;
  }
}

function insert(q: Quad, nodes: SimNode[], i: number, depth: number): void {
  if (!q.children) {
    if (q.body < 0 && q.mass === 0) {
      q.body = i;
      q.mass = -1; // marks "holds one body" until accumulate() sets the real mass
      return;
    }
    // Coincident points (or absurd depth): keep them together in this leaf.
    if (depth > 40) {
      q.mass -= 1;
      return;
    }
    const prev = q.body;
    q.body = -1;
    q.mass = 0;
    q.children = [null, null, null, null];
    if (prev >= 0) insertChild(q, nodes, prev, depth);
  }
  insertChild(q, nodes, i, depth);
}

function insertChild(q: Quad, nodes: SimNode[], i: number, depth: number): void {
  const half = q.size / 2;
  const right = nodes[i].x >= q.x0 + half ? 1 : 0;
  const bottom = nodes[i].y >= q.y0 + half ? 1 : 0;
  const k = bottom * 2 + right;
  let c = q.children![k];
  if (!c) c = q.children![k] = newQuad(q.x0 + right * half, q.y0 + bottom * half, half);
  insert(c, nodes, i, depth + 1);
}

function accumulate(q: Quad, nodes: SimNode[]): void {
  if (!q.children) {
    if (q.body >= 0) {
      q.mass = -q.mass; // count of bodies stacked in this leaf (usually 1)
      q.cx = nodes[q.body].x;
      q.cy = nodes[q.body].y;
    }
    return;
  }
  let m = 0;
  let cx = 0;
  let cy = 0;
  for (const c of q.children) {
    if (!c) continue;
    accumulate(c, nodes);
    m += c.mass;
    cx += c.cx * c.mass;
    cy += c.cy * c.mass;
  }
  q.mass = m;
  q.cx = m ? cx / m : 0;
  q.cy = m ? cy / m : 0;
}

function jiggle(): number {
  return (Math.random() - 0.5) * 1e-6;
}
