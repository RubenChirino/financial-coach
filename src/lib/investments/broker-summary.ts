/**
 * The portfolio split by broker, and where the same orders would have cost
 * less. Pure and client-safe: the Portfolio tab computes it from the views it
 * already has.
 */
import {
  availableInEurope,
  BROKER_CATALOG,
  type CatalogBroker,
  estimateOrderFee,
  matchCatalog,
} from "./broker-catalog";
import { priceReturnPct } from "./lots";
import type { HoldingView, LotView, TxnRow } from "./portfolio";

export interface BrokerRef {
  id: number;
  name: string;
  archived: boolean;
}

export interface BrokerPosition {
  key: string;
  name: string;
  symbol: string;
  unitsE8: number;
  costCents: number;
  valueCents: number | null;
  quoteCurrency: string;
  /** Price return of the lots at this broker, in `quoteCurrency` (see `priceReturnPct`). */
  priceReturnPct: number | null;
}

export interface BrokerGroup {
  /** Null for everything recorded without a broker. */
  brokerId: number | null;
  name: string | null;
  catalog: CatalogBroker | null;
  archived: boolean;
  positions: BrokerPosition[];
  costCents: number;
  /** Null when any position there has no price. */
  valueCents: number | null;
  unrealizedCents: number | null;
  /** Share of the priced portfolio value, 0–1; null without prices. */
  share: number | null;
  /** Buys and sells recorded there. */
  orders: number;
  tradedCents: number;
  /** Fees on those buys and sells. */
  orderFeesCents: number;
  /** Account and custody fees recorded as fee rows. */
  otherFeesCents: number;
  /**
   * Orders and fee rows left out of `tradedCents` and the fee totals because
   * no exchange rate into the home currency exists for their day.
   */
  unconverted: number;
}

export interface BrokerSummary {
  groups: BrokerGroup[];
  /** Buys, sells, dividends and fees recorded without a broker. */
  unassigned: TxnRow[];
}

/** Rows a broker can be set on after the fact; transfers always have theirs. */
const ASSIGNABLE: ReadonlySet<TxnRow["type"]> = new Set(["buy", "sell", "dividend", "fee"]);

export function isAssignable(row: TxnRow): boolean {
  return ASSIGNABLE.has(row.type);
}

function emptyGroup(broker: BrokerRef | null): BrokerGroup {
  return {
    brokerId: broker?.id ?? null,
    name: broker?.name ?? null,
    catalog: broker ? matchCatalog(broker.name) : null,
    archived: broker?.archived ?? false,
    positions: [],
    costCents: 0,
    valueCents: 0,
    unrealizedCents: 0,
    share: null,
    orders: 0,
    tradedCents: 0,
    orderFeesCents: 0,
    otherFeesCents: 0,
    unconverted: 0,
  };
}

type GroupFor = (brokerId: number | null) => BrokerGroup;

/** Each holding's lots, folded into one position per broker. */
function addHoldings(holdings: readonly HoldingView[], groupFor: GroupFor): void {
  for (const h of holdings) {
    const at = new Map<number | null, { p: BrokerPosition; lots: LotView[] }>();
    for (const lot of h.lots) {
      const entry = at.get(lot.brokerId) ?? {
        p: {
          key: h.key,
          name: h.name,
          symbol: h.symbol,
          unitsE8: 0,
          costCents: 0,
          valueCents: 0,
          quoteCurrency: h.quoteCurrency,
          priceReturnPct: null,
        },
        lots: [],
      };
      const { p } = entry;
      p.unitsE8 += lot.unitsE8;
      p.costCents += lot.costCents;
      p.valueCents = addOrNull(p.valueCents, lot.valueCents);
      entry.lots.push(lot);
      at.set(lot.brokerId, entry);
    }
    for (const [brokerId, { p, lots }] of at) {
      p.priceReturnPct = priceReturnPct(lots, h.quoteCurrency);
      const g = groupFor(brokerId);
      g.positions.push(p);
      g.costCents += p.costCents;
      g.valueCents = addOrNull(g.valueCents, p.valueCents);
    }
  }
}

/** Orders and fees per broker; returns the rows that have no broker yet. */
function addTransactions(transactions: readonly TxnRow[], groupFor: GroupFor): TxnRow[] {
  const unassigned: TxnRow[] = [];
  for (const r of transactions) {
    if (r.brokerId === null && isAssignable(r)) unassigned.push(r);
    // Home-currency amounts: a ledger can hold rows in a former home currency.
    // A row without a rate is counted apart, never added in its own currency.
    if (r.type === "buy" || r.type === "sell") {
      const g = groupFor(r.brokerId);
      g.orders += 1;
      if (r.homeGrossCents === null || r.homeFeesCents === null) g.unconverted += 1;
      else {
        g.tradedCents += r.homeGrossCents;
        g.orderFeesCents += r.homeFeesCents;
      }
    } else if (r.type === "fee") {
      const g = groupFor(r.brokerId);
      if (r.homeGrossCents === null || r.homeFeesCents === null) g.unconverted += 1;
      else g.otherFeesCents += r.homeGrossCents + r.homeFeesCents;
    }
  }
  return unassigned;
}

