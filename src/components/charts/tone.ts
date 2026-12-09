/**
 * Chart colours by role. `hub` follows the page's tide (indigo on Home, aqua
 * on Invest…); a number is a series slot 1..8 (8 = "Other").
 */
export type Tone = "hub" | "brand" | "gain" | "loss" | "warn" | "ink" | number;

export function toneVar(tone: Tone): string {
  if (typeof tone === "number")
    return `var(--series-${Math.min(Math.max(Math.round(tone), 1), 8)})`;
  switch (tone) {
    case "hub":
      return "var(--hub-accent)";
    case "brand":
      return "var(--brand)";
    case "gain":
      return "var(--gain)";
    case "loss":
      return "var(--loss)";
    case "warn":
      return "var(--warn)";
    case "ink":
      return "var(--chart-line)";
  }
}

/** Gain when a series ends at or above where it started, loss otherwise. */
export function trendTone(values: readonly number[]): "gain" | "loss" {
  const first = values[0] ?? 0;
  const last = values[values.length - 1] ?? 0;
  return last >= first ? "gain" : "loss";
}
