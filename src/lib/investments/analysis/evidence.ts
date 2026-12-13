import { redact } from "@/lib/redact";
import type { Cma } from "../cma";
import type { Fact, FactValue } from "../macro/lines";
import { BPS, SLEEVES, type Tier } from "../types";
import type { Candidate } from "./candidates";
import { factorLine } from "./factors";
import type { MixRisk } from "./risk";
import { formatStatForPrompt, type StatKey, type StatValue, statValues } from "./stat-keys";
import type { ResolvedSource } from "./validate";

/**
 * Every fact the model may lean on, by id. Pure.
 *
 * The model never supplies a number, a link or a fact: it cites ids, and
 * code resolves each to what it computed or stored. An id that isn't here
 * doesn't exist, so a citation can't be invented.
 *
 *   S:VWCE.XETRA.ret1y   a price statistic
 *   F:AAPL.US.roe        a figure from public filings
 *   Q:AAPL.US.score      how it compares with its peers
 *   M:us_yields          a market or macro reading
 *   A:core_equity        the app's own long-term assumption
 *   R:moderate.vol       something about the tier's plan
 *   I:finances           the investor's situation, rounded
 *   N12                  a stored headline (untrusted text)
 */

export interface Evidence {
  id: string;
  /** English, as the model sees it. */
  text: string;
  /** The instrument it is about, when it is about one. */
  symbol?: string;
  /** End of the latest period filed when the figure comes from filings: it can be a while ago. */
  periodEnd?: string;
  /** For the card: the statistic or headline behind it. */
  stat?: StatValue;
  source?: ResolvedSource;
  /** For the page: a market reading's main number. */
  value?: FactValue;
}

/** Evidence by upper-cased id. */
export type Registry = ReadonlyMap<string, Evidence>;

export function registryOf(...groups: readonly (readonly Evidence[])[]): Registry {
  return new Map(groups.flat().map((e) => [e.id.toUpperCase(), e]));
}

/**
 * What one prompt actually showed: these facts and these headlines. Citations
 * are resolved against it, so an answer can't lean on something it never saw.
 */
export function shownEvidence(
  registry: Registry,
  headlines: readonly { id: string }[],
  ...facts: readonly (readonly Evidence[])[]
): Registry {
  return registryOf(
    ...facts,
    headlines.flatMap((h) => registry.get(h.id.toUpperCase()) ?? []),
  );
}

/** Whether two instruments have a return over the same period: without one, neither can be called better. */
export function comparable(a: readonly Evidence[], b: readonly Evidence[]): boolean {
  const periods = (facts: readonly Evidence[]) =>
    facts.flatMap((f) => (f.stat?.key.startsWith("ret") ? [f.stat.key] : []));
  const other = new Set(periods(b));
  return periods(a).some((key) => other.has(key));
}

const FUNDAMENTAL_KEYS: ReadonlySet<StatKey> = new Set<StatKey>([
  "revGrowth",
  "netMargin",
  "roe",
  "debtEq",
  "earnYield",
]);

type Instrument = Pick<
  Candidate,
  "symbol" | "stats" | "terBps" | "beta" | "fundamentals" | "factors" | "kind"
>;

/** An instrument's statistics, filings and factor score. */
export function instrumentEvidence(c: Instrument): Evidence[] {
  const stats = statValues(c.stats, {
    terBps: c.terBps,
    beta: c.beta,
    fundamentals: c.fundamentals,
  });
  const out: Evidence[] = stats.map((stat) => {
    const filed = FUNDAMENTAL_KEYS.has(stat.key);
    return {
      id: `${filed ? "F" : "S"}:${c.symbol}.${stat.key}`,
      text: `${stat.key}=${formatStatForPrompt(stat)}`,
      symbol: c.symbol,
      ...(filed && c.fundamentals && { periodEnd: c.fundamentals.asOf }),
      stat,
    };
  });
  const score = c.kind === "core" ? null : factorLine(c.factors);
  if (score) out.push({ id: `Q:${c.symbol}.score`, text: score, symbol: c.symbol });
  return out;
}

export function marketEvidence(facts: readonly Fact[]): Evidence[] {
  return facts.map((f) => ({
    id: `M:${f.key}`,
    text: f.text,
    ...(f.value && { value: f.value }),
  }));
}

export function investorEvidence(facts: readonly Fact[]): Evidence[] {
  return facts.map((f) => ({ id: `I:${f.key}`, text: f.text }));
}

