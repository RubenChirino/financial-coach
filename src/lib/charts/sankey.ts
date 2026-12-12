export interface SankeyNodeIn {
  id: string;
  /** 0 = leftmost. */
  column: number;
}

export interface SankeyLinkIn {
  source: string;
  target: string;
  value: number;
}

export interface SankeyNode extends SankeyNodeIn {
  value: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface SankeyLink extends SankeyLinkIn {
  width: number;
  /** Centre of the ribbon where it leaves the source and enters the target. */
  sy: number;
  ty: number;
  /**
   * The ribbon as a filled shape (not a thick stroke), so it stays the right
   * thickness when the SVG is stretched to its container's width.
   */
  path: string;
}

/**
 * A column Sankey (income sources → where it went → categories). Nodes keep
 * the order given within their column and are centred vertically; each
 * ribbon is as thick as its value. Links with no
 * value, or to unknown nodes, are dropped.
 */
export function sankeyLayout(
  nodesIn: readonly SankeyNodeIn[],
  linksIn: readonly SankeyLinkIn[],
  opts: { width: number; height: number; nodeWidth?: number; gap?: number },
): { nodes: SankeyNode[]; links: SankeyLink[] } {
  const nodeWidth = opts.nodeWidth ?? 12;
  const requestedGap = opts.gap ?? 10;
  const byId = new Map(nodesIn.map((n) => [n.id, n]));
  const valid = linksIn.filter((l) => l.value > 0 && byId.has(l.source) && byId.has(l.target));

  const inSum = new Map<string, number>();
  const outSum = new Map<string, number>();
  for (const l of valid) {
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.value);
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.value);
  }
  const flowOf = (id: string) => Math.max(inSum.get(id) ?? 0, outSum.get(id) ?? 0);

  const columns = Math.max(1, ...nodesIn.map((n) => n.column + 1));
  const cols: SankeyNodeIn[][] = Array.from({ length: columns }, () => []);
  for (const n of nodesIn) if (flowOf(n.id) > 0) cols[n.column]?.push(n);

  // Gaps may take at most half the height, so a column with many nodes
  // shrinks its gaps instead of leaving the nodes no room at all.
  const crowded = Math.max(1, ...cols.map((c) => c.length));
  const gap =
    crowded > 1 ? Math.min(requestedGap, (opts.height * 0.5) / (crowded - 1)) : requestedGap;

  // One value-to-pixels factor for every column, from the tightest one.
  let ky = Number.POSITIVE_INFINITY;
  for (const col of cols) {
    if (col.length === 0) continue;
    const sum = col.reduce((s, n) => s + flowOf(n.id), 0);
    ky = Math.min(ky, (opts.height - gap * (col.length - 1)) / sum);
  }
  if (!Number.isFinite(ky) || ky <= 0) return { nodes: [], links: [] };

  const xStep = columns > 1 ? (opts.width - nodeWidth) / (columns - 1) : 0;
  const nodes = new Map<string, SankeyNode>();
  cols.forEach((col, c) => {
    const used = col.reduce((s, n) => s + flowOf(n.id) * ky, 0) + gap * (col.length - 1);
    let y = (opts.height - used) / 2;
    for (const n of col) {
      const h = flowOf(n.id) * ky;
      const x0 = c * xStep;
      nodes.set(n.id, { ...n, value: flowOf(n.id), x0, x1: x0 + nodeWidth, y0: y, y1: y + h });
      y += h + gap;
    }
  });

  // Ribbons leave a node top-down in the order of their targets, and enter
  // in the order of their sources, so they don't cross at the node.
  const outOffset = new Map<string, number>();
  const inOffset = new Map<string, number>();
  const placed = valid.filter((l) => nodes.has(l.source) && nodes.has(l.target));
  const bySource = [...placed].sort(
    (a, b) => (nodes.get(a.target) as SankeyNode).y0 - (nodes.get(b.target) as SankeyNode).y0,
  );
  const sy = new Map<SankeyLinkIn, number>();
  for (const l of bySource) {
    const s = nodes.get(l.source) as SankeyNode;
    const off = outOffset.get(l.source) ?? 0;
    sy.set(l, s.y0 + off + (l.value * ky) / 2);
    outOffset.set(l.source, off + l.value * ky);
  }
  const byTarget = [...placed].sort(
    (a, b) => (nodes.get(a.source) as SankeyNode).y0 - (nodes.get(b.source) as SankeyNode).y0,
  );
  const ty = new Map<SankeyLinkIn, number>();
  for (const l of byTarget) {
    const t = nodes.get(l.target) as SankeyNode;
    const off = inOffset.get(l.target) ?? 0;
    ty.set(l, t.y0 + off + (l.value * ky) / 2);
    inOffset.set(l.target, off + l.value * ky);
  }

  const rd = (n: number) => Math.round(n * 100) / 100;
  const links = placed.map((l): SankeyLink => {
    const s = nodes.get(l.source) as SankeyNode;
    const t = nodes.get(l.target) as SankeyNode;
    const a = sy.get(l) as number;
    const b = ty.get(l) as number;
    const mid = (s.x1 + t.x0) / 2;
    const half = (l.value * ky) / 2;
    const [x0, x1, m] = [rd(s.x1), rd(t.x0), rd(mid)];
    const [a0, a1, b0, b1] = [rd(a - half), rd(a + half), rd(b - half), rd(b + half)];
    return {
      ...l,
      width: l.value * ky,
      sy: a,
      ty: b,
      path: `M${x0},${a0}C${m},${a0},${m},${b0},${x1},${b0}L${x1},${b1}C${m},${b1},${m},${a1},${x0},${a1}Z`,
    };
  });
  return { nodes: [...nodes.values()], links };
}
