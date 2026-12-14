import type { SeriesStats } from "../stats";
import type { CandidateSource } from "./candidates";

/**
 * Factor scores: how an instrument compares with its peers on signals that
 * have a long record in the literature. Pure, and never looks at holdings
 * (`held` is not read), so a ranking built on them reveals nothing about a
 * portfolio.
 *
 * Each signal is compared within a peer group only (single stocks, thematic
 * funds, equity tilts, bond tilts): raw values are winsorized at the peers'
 * 5th and 95th percentiles, then turned into z-scores. A missing signal
 * counts as average, so an instrument with less data ends nearer to 0 rather
 * than being judged on what little it has. That holds inside a factor too: a
 * company with only one of the three quality readings gets a third of its
 * quality score, and a third of its coverage.
 *
 * A score says "better than its peers on these signals", not "will go up".
 */

export const FACTORS = [
  "momentum",
  "trend",
  "lowVol",
  "recovery",
  "quality",
  "value",
  "growth",
] as const;
export type Factor = (typeof FACTORS)[number];

export type PeerGroup = "stock" | "thematic" | "equity_tilt" | "bond_tilt";

export interface FactorScores {
  group: PeerGroup;
  /** Weighted mean of the z-scores; missing factors count as 0. */
  composite: number;
  /** Share of the group's factor weight this instrument has data for (0–1). */
  coverage: number;
  /** Per factor, in standard deviations from the peers' mean; null without data. */
  z: Record<Factor, number | null>;
}

/** What each group is judged on. Bond funds only on momentum and trend: low volatility would just mean short duration. */
export const FACTOR_WEIGHTS: Readonly<
  Record<PeerGroup, Readonly<Partial<Record<Factor, number>>>>
> = {
  stock: {
    momentum: 0.3,
    trend: 0.15,
    lowVol: 0.15,
    recovery: 0.05,
    quality: 0.15,
    value: 0.1,
    growth: 0.1,
  },
  thematic: { momentum: 0.4, trend: 0.25, lowVol: 0.25, recovery: 0.1 },
  equity_tilt: { momentum: 0.4, trend: 0.25, lowVol: 0.25, recovery: 0.1 },
  bond_tilt: { momentum: 0.6, trend: 0.4 },
};

/**
 * Factors that count for nothing. A factor stays out of this list only while
 * it helps on months it wasn't chosen on: `pnpm backtest:invest` replays the
 * stored history and says which to add. Its verdict is applied here by hand,
 * so a ranking never changes without a commit that says why.
 *
 * Empty until that replay has run on enough real history: until then every
 * weight above is the literature's, not something measured on this universe.
 */
export const DISABLED_FACTORS: ReadonlySet<Factor> = new Set<Factor>();

/** Fewer peers with a value than this can't say what is usual: the signal is left out. */
export const MIN_PEERS = 4;
/** About a year of sessions: momentum needs it. */
export const MIN_FACTOR_OBSERVATIONS = 250;
const WINSOR = 0.05;
const MAX_Z = 3;

type Item = Pick<
  CandidateSource,
  "listingId" | "securityId" | "vehicle" | "sleeve" | "blocked" | "stats" | "fresh" | "fundamentals"
>;

export function peerGroup(item: Pick<Item, "vehicle" | "sleeve">): PeerGroup | null {
  if (item.sleeve === "satellite") return item.vehicle === "stock" ? "stock" : "thematic";
  if (item.sleeve === "core_equity") return "equity_tilt";
  if (item.sleeve === "fixed_income") return "bond_tilt";
  return null;
}

/** Return from `window` ago to a month ago: the last month tends to reverse. */
function skipLastMonth(window: number | null, month: number | null): number | null {
  if (window === null || month === null || month <= -1) return null;
  return (1 + window) / (1 + month) - 1;
}

/**
 * The raw signals behind the factors, all oriented so that higher is better.
 * A factor with several signals averages their z-scores; a missing one counts as 0.
 */
const SIGNALS: readonly { factor: Factor; read: (item: Item, s: SeriesStats) => number | null }[] =
  [
    { factor: "momentum", read: (_, s) => skipLastMonth(s.returns.y1, s.returns.m1) },
    { factor: "momentum", read: (_, s) => skipLastMonth(s.returns.m6, s.returns.m1) },
    { factor: "trend", read: (_, s) => s.sma200Gap },
    {
      factor: "trend",
      read: (_, s) => (s.sma50 !== null && s.sma200 ? s.sma50 / s.sma200 - 1 : null),
    },
    { factor: "lowVol", read: (_, s) => (s.vol252 === null ? null : -s.vol252) },
    { factor: "recovery", read: (_, s) => s.drawdown52w },
    { factor: "quality", read: (i) => i.fundamentals?.roe ?? null },
    { factor: "quality", read: (i) => i.fundamentals?.netMargin ?? null },
    {
      factor: "quality",
      read: (i) => {
        const debt = i.fundamentals?.debtToEquity ?? null;
        return debt === null ? null : -debt;
      },
    },
    { factor: "value", read: (i) => i.fundamentals?.earningsYield ?? null },
    { factor: "growth", read: (i) => i.fundamentals?.revenueGrowth ?? null },
  ];

