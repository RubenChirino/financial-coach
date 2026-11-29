import type { Realization } from "../lots";
import type { Ownership } from "../types";

/**
 * Spain: estimated tax on investment income (base imponible del ahorro).
 * Pure. Everything here is an estimate, not tax advice: it knows only what
 * the ledger holds, in euros.
 *
 * - The savings-base scale by year (art. 66 and 76 LIRPF).
 * - The 2-month rule (art. 33.5.f LIRPF): a loss on a sale is not computable
 *   while homogeneous securities bought within two months before or after
 *   it are still held; one year for securities not traded on an EU
 *   regulated market. The deferred loss counts as those units are sold.
 * - Gains and losses net against each other; a net loss offsets up to 25%
 *   of the investment income (dividends) and the rest carries forward for
 *   four years (art. 49 LIRPF).
 */

export interface Bracket {
  /** Upper bound of the band in cents; null = no limit. */
  upToCents: number | null;
  rateBps: number;
}

const k = (euros: number) => euros * 100;

/** The state and regional halves together, as the general scale. */
export const ES_SAVINGS_SCALES: Readonly<Record<number, readonly Bracket[]>> = {
  2023: [
    { upToCents: k(6_000), rateBps: 1_900 },
    { upToCents: k(50_000), rateBps: 2_100 },
    { upToCents: k(200_000), rateBps: 2_300 },
    { upToCents: k(300_000), rateBps: 2_700 },
    { upToCents: null, rateBps: 2_800 },
  ],
  2024: [
    { upToCents: k(6_000), rateBps: 1_900 },
    { upToCents: k(50_000), rateBps: 2_100 },
    { upToCents: k(200_000), rateBps: 2_300 },
    { upToCents: k(300_000), rateBps: 2_700 },
    { upToCents: null, rateBps: 2_800 },
  ],
  2025: [
    { upToCents: k(6_000), rateBps: 1_900 },
    { upToCents: k(50_000), rateBps: 2_100 },
    { upToCents: k(200_000), rateBps: 2_300 },
    { upToCents: k(300_000), rateBps: 2_700 },
    { upToCents: null, rateBps: 3_000 },
  ],
  2026: [
    { upToCents: k(6_000), rateBps: 1_900 },
    { upToCents: k(50_000), rateBps: 2_100 },
    { upToCents: k(200_000), rateBps: 2_300 },
    { upToCents: k(300_000), rateBps: 2_700 },
    { upToCents: null, rateBps: 3_000 },
  ],
};

const SCALE_YEARS = Object.keys(ES_SAVINGS_SCALES)
  .map(Number)
  .sort((a, b) => a - b);

/** The scale for a year; outside the stored years, the nearest one, marked as assumed. */
export function scaleFor(year: number): {
  year: number;
  brackets: readonly Bracket[];
  assumed: boolean;
} {
  const exact = ES_SAVINGS_SCALES[year];
  if (exact) return { year, brackets: exact, assumed: false };
  const nearest =
    year > (SCALE_YEARS.at(-1) as number)
      ? (SCALE_YEARS.at(-1) as number)
      : (SCALE_YEARS[0] as number);
  return {
    year: nearest,
    brackets: ES_SAVINGS_SCALES[nearest] as readonly Bracket[],
    assumed: true,
  };
}

/** Progressive tax on a savings base. */
export function savingsTax(baseCents: number, brackets: readonly Bracket[]): number {
  let left = Math.max(0, baseCents);
  let floor = 0;
  let tax = 0;
  for (const b of brackets) {
    if (left <= 0) break;
    const width = b.upToCents === null ? left : Math.max(0, b.upToCents - floor);
    const taxed = Math.min(left, width);
    tax += (taxed * b.rateBps) / 10_000;
    left -= taxed;
    if (b.upToCents !== null) floor = b.upToCents;
  }
  return Math.round(tax);
}

// ---------------------------------------------------------------------------
// The 2-month rule
// ---------------------------------------------------------------------------

export interface Acquisition {
  buyTxnId: number;
  securityId: number;
  ownership: Ownership;
  at: number;
  /** Units bought, today's basis. */
  unitsE8: number;
}

export interface LossSale {
  sellTxnId: number;
  securityId: number;
  ownership: Ownership;
  at: number;
  /** Units sold at a loss (the lots that closed below cost). */
  unitsE8: number;
  /** Negative. */
  lossCents: number;
  /** One year instead of two months: not traded on an EU regulated market. */
  oneYear: boolean;
}

export interface WashBlock {
  buyTxnId: number;
  unitsE8: number;
}

