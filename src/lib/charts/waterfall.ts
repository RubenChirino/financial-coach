export interface WaterfallStep {
  key: string;
  /** The change this step makes. Ignored for a total, which shows the running sum. */
  value: number;
  total?: boolean;
}

export interface WaterfallBar {
  key: string;
  start: number;
  end: number;
  kind: "up" | "down" | "total";
}

/**
 * Floating bars for a waterfall: income in, each outgoing, saved. Each change
 * starts where the previous one ended; a total runs from zero to the sum.
 */
export function waterfall(steps: readonly WaterfallStep[]): {
  bars: WaterfallBar[];
  min: number;
  max: number;
} {
  let running = 0;
  let min = 0;
  let max = 0;
  const bars = steps.map((s): WaterfallBar => {
    if (s.total) {
      min = Math.min(min, running);
      max = Math.max(max, running);
      return { key: s.key, start: 0, end: running, kind: "total" };
    }
    const start = running;
    running += s.value;
    min = Math.min(min, start, running);
    max = Math.max(max, start, running);
    return { key: s.key, start, end: running, kind: s.value >= 0 ? "up" : "down" };
  });
  return { bars, min, max };
}
