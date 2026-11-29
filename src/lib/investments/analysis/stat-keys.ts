import type { SeriesStats } from "../stats";

/**
 * The statistics a recommendation may cite, by key. Client-safe and pure.
 * The model names keys only; the values shown are the ones code computed,
 * frozen at analysis time.
 */

export const STAT_KEYS = [
  "ret1m",
  "ret6m",
  "ret1y",
  "ret3y",
  "ret5y",
  "vol1y",
  "volRatio",
  "maxDD",
  "dd52w",
  "sma200gap",
  "beta",
  "ter",
] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export interface StatValue {
  key: StatKey;
  value: number;
}

/** "pct": a share (0.153 = 15.3%); "pct_year": an annualized share; "ratio": a plain number. */
export type StatFormat = "pct" | "pct_year" | "ratio";

export const STAT_FORMAT: Readonly<Record<StatKey, StatFormat>> = {
  ret1m: "pct",
  ret6m: "pct",
  ret1y: "pct",
  ret3y: "pct_year",
  ret5y: "pct_year",
  vol1y: "pct",
  volRatio: "ratio",
  maxDD: "pct",
  dd52w: "pct",
  sma200gap: "pct",
  beta: "ratio",
  ter: "pct",
};

/** The stats shown on a baseline card, where no model picked any. */
export const DEFAULT_STATS: readonly StatKey[] = ["ret1y", "ret3y", "vol1y", "maxDD", "ter"];

export function isStatKey(value: string): value is StatKey {
  return (STAT_KEYS as readonly string[]).includes(value);
}

/** Every stat that has a value, in `STAT_KEYS` order. */
export function statValues(
  stats: SeriesStats | null,
  extra: { terBps: number | null; beta?: number | null },
): StatValue[] {
  const values: Record<StatKey, number | null | undefined> = {
    ret1m: stats?.returns.m1,
    ret6m: stats?.returns.m6,
    ret1y: stats?.returns.y1,
    ret3y: stats?.returns.y3,
    ret5y: stats?.returns.y5,
    vol1y: stats?.vol252,
    volRatio: stats?.volRatio,
    maxDD: stats?.maxDrawdown,
    dd52w: stats?.drawdown52w,
    sma200gap: stats?.sma200Gap,
    beta: extra.beta,
    ter: extra.terBps === null ? null : extra.terBps / 10_000,
  };
  return STAT_KEYS.flatMap((key) => {
    const value = values[key];
    return value === null || value === undefined || !Number.isFinite(value) ? [] : [{ key, value }];
  });
}

/** Compact English notation for the prompt: "+15.3%", "13.2%/y", "1.05". */
export function formatStatForPrompt(stat: StatValue): string {
  const format = STAT_FORMAT[stat.key];
  if (format === "ratio") return stat.value.toFixed(2);
  const pct = (stat.value * 100).toFixed(stat.key === "ter" ? 2 : 1);
  const showsSign = stat.key.startsWith("ret") || stat.key === "sma200gap";
  const signed = showsSign && stat.value >= 0 ? `+${pct}` : pct;
  return format === "pct_year" ? `${signed}%/y` : `${signed}%`;
}
