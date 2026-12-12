import { z } from "zod";
import { BPS, type Vehicle } from "./types";

/**
 * Look-through currency exposure: which currencies a holding's value really
 * moves with, whatever currency it is quoted in. A world ETF listed in euros
 * is mostly dollars underneath; a euro-hedged bond fund is euros. Pure and
 * client-safe.
 *
 * The weights are approximate, rounded index weights reviewed on the date
 * below; a security's own `ccy_exposure_json` overrides them. Currencies are
 * exposure analysis only, never a buy recommendation (D1).
 */

export const LOOK_THROUGH_AS_OF = "2026-11";

/** Rounded currency weights per exposure key, in bps; "other" is everything else. */
export const EXPOSURE_CURRENCIES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // FTSE All-World / MSCI ACWI-like.
  eq_global: { USD: 6_400, EUR: 800, JPY: 500, GBP: 350, CHF: 230, other: 1_720 },
  // MSCI World-like (developed markets only).
  eq_developed: { USD: 7_200, EUR: 900, JPY: 550, GBP: 380, CHF: 250, other: 720 },
  // MSCI World factor and size indices: about the developed-market mix.
  eq_world_minvol: { USD: 6_300, JPY: 1_100, CHF: 600, EUR: 800, other: 1_200 },
  eq_world_quality: { USD: 7_400, EUR: 800, CHF: 500, JPY: 400, other: 900 },
  eq_world_value: { USD: 6_400, JPY: 900, EUR: 1_000, GBP: 600, other: 1_100 },
  eq_world_small: { USD: 6_200, JPY: 1_100, GBP: 500, EUR: 700, other: 1_500 },
  eq_japan: { JPY: 10_000 },
  eq_us: { USD: 10_000 },
  eq_us_tech: { USD: 10_000 },
  eq_global_tech: { USD: 8_500, other: 1_500 },
  eq_semis: { USD: 7_500, other: 2_500 },
  eq_robotics: { USD: 5_000, JPY: 2_000, EUR: 1_000, other: 2_000 },
  eq_clean_energy: { USD: 4_000, EUR: 2_500, other: 3_500 },
  eq_em: { other: 10_000 },
  eq_europe: { EUR: 5_000, GBP: 2_200, CHF: 1_500, other: 1_300 },
  eq_eurozone: { EUR: 10_000 },
  bond_eur_gov: { EUR: 10_000 },
  bond_eur_gov_short: { EUR: 10_000 },
  bond_eur_corp: { EUR: 10_000 },
  bond_eur_infl: { EUR: 10_000 },
  bond_global_agg_eur_h: { EUR: 10_000 },
  mm_eur: { EUR: 10_000 },
  cash_eur: { EUR: 10_000 },
  // Precious metals are priced and traded in dollars.
  gold: { USD: 10_000 },
  silver: { USD: 10_000 },
  platinum: { USD: 10_000 },
  palladium: { USD: 10_000 },
};

/** Country of domicile to its currency, for single stocks. */
const COUNTRY_CURRENCY: Readonly<Record<string, string>> = {
  US: "USD",
  GB: "GBP",
  CH: "CHF",
  JP: "JPY",
  DK: "DKK",
  SE: "SEK",
  NO: "NOK",
  CA: "CAD",
  AU: "AUD",
};
const EURO_AREA = new Set([
  "AT",
  "BE",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
]);

/** The shape of `invest_securities.ccy_exposure_json`. */
export const CcyExposure = z.object({
  weights: z.record(z.string().regex(/^([A-Z]{3}|other)$/), z.number().int().min(0).max(BPS)),
  asOf: z.string().max(10).optional(),
});

export type LookThroughSource = "security" | "hedged" | "exposure" | "domicile" | "quote";

export interface LookThroughInput {
  vehicle: Vehicle;
  exposureKey: string | null;
  hedgedTo: string | null;
  domicile: string | null;
  quoteCurrency: string;
  ccyExposureJson: string | null;
}

function normalized(weights: Readonly<Record<string, number>>): Record<string, number> {
  const sum = Object.values(weights).reduce((s, w) => s + w, 0);
  if (sum <= 0) return {};
  const out: Record<string, number> = {};
  for (const [c, w] of Object.entries(weights)) if (w > 0) out[c] = (w / sum) * BPS;
  return out;
}

/** One holding's currency weights (bps summing to 10,000) and where they came from. */
export function lookThrough(input: LookThroughInput): {
  weights: Record<string, number>;
  source: LookThroughSource;
} {
  if (input.ccyExposureJson) {
    try {
      const parsed = CcyExposure.safeParse(JSON.parse(input.ccyExposureJson));
      if (parsed.success) {
        const weights = normalized(parsed.data.weights);
        if (Object.keys(weights).length > 0) return { weights, source: "security" };
      }
    } catch {
      // Fall through to the curated tables.
    }
  }
  if (input.hedgedTo) return { weights: { [input.hedgedTo]: BPS }, source: "hedged" };
  const curated = input.exposureKey ? EXPOSURE_CURRENCIES[input.exposureKey] : undefined;
  if (curated) return { weights: normalized(curated), source: "exposure" };
  const cashKey = input.exposureKey?.match(/^cash_([a-z]{3})$/)?.[1];
  if (cashKey) return { weights: { [cashKey.toUpperCase()]: BPS }, source: "exposure" };
  if (input.vehicle === "stock" && input.domicile) {
    const ccy = EURO_AREA.has(input.domicile) ? "EUR" : COUNTRY_CURRENCY[input.domicile];
    if (ccy) return { weights: { [ccy]: BPS }, source: "domicile" };
  }
  return { weights: { [input.quoteCurrency]: BPS }, source: "quote" };
}

export interface CurrencyShare {
  currency: string;
  cents: number;
  bps: number;
}

export interface CurrencyExposure {
  asOf: string;
  totalCents: number;
  shares: CurrencyShare[];
  /** Value whose weights are a guess from the quote currency alone. */
  guessedCents: number;
  /** Share of the value in currencies other than the home one, in bps. */
  foreignBps: number;
}

/** The portfolio's look-through currency mix, largest first, "other" last. */
export function currencyExposure(
  rows: readonly (LookThroughInput & { valueCents: number | null })[],
  home: string,
): CurrencyExposure {
  const byCcy = new Map<string, number>();
  let total = 0;
  let guessed = 0;
  for (const r of rows) {
    if (r.valueCents === null || r.valueCents <= 0) continue;
    const { weights, source } = lookThrough(r);
    total += r.valueCents;
    if (source === "quote") guessed += r.valueCents;
    for (const [c, w] of Object.entries(weights)) {
      byCcy.set(c, (byCcy.get(c) ?? 0) + (r.valueCents * w) / BPS);
    }
  }
  const shares = [...byCcy]
    .map(([currency, cents]) => ({
      currency,
      cents: Math.round(cents),
      bps: total > 0 ? Math.round((cents / total) * BPS) : 0,
    }))
    .filter((s) => s.cents > 0)
    .sort((a, b) => (a.currency === "other" ? 1 : b.currency === "other" ? -1 : b.cents - a.cents));
  const homeCents = byCcy.get(home) ?? 0;
  return {
    asOf: LOOK_THROUGH_AS_OF,
    totalCents: total,
    shares,
    guessedCents: guessed,
    foreignBps: total > 0 ? Math.round(((total - homeCents) / total) * BPS) : 0,
  };
}
