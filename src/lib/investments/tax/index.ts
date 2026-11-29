import "server-only";

import { inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { investListings } from "@/db/schema";
import { isEuExchange } from "../exchanges";
import { loadLedger, toLedgerTxns } from "../ledger";
import { buildLots } from "../lots";
import { getInvestSettings, homeCurrencyOf } from "../settings";
import {
  type Acquisition,
  type Deferral,
  type DividendIncome,
  lossSales,
  type TaxYear,
  taxYears,
  washSales,
} from "./es";

/**
 * The jurisdiction module, picked by `invest_settings.jurisdiction`. Only
 * Spain is modelled; other jurisdictions get no estimate. Labelled
 * everywhere as an estimate, not tax advice.
 */

export interface DeferralView extends Deferral {
  symbol: string;
  /** The window is a guess: the listing's EU-regulated flag is unknown. */
  windowGuessed: boolean;
}

export type TaxView =
  | { status: "ok"; jurisdiction: "ES"; years: TaxYear[]; deferrals: DeferralView[] }
  | { status: "not_modelled" }
  /** The ledger isn't in euros, which the Spanish estimate needs. */
  | { status: "needs_eur"; home: string };

export async function getTaxView(userId: number, now = Date.now()): Promise<TaxView> {
  const settings = await getInvestSettings(userId);
  if ((settings?.jurisdiction ?? "ES") !== "ES") return { status: "not_modelled" };
  const home = await homeCurrencyOf(userId);
  if (home !== "EUR") return { status: "needs_eur", home };

  const ledger = await loadLedger(userId);
  const rows = ledger.rows.filter((r) => r.currency === "EUR");
  const scoped = { ...ledger, rows };
  const txns = toLedgerTxns(scoped);
  const lots = buildLots(txns);

  // The window per security: one year unless a listing trades on an EU regulated market.
  const listingIds = [...ledger.listings.keys()];
  const flags =
    listingIds.length > 0
      ? await db
          .select({
            id: investListings.id,
            securityId: investListings.securityId,
            exchange: investListings.exchange,
            euRegulated: investListings.euRegulated,
          })
          .from(investListings)
          .where(inArray(investListings.id, listingIds))
      : [];
  const eu = new Map<number, { eu: boolean; guessed: boolean }>();
  for (const f of flags) {
    const known = f.euRegulated;
    const isEu = known ?? isEuExchange(f.exchange);
    const prev = eu.get(f.securityId);
    // One EU-regulated listing is enough for the 2-month window.
    if (!prev || (isEu && !prev.eu)) eu.set(f.securityId, { eu: isEu, guessed: known === null });
  }
  const oneYear = (securityId: number) => !(eu.get(securityId)?.eu ?? true);

  const buys: Acquisition[] = txns
    .filter((t) => t.type === "buy")
    .map((t) => ({
      buyTxnId: t.id,
      securityId: t.securityId,
      ownership: t.ownership,
      at: t.executedAt,
      unitsE8: Math.round(t.unitsE8 * t.splitFactor),
    }));
  const deferrals = washSales(lossSales(lots.realized, oneYear), buys, lots.realized, now);
  const dividends: DividendIncome[] = txns
    .filter((t) => t.type === "dividend")
    .map((t) => ({
      at: t.executedAt,
      grossCents: t.grossCents,
      withholdingCents: t.withholdingCents,
    }));

  const symbolOf = new Map<number, string>();
  for (const l of ledger.listings.values()) {
    if (!symbolOf.has(l.securityId)) symbolOf.set(l.securityId, l.symbol);
  }
  return {
    status: "ok",
    jurisdiction: "ES",
    years: taxYears({ realized: lots.realized, deferrals, dividends }),
    deferrals: deferrals
      .map((d) => ({
        ...d,
        symbol: symbolOf.get(d.securityId) ?? "",
        windowGuessed: eu.get(d.securityId)?.guessed ?? true,
      }))
      .reverse(),
  };
}
