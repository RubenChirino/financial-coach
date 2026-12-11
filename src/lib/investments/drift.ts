import type { Sleeve } from "./types";
import { SLEEVES } from "./types";

export interface SleeveDrift {
  sleeve: Sleeve | "outside";
  /** Share of the priced value now, 0–1. */
  current: number;
  /** The plan's share, 0–1; 0 for what is outside it. */
  target: number;
}

/**
 * Each sleeve's share of the portfolio against the plan's. Holdings with no
 * sleeve are "outside" the plan; unpriced ones are left out, since their
 * share isn't known. Empty when nothing is priced. Client-safe and pure.
 */
export function sleeveDrift(
  holdings: readonly { sleeve: Sleeve | null; valueCents: number | null }[],
  targetBps: Readonly<Record<Sleeve, number>>,
): SleeveDrift[] {
  const by = new Map<Sleeve | "outside", number>();
  let total = 0;
  for (const h of holdings) {
    if (h.valueCents === null || h.valueCents <= 0) continue;
    const key = h.sleeve ?? "outside";
    by.set(key, (by.get(key) ?? 0) + h.valueCents);
    total += h.valueCents;
  }
  if (total === 0) return [];
  const planned = SLEEVES.reduce((s, k) => s + Math.max(0, targetBps[k]), 0) || 1;
  const rows: SleeveDrift[] = SLEEVES.flatMap((sleeve) => {
    const target = Math.max(0, targetBps[sleeve]) / planned;
    const current = (by.get(sleeve) ?? 0) / total;
    return target > 0 || current > 0 ? [{ sleeve, current, target }] : [];
  });
  const outside = by.get("outside");
  if (outside) rows.push({ sleeve: "outside", current: outside / total, target: 0 });
  return rows;
}
