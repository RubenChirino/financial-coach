import "server-only";

import { inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { investSecurities } from "@/db/schema";
import { type CurrencyExposure, currencyExposure } from "./exposure";
import type { PortfolioView } from "./portfolio";

/** The look-through currency mix of the open holdings; null with nothing priced. */
export async function getCurrencyExposure(
  portfolio: PortfolioView,
): Promise<CurrencyExposure | null> {
  const ids = [...new Set(portfolio.holdings.map((h) => h.securityId))];
  if (ids.length === 0) return null;
  const meta = new Map(
    (
      await db
        .select({
          id: investSecurities.id,
          exposureKey: investSecurities.exposureKey,
          hedgedTo: investSecurities.hedgedTo,
          domicile: investSecurities.domicile,
          ccyExposureJson: investSecurities.ccyExposureJson,
        })
        .from(investSecurities)
        .where(inArray(investSecurities.id, ids))
    ).map((m) => [m.id, m]),
  );
  const exposure = currencyExposure(
    portfolio.holdings.map((h) => {
      const m = meta.get(h.securityId);
      return {
        vehicle: h.vehicle,
        exposureKey: m?.exposureKey ?? null,
        hedgedTo: m?.hedgedTo ?? null,
        domicile: m?.domicile ?? null,
        ccyExposureJson: m?.ccyExposureJson ?? null,
        quoteCurrency: h.quoteCurrency,
        valueCents: h.valueCents,
      };
    }),
    portfolio.homeCurrency,
  );
  return exposure.totalCents > 0 ? exposure : null;
}
