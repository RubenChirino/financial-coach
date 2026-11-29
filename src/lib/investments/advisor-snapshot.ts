import "server-only";

import { getInvestorProfile } from "@/lib/opportunities/profile";
import { listAlerts } from "./alerts";
import { currentPlanRows } from "./analysis/current";
import { investEnabled } from "./config";
import { getCurrencyExposure } from "./exposure-data";
import { getPortfolio } from "./portfolio";
import { getInvestSettings } from "./settings";
import { profileToTier } from "./tiers";
import { BPS, type Sleeve, type Tier } from "./types";

/**
 * A compact Investments block for the advisor chat's snapshot. The chat may
 * discuss these instruments, and only these: the user's holdings and the
 * current plan of their tier. Anything else goes to /investments. Amounts
 * are whole units of the home currency; no account names, notes or brokers.
 */

export interface InvestmentsSnapshot {
  page: "/investments";
  tier: Tier;
  currency: string;
  investedValue: number;
  unrealizedGainPct: number | null;
  holdings: {
    symbol: string;
    name: string;
    sleeve: Sleeve | null;
    weightPct: number | null;
    gainPct: number | null;
  }[];
  plan: { symbol: string; name: string; sleeve: Sleeve; weightPct: number }[];
  openAlerts: { symbol: string | null; kind: string; action: string; severity: string }[];
  /** Share of the value outside the home currency, look-through. */
  foreignCurrencyPct: number | null;
}

const MAX_HOLDINGS = 12;
const MAX_ALERTS = 5;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Null when the feature is off, nothing is held or planned, or the tables are missing. */
export async function investmentsSnapshot(userId: number): Promise<InvestmentsSnapshot | null> {
  try {
    if (!investEnabled()) return null;
    const [portfolio, plans, settings, profile, alerts] = await Promise.all([
      getPortfolio(userId),
      currentPlanRows(userId),
      getInvestSettings(userId),
      getInvestorProfile(userId).catch(() => null),
      listAlerts(userId).catch(() => null),
    ]);
    const tier = profileToTier(profile, settings?.preferredTier ?? null).tier;
    const plan = (plans.get(tier) ?? []).filter((r) => r.status !== "dismissed");
    if (portfolio.holdings.length === 0 && plan.length === 0) return null;
    const invested = portfolio.holdings.reduce((n, h) => n + (h.valueCents ?? 0), 0);
    const cost = portfolio.holdings.reduce((n, h) => n + h.costCents, 0);
    const exposure = await getCurrencyExposure(portfolio).catch(() => null);
    return {
      page: "/investments",
      tier,
      currency: portfolio.homeCurrency,
      investedValue: Math.round(invested / 100),
      unrealizedGainPct: cost > 0 && invested > 0 ? round1((invested / cost - 1) * 100) : null,
      holdings: [...portfolio.holdings]
        .sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0))
        .slice(0, MAX_HOLDINGS)
        .map((h) => ({
          symbol: h.symbol,
          name: h.name,
          sleeve: h.sleeve,
          weightPct:
            h.valueCents !== null && invested > 0 ? round1((h.valueCents / invested) * 100) : null,
          gainPct: h.unrealizedPct !== null ? round1(h.unrealizedPct * 100) : null,
        })),
      plan: plan.map((r) => ({
        symbol: r.symbol,
        name: r.name,
        sleeve: r.sleeve,
        weightPct: round1((r.weightBps / BPS) * 100),
      })),
      openAlerts: (alerts?.open ?? []).slice(0, MAX_ALERTS).map((a) => ({
        symbol: a.symbol,
        kind: a.kind,
        action: a.action,
        severity: a.severity,
      })),
      foreignCurrencyPct: exposure ? round1(exposure.foreignBps / 100) : null,
    };
  } catch (err) {
    console.warn(
      "[investments] advisor snapshot skipped:",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
