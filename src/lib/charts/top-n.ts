export interface Slice {
  key: string;
  label: string;
  value: number;
  /** Series colour 1..7, or 8 for "Other". */
  tone: number;
  /** Keys folded into "Other". */
  members?: string[];
}

export const OTHER_KEY = "__other__";

/**
 * The `n` largest items, each with its own series colour, and the rest folded
 * into one "Other" slice (colour 8). An "Other" holding a single item is just
 * that item, so it is shown as itself. Items with no value are dropped.
 */
export function topNWithOther(
  items: readonly { key: string; label: string; value: number }[],
  n: number,
  otherLabel: string,
): Slice[] {
  const keep = Math.max(1, Math.min(n, 7));
  const sorted = items.filter((d) => d.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= keep + 1) {
    return sorted.map((d, i) => ({ ...d, tone: Math.min(i + 1, 7) }));
  }
  const head = sorted.slice(0, keep).map((d, i) => ({ ...d, tone: i + 1 }));
  const rest = sorted.slice(keep);
  return [
    ...head,
    {
      key: OTHER_KEY,
      label: otherLabel,
      value: rest.reduce((s, d) => s + d.value, 0),
      tone: 8,
      members: rest.map((d) => d.key),
    },
  ];
}
