import type { BuyabilityReason } from "./symbols";
import { sleeveTargets, TIER_SPECS } from "./tiers";
import type { Distribution, Jurisdiction, Sleeve, Tier, Vehicle } from "./types";

/**
 * The rules-based baseline: one instrument per core sleeve, always available
 * and model-free. Pure.
 *
 * Within the sleeve's preferred exposure, the pick is the first by:
 *   1. something the user already holds (no churn, no fees, no tax);
 *   2. Spain: an accumulating share class (dividends aren't taxed until
 *      you sell) — EU listings are already required to be recommended;
 *   3. a listing in the home currency;
 *   4. the lowest TER (unknown TER ranks last);
 *   5. the largest fund (liquidity), then the symbol, for a stable order.
 * Equities are unhedged; fixed income is in, or hedged to, the home currency
 * when such a fund exists. The cash sleeve is money kept as cash, and the
 * baseline leaves the satellite empty.
 */

export interface UniverseItem {
  listingId: number;
  securityId: number;
  symbol: string;
  name: string;
  vehicle: Vehicle;
  sleeve: Sleeve | null;
  exposureKey: string | null;
  distribution: Distribution | null;
  terBps: number | null;
  hedgedTo: string | null;
  quoteCurrency: string;
  fundSizeMEur: number | null;
  /** Why the listing may not be recommended; null when it may. */
  blocked: BuyabilityReason | null;
  /** The user holds this security now. */
  held: boolean;
}

export type CoreSleeve = "core_equity" | "fixed_income" | "real_assets";
export const CORE_SLEEVES: readonly CoreSleeve[] = ["core_equity", "fixed_income", "real_assets"];

/** Exposures a core sleeve may use, in order of preference. */
export const CORE_EXPOSURES: Readonly<Record<CoreSleeve, readonly string[]>> = {
  core_equity: ["eq_global", "eq_developed"],
  fixed_income: ["bond_global_agg_eur_h", "bond_eur_gov", "bond_eur_corp"],
  real_assets: ["gold"],
};

/**
 * Exposures a core sleeve may add next to its anchor as a bounded tilt
 * (`TierSpec.tilts`). The baseline never uses them; the model may.
 */
export const TILT_EXPOSURES: Readonly<Record<"core_equity" | "fixed_income", readonly string[]>> = {
  core_equity: [
    "eq_us",
    "eq_europe",
    "eq_eurozone",
    "eq_japan",
    "eq_em",
    "eq_world_minvol",
    "eq_world_quality",
    "eq_world_value",
    "eq_world_small",
  ],
  fixed_income: ["bond_eur_gov_short", "bond_eur_gov", "bond_eur_infl", "bond_eur_corp"],
};

export interface BaselineOptions {
  home: string;
  jurisdiction: Jurisdiction;
}

/** Why the baseline picked an instrument, for the templated rationale. */
export type PickReason = "held" | "accumulating" | "home_currency" | "lowest_ter" | "ter_unknown";

/** The currency a fixed-income fund pays in for the holder, when known. */
function incomeCurrency(item: UniverseItem): string | null {
  if (item.hedgedTo) return item.hedgedTo;
  if (item.exposureKey?.startsWith("bond_eur") || item.exposureKey === "mm_eur") return "EUR";
  return null;
}

/** May `item` fill `sleeve` with `exposure`: recommendable, and unhedged for equities. */
export function eligible(item: UniverseItem, sleeve: CoreSleeve, exposure: string): boolean {
  if (item.blocked !== null || item.sleeve !== sleeve || item.exposureKey !== exposure)
    return false;
  // Currency risk is part of what equities pay for; hedging costs and is opt-in.
  if (sleeve === "core_equity" && item.hedgedTo) return false;
  return true;
}

const nullsLast = (a: number | null, b: number | null, dir: 1 | -1) => {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
};

export function compareForBaseline(
  a: UniverseItem,
  b: UniverseItem,
  opts: BaselineOptions,
): number {
  if (a.held !== b.held) return a.held ? -1 : 1;
  if (opts.jurisdiction === "ES") {
    const acc = (i: UniverseItem) => (i.distribution === "dist" ? 1 : 0);
    if (acc(a) !== acc(b)) return acc(a) - acc(b);
  }
  const home = (i: UniverseItem) => (i.quoteCurrency === opts.home ? 0 : 1);
  if (home(a) !== home(b)) return home(a) - home(b);
  return (
    nullsLast(a.terBps, b.terBps, 1) ||
    nullsLast(a.fundSizeMEur, b.fundSizeMEur, -1) ||
    a.symbol.localeCompare(b.symbol)
  );
}

export interface CorePick {
  item: UniverseItem;
  exposure: string;
  reasons: PickReason[];
}

/** The baseline instrument for a core sleeve, or null when none can be recommended. */
export function pickCore(
  items: readonly UniverseItem[],
  sleeve: CoreSleeve,
  opts: BaselineOptions,
): CorePick | null {
  for (const exposure of CORE_EXPOSURES[sleeve]) {
    let pool = items.filter((i) => eligible(i, sleeve, exposure));
    if (sleeve === "fixed_income") {
      const inHome = pool.filter((i) => incomeCurrency(i) === opts.home);
      if (inHome.length > 0) pool = inHome;
    }
    const sorted = [...pool].sort((a, b) => compareForBaseline(a, b, opts));
    const item = sorted[0];
    if (!item) continue;
    const reasons: PickReason[] = [];
    if (item.held) reasons.push("held");
    if (opts.jurisdiction === "ES" && item.distribution === "acc") reasons.push("accumulating");
    if (item.quoteCurrency === opts.home) reasons.push("home_currency");
    reasons.push(item.terBps === null ? "ter_unknown" : "lowest_ter");
    return { item, exposure, reasons };
  }
  return null;
}

export interface BaselineLine {
  sleeve: Sleeve;
  /** Null for the cash line. */
  pick: CorePick | null;
  weightBps: number;
}

export interface Baseline {
  tier: Tier;
  lines: BaselineLine[];
  /** Core sleeves with no instrument to recommend: their weight is kept as cash. */
  missing: CoreSleeve[];
}

export function buildBaseline(
  tier: Tier,
  items: readonly UniverseItem[],
  opts: BaselineOptions,
): Baseline {
  const targets = sleeveTargets(TIER_SPECS[tier], "baseline");
  const lines: BaselineLine[] = [];
  const missing: CoreSleeve[] = [];
  let cash = targets.cash;
  for (const sleeve of CORE_SLEEVES) {
    const weight = targets[sleeve];
    if (weight <= 0) continue;
    const pick = pickCore(items, sleeve, opts);
    if (!pick) {
      missing.push(sleeve);
      cash += weight;
      continue;
    }
    lines.push({ sleeve, pick, weightBps: weight });
  }
  if (cash > 0) lines.push({ sleeve: "cash", pick: null, weightBps: cash });
  return { tier, lines, missing };
}
