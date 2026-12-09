/**
 * FIFO lots from the transaction ledger. Pure: no I/O, recomputed on read,
 * so editing an old buy re-matches every later sell.
 *
 * Matching follows Spain's rule for homogeneous securities (Art. 37.2 LIRPF):
 * one FIFO queue per (security, ownership) across all brokers and listings.
 * Units are compared in today's split basis, so a sell after a split matches
 * the right share of a buy from before it.
 *
 * Definitions:
 *   cost basis = gross + buy fees
 *   proceeds   = gross − sell fees
 *   realized   = proceeds − matched cost basis
 */
import type { Ownership, TxnType } from "./types";

export interface LedgerTxn {
  id: number;
  type: TxnType;
  securityId: number;
  listingId: number | null;
  ownership: Ownership;
  brokerId: number | null;
  executedAt: number;
  /** Units as executed (×1e8). */
  unitsE8: number;
  /** Price per unit as executed, in the listing's quote currency. */
  price: number | null;
  /** Home currency per unit of the price currency at execution. */
  fxToHome: number | null;
  grossCents: number;
  feesCents: number;
  withholdingCents: number;
  linkedTransactionId: number | null;
  /** Split factor from the execution day to today (1 when no split since). */
  splitFactor: number;
}

export interface Lot {
  buyTxnId: number;
  securityId: number;
  listingId: number;
  ownership: Ownership;
  brokerId: number | null;
  openedAt: number;
  /** Remaining units, today's basis. */
  unitsE8: number;
  /** Units originally acquired, today's basis. */
  originalUnitsE8: number;
  /** Remaining cost basis in home-currency cents. */
  costCents: number;
  /** Entry price in today's basis (price ÷ split factor), quote currency. */
  entryPrice: number | null;
  entryFx: number | null;
}

export interface Realization {
  sellTxnId: number;
  buyTxnId: number;
  securityId: number;
  ownership: Ownership;
  unitsE8: number;
  openedAt: number;
  closedAt: number;
  costCents: number;
  proceedsCents: number;
  realizedCents: number;
}

export interface LedgerProblem {
  txnId: number;
  kind: "oversold" | "unpaired_transfer";
  /** Units that could not be matched (oversold). */
  unitsE8: number;
}

export interface LotsResult {
  open: Lot[];
  realized: Realization[];
  problems: LedgerProblem[];
}

const ACQUIRE_FIRST: Record<TxnType, number> = {
  buy: 0,
  transfer_in: 0,
  dividend: 1,
  fee: 1,
  transfer_out: 2,
  sell: 2,
};

/** Execution order: time, then acquisitions before disposals at the same instant, then id. */
export function ledgerOrder(a: LedgerTxn, b: LedgerTxn): number {
  return (
    a.executedAt - b.executedAt || ACQUIRE_FIRST[a.type] - ACQUIRE_FIRST[b.type] || a.id - b.id
  );
}

function todayUnits(txn: LedgerTxn): number {
  return Math.round(txn.unitsE8 * txn.splitFactor);
}

function queueKey(securityId: number, ownership: Ownership): string {
  return `${securityId}:${ownership}`;
}

function insertByAge(queue: Lot[], lot: Lot): void {
  let i = queue.length;
  while (
    i > 0 &&
    ((queue[i - 1] as Lot).openedAt > lot.openedAt ||
      ((queue[i - 1] as Lot).openedAt === lot.openedAt &&
        (queue[i - 1] as Lot).buyTxnId > lot.buyTxnId))
  ) {
    i--;
  }
  queue.splice(i, 0, lot);
}

/** Splits `units` off the front of a lot, moving cost pro rata (exact when taking all). */
function takeFrom(lot: Lot, units: number): number {
  const cost =
    units === lot.unitsE8 ? lot.costCents : Math.round((lot.costCents * units) / lot.unitsE8);
  lot.unitsE8 -= units;
  lot.costCents -= cost;
  return cost;
}

/** A lot with what `priceReturnPct` needs: its entry price and today's price, both in `quoteCurrency`. */
export interface PricedLot {
  unitsE8: number;
  entryPrice: number | null;
  priceNow: number | null;
  quoteCurrency: string;
}

/**
 * Return in the quote currency: today's price against the units-weighted entry
 * price, leaving out fees and exchange-rate moves. Most broker apps show a
 * foreign stock's return this way. Null when there are no lots, or any lot
 * has no entry price or price, or is quoted in a currency other than `currency`.
 */
export function priceReturnPct(lots: readonly PricedLot[], currency: string): number | null {
  let entry = 0;
  let now = 0;
  for (const lot of lots) {
    if (lot.entryPrice === null || lot.priceNow === null || lot.quoteCurrency !== currency) {
      return null;
    }
    entry += lot.unitsE8 * lot.entryPrice;
    now += lot.unitsE8 * lot.priceNow;
  }
  return entry > 0 ? now / entry - 1 : null;
}