export interface Deferral {
  sellTxnId: number;
  securityId: number;
  at: number;
  windowMonths: 2 | 12;
  lossCents: number;
  /** The part of the loss not computable yet (negative). */
  deferredCents: number;
  blocks: WashBlock[];
  /** Released as the blocking units were sold: per release instant, negative cents. */
  releases: { at: number; cents: number }[];
  /** Still deferred today (negative or 0). */
  pendingCents: number;
}

function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

/** Loss sales from FIFO realizations: the lots of each sale that closed below cost. */
export function lossSales(
  realized: readonly Realization[],
  oneYear: (securityId: number) => boolean,
): LossSale[] {
  const bySale = new Map<number, LossSale>();
  for (const r of realized) {
    if (r.realizedCents >= 0) continue;
    const row = bySale.get(r.sellTxnId);
    if (row) {
      row.unitsE8 += r.unitsE8;
      row.lossCents += r.realizedCents;
    } else {
      bySale.set(r.sellTxnId, {
        sellTxnId: r.sellTxnId,
        securityId: r.securityId,
        ownership: r.ownership,
        at: r.closedAt,
        unitsE8: r.unitsE8,
        lossCents: r.realizedCents,
        oneYear: oneYear(r.securityId),
      });
    }
  }
  return [...bySale.values()].sort((a, b) => a.at - b.at || a.sellTxnId - b.sellTxnId);
}

/**
 * Which losses the rule defers, and when they come back. A buy inside the
 * window blocks the loss for the units of it still held right after the
 * sale (a buy the same sale consumed doesn't count), and each unit blocks
 * one sale only. The deferred part comes back in proportion as the blocking
 * units are sold.
 */