export function assumptionEvidence(cma: Cma): Evidence[] {
  return SLEEVES.map((s) => ({
    id: `A:${s}`,
    text: `${s}: assumed long-term return ${(cma.sleeves[s].returnBps / 100).toFixed(1)}%/y, volatility ${(cma.sleeves[s].volBps / 100).toFixed(1)}%/y`,
  }));
}

/**
 * Headlines keep their stored id, so a citation means the same in every run.
 * The text is what a model reads; the page shows the source's own title.
 */
export function headlineEvidence(sources: readonly ResolvedSource[]): Evidence[] {
  return sources.map((source) => ({ id: source.id, text: redact(source.title), source }));
}

const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const bps1 = (v: number) => `${Number((v / 100).toFixed(1))}%`;

export interface PlanFacts {
  tier: Tier;
  holdings: readonly { listingId: number; symbol: string; weightBps: number }[];
  cashBps: number;
  risk: MixRisk | null;
  /** Weights of the tier's current recommendation, by symbol, cash left out; empty when there is none. */
  previous: ReadonlyMap<string, number>;
}

/** What code decided for a tier: weights, what changed and the risk of the mix. */
export function planEvidence(p: PlanFacts): Evidence[] {
  const out: Evidence[] = [];
  const add = (key: string, text: string, symbol?: string) =>
    out.push({ id: `R:${p.tier}.${key}`, text, ...(symbol && { symbol }) });
  const shares = new Map(p.risk?.lines.map((l) => [l.listingId, l.riskShare]));
  const now = new Map(p.holdings.map((h) => [h.symbol, h.weightBps]));
  for (const h of p.holdings) {
    add(`${h.symbol}.weight`, `${h.symbol} is ${bps1(h.weightBps)} of the plan`, h.symbol);
    const share = shares.get(h.listingId);
    if (share !== undefined) {
      add(`${h.symbol}.risk`, `${h.symbol} brings ${pct1(share)} of the plan's risk`, h.symbol);
    }
  }
  add("cash", `cash is ${bps1(p.cashBps)} of the plan`);
  if (p.previous.size > 0) {
    const cashBefore = Math.max(0, BPS - [...p.previous.values()].reduce((s, w) => s + w, 0));
    if (cashBefore !== p.cashBps) {
      add("cash.change", `cash goes from ${bps1(cashBefore)} to ${bps1(p.cashBps)}`);
    }
    for (const symbol of new Set([...p.previous.keys(), ...now.keys()])) {
      const before = p.previous.get(symbol) ?? 0;
      const after = now.get(symbol) ?? 0;
      if (before === after) continue;
      add(`${symbol}.change`, `${symbol} goes from ${bps1(before)} to ${bps1(after)}`, symbol);
    }
  }
  if (p.risk) {
    add("vol", `the plan's volatility is ${pct1(p.risk.volatility)} a year`);
    add(
      "cvar",
      `in its worst 5% of weeks it lost ${pct1(p.risk.cvar95Week)} on average (a gain counts as 0.0%)`,
    );
    add(
      "drawdown",
      `its worst fall over the last ${p.risk.drawdownWeeks} weeks would have been -${pct1(p.risk.maxDrawdown)}`,
    );
  }
  return out;
}

export interface Citations {
  found: Evidence[];
  /** Ids that resolve to nothing. */
  unknown: number;
}

/** Cited ids to facts, in order and without repeats. Brackets, case and a swapped S/F are forgiven. */
export function resolveCites(ids: readonly string[], registry: Registry): Citations {
  const found: Evidence[] = [];
  let unknown = 0;
  for (const raw of ids) {
    const id = raw.replace(/[[\]()\s]/g, "").toUpperCase();
    const swapped = id.startsWith("S:") ? `F:${id.slice(2)}` : `S:${id.slice(2)}`;
    const hit = registry.get(id) ?? (/^[SF]:/.test(id) ? registry.get(swapped) : undefined);
    if (!hit) unknown += 1;
    else if (!found.includes(hit)) found.push(hit);
  }
  return { found, unknown };
}

/** Bracketed ids left in prose ("[S:X.ret1y, N12]"): a reader can't use them. */
const ID = "(?:[SFQMARI]:[\\w.-]+|N\\d+)";
const INLINE_IDS = new RegExp(`[[(]${ID}(?:[,;] ?${ID})*[\\])]`, "gi");

export function withoutInlineIds(text: string): string {
  return text.replace(INLINE_IDS, "").replace(/ +([.,;:])/g, "$1");
}