export function buildLots(txns: readonly LedgerTxn[]): LotsResult {
  const queues = new Map<string, Lot[]>();
  const realized: Realization[] = [];
  const problems: LedgerProblem[] = [];
  const byId = new Map(txns.map((t) => [t.id, t]));

  const queueFor = (t: LedgerTxn) => {
    const key = queueKey(t.securityId, t.ownership);
    let q = queues.get(key);
    if (!q) {
      q = [];
      queues.set(key, q);
    }
    return q;
  };

  for (const t of [...txns].sort(ledgerOrder)) {
    const units = todayUnits(t);
    const pairedOut =
      t.type === "transfer_in" &&
      t.linkedTransactionId !== null &&
      byId.get(t.linkedTransactionId)?.type === "transfer_out";

    if (t.type === "buy" || (t.type === "transfer_in" && !pairedOut)) {
      // An unpaired transfer_in brings a position from outside at its stated cost.
      if (units <= 0 || t.listingId === null) continue;
      insertByAge(queueFor(t), {
        buyTxnId: t.id,
        securityId: t.securityId,
        listingId: t.listingId,
        ownership: t.ownership,
        brokerId: t.brokerId,
        openedAt: t.executedAt,
        unitsE8: units,
        originalUnitsE8: units,
        costCents: t.grossCents + t.feesCents,
        entryPrice: t.price === null ? null : t.price / t.splitFactor,
        entryFx: t.fxToHome,
      });
      continue;
    }

    if (t.type === "transfer_out") {
      const inTxn = t.linkedTransactionId === null ? undefined : byId.get(t.linkedTransactionId);
      if (inTxn?.type !== "transfer_in") {
        problems.push({ txnId: t.id, kind: "unpaired_transfer", unitsE8: 0 });
        continue;
      }
      // Move the oldest units at the source broker to the destination broker.
      // Dates and cost travel with them: a transfer realizes nothing.
      const queue = queueFor(t);
      let left = units;
      for (let i = 0; i < queue.length && left > 0; i++) {
        const lot = queue[i] as Lot;
        if (lot.brokerId !== t.brokerId) continue;
        const take = Math.min(left, lot.unitsE8);
        if (take === lot.unitsE8) {
          lot.brokerId = inTxn.brokerId;
        } else {
          const cost = takeFrom(lot, take);
          queue.splice(i + 1, 0, {
            ...lot,
            unitsE8: take,
            originalUnitsE8: take,
            costCents: cost,
            brokerId: inTxn.brokerId,
          });
          i++;
        }
        left -= take;
      }
      if (left > 0) problems.push({ txnId: t.id, kind: "oversold", unitsE8: left });
      continue;
    }

    if (t.type !== "sell" || units <= 0) continue;

    const queue = queueFor(t);
    const proceedsTotal = t.grossCents - t.feesCents;
    let left = units;
    let proceedsLeft = proceedsTotal;
    while (left > 0 && queue.length > 0) {
      const lot = queue[0] as Lot;
      const take = Math.min(left, lot.unitsE8);
      const cost = takeFrom(lot, take);
      left -= take;
      // Proceeds pro rata by units; the last matched piece takes the remainder.
      const proceeds = left === 0 ? proceedsLeft : Math.round((proceedsTotal * take) / units);
      proceedsLeft -= proceeds;
      realized.push({
        sellTxnId: t.id,
        buyTxnId: lot.buyTxnId,
        securityId: t.securityId,
        ownership: t.ownership,
        unitsE8: take,
        openedAt: lot.openedAt,
        closedAt: t.executedAt,
        costCents: cost,
        proceedsCents: proceeds,
        realizedCents: proceeds - cost,
      });
      if (lot.unitsE8 === 0) queue.shift();
    }
    if (left > 0) problems.push({ txnId: t.id, kind: "oversold", unitsE8: left });
  }

  const open: Lot[] = [];
  for (const q of queues.values()) for (const lot of q) if (lot.unitsE8 > 0) open.push(lot);
  open.sort((a, b) => a.openedAt - b.openedAt || a.buyTxnId - b.buyTxnId);
  return { open, realized, problems };
}

/** Units held per (security, ownership) right after `atMs`, today's basis. */
export function heldUnitsAt(txns: readonly LedgerTxn[], atMs: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const lot of buildLots(txns.filter((t) => t.executedAt <= atMs)).open) {
    const key = queueKey(lot.securityId, lot.ownership);
    out.set(key, (out.get(key) ?? 0) + lot.unitsE8);
  }
  return out;
}