function addOrNull(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

function sizeOf(g: BrokerGroup): number {
  return g.valueCents ?? g.costCents;
}

/** Holdings, orders and fees per broker; brokers with nothing in them are left out. */
export function summarizeBrokers(
  holdings: readonly HoldingView[],
  transactions: readonly TxnRow[],
  brokers: readonly BrokerRef[],
): BrokerSummary {
  const byId = new Map(brokers.map((b) => [b.id, b]));
  const groups = new Map<number | null, BrokerGroup>();
  const groupFor: GroupFor = (id) => {
    let g = groups.get(id);
    if (!g) {
      g = emptyGroup(id === null ? null : (byId.get(id) ?? { id, name: "", archived: true }));
      groups.set(id, g);
    }
    return g;
  };
  addHoldings(holdings, groupFor);
  const unassigned = addTransactions(transactions, groupFor);

  const list = [...groups.values()];
  const allPriced = list.every((g) => g.valueCents !== null);
  const total = allPriced ? list.reduce((n, g) => n + (g.valueCents ?? 0), 0) : 0;
  for (const g of list) {
    g.unrealizedCents = g.valueCents === null ? null : g.valueCents - g.costCents;
    g.share = allPriced && total > 0 ? (g.valueCents ?? 0) / total : null;
    g.positions.sort((a, b) => (b.valueCents ?? b.costCents) - (a.valueCents ?? a.costCents));
  }
  // Biggest first; "no broker" last, as a to-do rather than a place.
  list.sort((a, b) => {
    if ((a.brokerId === null) !== (b.brokerId === null)) return a.brokerId === null ? 1 : -1;
    return sizeOf(b) - sizeOf(a) || b.orders - a.orders;
  });
  return { groups: list, unassigned };
}

/** Amounts in EUR cents: the fee models, and so the advice, are in EUR. */
export interface FeeAdvice {
  brokerId: number;
  brokerName: string;
  orders: number;
  /** What those orders cost there, as recorded. */
  paidCents: number;
  tradedCents: number;
  /** The cheapest catalog broker for the same orders. */
  alternative: CatalogBroker;
  estimateCents: number;
  savingsCents: number;
}

/** Savings smaller than this, or than this share of what was paid, aren't worth a switch. */
const MIN_SAVINGS_CENTS = 200;
const MIN_SAVINGS_SHARE = 0.25;

/**
 * For each broker with recorded order fees: the catalog broker (open to EU
 * clients, with a fee model) that would have charged least for the very same
 * orders, when the difference is worth mentioning. Only EUR ledgers: the fee
 * models are in EUR.
 */
export function adviseFees(
  transactions: readonly TxnRow[],
  brokers: readonly BrokerRef[],
): FeeAdvice[] {
  const candidates = BROKER_CATALOG.filter((b) => b.fees !== null && availableInEurope(b));
  const orders = eurOrdersByBroker(transactions);
  const advice: FeeAdvice[] = [];
  for (const broker of brokers) {
    const rows = orders.get(broker.id) ?? [];
    const paid = rows.reduce((n, r) => n + r.feesCents, 0);
    if (paid <= 0) continue;
    const best = cheapest(rows, candidates, matchCatalog(broker.name)?.key);
    if (!best) continue;
    const savings = paid - best.cents;
    if (savings < MIN_SAVINGS_CENTS || savings < paid * MIN_SAVINGS_SHARE) continue;
    advice.push({
      brokerId: broker.id,
      brokerName: broker.name,
      orders: rows.length,
      paidCents: paid,
      tradedCents: rows.reduce((n, r) => n + r.grossCents, 0),
      alternative: best.broker,
      estimateCents: best.cents,
      savingsCents: savings,
    });
  }
  return advice.sort((a, b) => b.savingsCents - a.savingsCents);
}

/** Buys and sells per broker, in EUR ledgers only (the fee models are in EUR). */
function eurOrdersByBroker(transactions: readonly TxnRow[]): Map<number, TxnRow[]> {
  const orders = new Map<number, TxnRow[]>();
  for (const r of transactions) {
    if ((r.type !== "buy" && r.type !== "sell") || r.brokerId === null) continue;
    if (r.currency !== "EUR" || r.grossCents <= 0) continue;
    const list = orders.get(r.brokerId) ?? [];
    list.push(r);
    orders.set(r.brokerId, list);
  }
  return orders;
}

/** The candidate that would have charged least for these orders, other than `own`. */
function cheapest(
  rows: readonly TxnRow[],
  candidates: readonly CatalogBroker[],
  own: string | undefined,
): { broker: CatalogBroker; cents: number } | null {
  let best: { broker: CatalogBroker; cents: number } | null = null;
  for (const c of candidates) {
    const model = c.fees;
    if (c.key === own || !model) continue;
    const cents = rows.reduce(
      (n, r) =>
        n + estimateOrderFee(model, r.grossCents, (r.quoteCurrency ?? r.currency) !== "EUR"),
      0,
    );
    if (!best || cents < best.cents) best = { broker: c, cents };
  }
  return best;
}