export function washSales(
  sales: readonly LossSale[],
  buys: readonly Acquisition[],
  realized: readonly Realization[],
  now: number,
): Deferral[] {
  const used = new Map<number, number>();
  const consumedBy = (buyTxnId: number, until: number) =>
    realized
      .filter((r) => r.buyTxnId === buyTxnId && r.closedAt <= until)
      .reduce((n, r) => n + r.unitsE8, 0);
  const out: Deferral[] = [];
  for (const sale of sales) {
    const months = sale.oneYear ? 12 : 2;
    const from = addMonths(sale.at, -months);
    const to = addMonths(sale.at, months);
    let need = sale.unitsE8;
    const blocks: WashBlock[] = [];
    const window = buys
      .filter(
        (b) =>
          b.securityId === sale.securityId &&
          b.ownership === sale.ownership &&
          b.at >= from &&
          b.at <= to,
      )
      .sort((a, b) => a.at - b.at);
    for (const b of window) {
      if (need <= 0) break;
      // Bought before: only what this and earlier sales left counts.
      const held = b.at <= sale.at ? b.unitsE8 - consumedBy(b.buyTxnId, sale.at) : b.unitsE8;
      const free = held - (used.get(b.buyTxnId) ?? 0);
      if (free <= 0) continue;
      const take = Math.min(free, need);
      used.set(b.buyTxnId, (used.get(b.buyTxnId) ?? 0) + take);
      blocks.push({ buyTxnId: b.buyTxnId, unitsE8: take });
      need -= take;
    }
    const blocked = sale.unitsE8 - need;
    if (blocked <= 0) continue;
    const deferredCents = Math.round((sale.lossCents * blocked) / sale.unitsE8);
    // Releases: later sales of the blocking units, in proportion.
    const releases: { at: number; cents: number }[] = [];
    let releasedUnits = 0;
    for (const block of blocks) {
      let left = block.unitsE8;
      const later = realized
        .filter((r) => r.buyTxnId === block.buyTxnId && r.closedAt > sale.at && r.closedAt <= now)
        .sort((a, b) => a.closedAt - b.closedAt);
      for (const r of later) {
        if (left <= 0) break;
        const units = Math.min(left, r.unitsE8);
        left -= units;
        releasedUnits += units;
        releases.push({ at: r.closedAt, cents: Math.round((deferredCents * units) / blocked) });
      }
    }
    const releasedCents = releases.reduce((n, r) => n + r.cents, 0);
    out.push({
      sellTxnId: sale.sellTxnId,
      securityId: sale.securityId,
      at: sale.at,
      windowMonths: months,
      lossCents: sale.lossCents,
      deferredCents,
      blocks,
      releases,
      pendingCents: releasedUnits >= blocked ? 0 : deferredCents - releasedCents,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The yearly estimate
// ---------------------------------------------------------------------------

/** Years a net loss carries forward. */
export const CARRY_YEARS = 4;
/** Share of the investment income a net capital loss may offset. */
export const CROSS_OFFSET_BPS = 2_500;

export interface DividendIncome {
  at: number;
  grossCents: number;
  withholdingCents: number;
}

export interface TaxYear {
  year: number;
  gainsCents: number;
  /** Losses computable this year (negative): realized minus deferred plus released. */
  lossesCents: number;
  deferredCents: number;
  releasedCents: number;
  dividendsCents: number;
  withheldCents: number;
  /** Earlier years' net losses used this year (positive). */
  carriedUsedCents: number;
  /** This year's net loss set against dividends (positive). */
  crossOffsetCents: number;
  baseCents: number;
  taxCents: number;
  /** Net loss left to carry forward from this year (positive). */
  carryOutCents: number;
  scaleYear: number;
  scaleAssumed: boolean;
}

const yearOf = (ms: number, tz: string) =>
  Number(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric" }).format(ms));

/** Every year with a sale, a release or a dividend, oldest first. */
export function taxYears(input: {
  realized: readonly Realization[];
  deferrals: readonly Deferral[];
  dividends: readonly DividendIncome[];
  tz?: string;
}): TaxYear[] {
  const tz = input.tz ?? "Europe/Madrid";
  const years = new Map<number, TaxYear>();
  const row = (year: number): TaxYear => {
    let r = years.get(year);
    if (!r) {
      const scale = scaleFor(year);
      r = {
        year,
        gainsCents: 0,
        lossesCents: 0,
        deferredCents: 0,
        releasedCents: 0,
        dividendsCents: 0,
        withheldCents: 0,
        carriedUsedCents: 0,
        crossOffsetCents: 0,
        baseCents: 0,
        taxCents: 0,
        carryOutCents: 0,
        scaleYear: scale.year,
        scaleAssumed: scale.assumed,
      };
      years.set(year, r);
    }
    return r;
  };
  for (const r of input.realized) {
    const y = row(yearOf(r.closedAt, tz));
    if (r.realizedCents >= 0) y.gainsCents += r.realizedCents;
    else y.lossesCents += r.realizedCents;
  }
  for (const d of input.deferrals) {
    const y = row(yearOf(d.at, tz));
    y.deferredCents += d.deferredCents;
    y.lossesCents -= d.deferredCents;
    for (const rel of d.releases) {
      const ry = row(yearOf(rel.at, tz));
      ry.releasedCents += rel.cents;
      ry.lossesCents += rel.cents;
    }
  }
  for (const d of input.dividends) {
    const y = row(yearOf(d.at, tz));
    y.dividendsCents += d.grossCents;
    y.withheldCents += d.withholdingCents;
  }

  // Carry-forward queue: [year, cents left], oldest first.
  const carry: [number, number][] = [];
  const sorted = [...years.values()].sort((a, b) => a.year - b.year);
  for (const y of sorted) {
    // Losses older than four years expire.
    while (carry.length > 0 && (carry[0] as [number, number])[0] < y.year - CARRY_YEARS)
      carry.shift();
    let net = y.gainsCents + y.lossesCents;
    let income = y.dividendsCents;
    if (net > 0) {
      for (const c of carry) {
        if (net <= 0) break;
        const use = Math.min(c[1], net);
        c[1] -= use;
        net -= use;
        y.carriedUsedCents += use;
      }
    }
    while (carry.length > 0 && (carry[0] as [number, number])[1] <= 0) carry.shift();
    if (net < 0) {
      const offset = Math.min(-net, Math.floor((income * CROSS_OFFSET_BPS) / 10_000));
      y.crossOffsetCents = offset;
      income -= offset;
      net += offset;
      if (net < 0) {
        y.carryOutCents = -net;
        carry.push([y.year, -net]);
      }
      net = 0;
    }
    // What's left of the 25% cap takes older losses too.
    let room = Math.floor((y.dividendsCents * CROSS_OFFSET_BPS) / 10_000) - y.crossOffsetCents;
    for (const c of carry) {
      if (room <= 0 || income <= 0) break;
      if (c[0] === y.year) continue;
      const use = Math.min(c[1], room, income);
      c[1] -= use;
      room -= use;
      income -= use;
      y.carriedUsedCents += use;
    }
    while (carry.length > 0 && (carry[0] as [number, number])[1] <= 0) carry.shift();
    y.baseCents = Math.max(0, net) + Math.max(0, income);
    y.taxCents = savingsTax(y.baseCents, scaleFor(y.year).brackets);
  }
  return sorted;
}