/** Linear-interpolated quantile of sorted values. */
function quantile(sorted: readonly number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const a = sorted[lo] as number;
  const b = sorted[Math.ceil(pos)] as number;
  return a + (b - a) * (pos - lo);
}

/** A z-score function over the peers' winsorized values; null with too few peers or no spread. */
export function zScorer(peers: readonly number[]): ((value: number) => number) | null {
  if (peers.length < MIN_PEERS) return null;
  const sorted = [...peers].sort((a, b) => a - b);
  const lo = quantile(sorted, WINSOR);
  const hi = quantile(sorted, 1 - WINSOR);
  const clip = (v: number) => Math.min(hi, Math.max(lo, v));
  const clipped = sorted.map(clip);
  const mean = clipped.reduce((s, v) => s + v, 0) / clipped.length;
  const sd = Math.sqrt(clipped.reduce((s, v) => s + (v - mean) ** 2, 0) / clipped.length);
  if (!(sd > 1e-9)) return null;
  return (value) => Math.min(MAX_Z, Math.max(-MAX_Z, (clip(value) - mean) / sd));
}

const finite = (v: number | null): v is number => v !== null && Number.isFinite(v);

/** Enough history to compare: about a year of sessions. */
const scorable = (i: Item): i is Item & { stats: SeriesStats } =>
  i.stats !== null && i.stats.observations >= MIN_FACTOR_OBSERVATIONS;

/**
 * Scores for every instrument with a peer group and a year of data, keyed by
 * listing. Peers are recommendable instruments with a current price, one
 * listing per security; anything else is scored against them without moving
 * their averages. A disabled factor is as if it had never been defined: the
 * others keep their proportions.
 */
export function scoreFactors(
  items: readonly Item[],
  disabled: ReadonlySet<Factor> = DISABLED_FACTORS,
): Map<number, FactorScores> {
  const groups = new Map<PeerGroup, (Item & { stats: SeriesStats })[]>();
  for (const item of items) {
    const group = peerGroup(item);
    if (!group || !scorable(item)) continue;
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  const out = new Map<number, FactorScores>();
  for (const [group, members] of groups) {
    const seen = new Set<number>();
    const peers = members.filter(
      (m) =>
        m.blocked === null &&
        m.fresh !== false &&
        !seen.has(m.securityId) &&
        seen.add(m.securityId),
    );
    const scorers = SIGNALS.map((signal) => ({
      ...signal,
      z: zScorer(peers.map((p) => signal.read(p, p.stats)).filter(finite)),
    }));
    for (const m of members) out.set(m.listingId, scoreOne(group, m, scorers, disabled));
  }
  return out;
}

function scoreOne(
  group: PeerGroup,
  item: Item & { stats: SeriesStats },
  scorers: readonly ((typeof SIGNALS)[number] & { z: ((v: number) => number) | null })[],
  disabled: ReadonlySet<Factor>,
): FactorScores {
  const weights = FACTOR_WEIGHTS[group];
  const z = {} as Record<Factor, number | null>;
  let composite = 0;
  let covered = 0;
  let total = 0;
  for (const factor of FACTORS) {
    const weight = disabled.has(factor) ? 0 : (weights[factor] ?? 0);
    // Signals no peer group can be compared on say nothing about this instrument.
    const comparable = scorers.filter((s) => s.factor === factor && s.z);
    const values = comparable.flatMap((s) => {
      const raw = s.read(item, item.stats);
      return s.z && finite(raw) ? [s.z(raw)] : [];
    });
    z[factor] =
      weight > 0 && values.length > 0
        ? values.reduce((s, v) => s + v, 0) / comparable.length
        : null;
    total += weight;
    if (z[factor] === null) continue;
    composite += weight * (z[factor] as number);
    covered += (weight * values.length) / comparable.length;
  }
  if (total === 0) return { group, composite: 0, coverage: 0, z };
  return { group, composite: composite / total, coverage: covered / total, z };
}

/** The factors that moved the composite most, best or worst first by effect. */
export function leadingFactors(scores: FactorScores, n = 2): Factor[] {
  const weights = FACTOR_WEIGHTS[scores.group];
  const sign = scores.composite >= 0 ? 1 : -1;
  return FACTORS.map((f) => ({ f, effect: sign * (weights[f] ?? 0) * (scores.z[f] ?? 0) }))
    .filter((x) => x.effect > 0)
    .sort((a, b) => b.effect - a.effect)
    .slice(0, n)
    .map((x) => x.f);
}

const z1 = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

/** "score=+0.8 (momentum +1.2, trend +0.4)" for the prompt; null without any signal. */
export function factorLine(scores: FactorScores | null | undefined): string | null {
  if (!scores || scores.coverage === 0) return null;
  const parts = FACTORS.flatMap((f) => {
    const v = scores.z[f];
    return v === null ? [] : [`${f} ${z1(v)}`];
  });
  return `score=${z1(scores.composite)} (${parts.join(", ")})`;
}
