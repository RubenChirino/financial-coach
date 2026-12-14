import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { TourButton } from "@/components/tour-button";
import { GlassCard } from "@/components/ui/glass-card";
import type { InvestSettingsRow } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";
import { getLocale } from "@/lib/i18n/locale";
import { listAlerts } from "@/lib/investments/alerts";
import {
  CmaOverrides,
  DEFAULT_INFLATION_BPS,
  DEFAULT_SLEEVE_ASSUMPTIONS,
} from "@/lib/investments/cma";
import { investEnabled, marketData } from "@/lib/investments/config";
import { getCurrencyExposure } from "@/lib/investments/exposure-data";
import { loadMemory } from "@/lib/investments/memory";
import {
  getHistory,
  getPortfolio,
  listBrokers,
  listTransactions,
} from "@/lib/investments/portfolio";
import { listProposals } from "@/lib/investments/proposals";
import { getRecommendations } from "@/lib/investments/recommendations";
import { getInvestSettings } from "@/lib/investments/settings";
import { getTaxView } from "@/lib/investments/tax";
import { getTrackRecord } from "@/lib/investments/track-record-data";
import { SLEEVES } from "@/lib/investments/types";
import { ensureUniverse } from "@/lib/investments/universe";
import { getPortfolioValueSeries } from "@/lib/investments/value-series-data";
import { getTour } from "@/lib/tours";
import { InvestmentsView } from "./investments-view";
import type { AdvisorSettingsView } from "./view-types";

export const dynamic = "force-dynamic";

/** The invest tables are missing: the database predates migration 0034. */
function isMissingTable(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/no such table/i.test(e.message)) return true;
  }
  return false;
}

/** A failed read shows as a missing card, never a broken page. */
function soft<T>(what: string, p: Promise<T>): Promise<T | null> {
  return p.catch((err: unknown) => {
    console.error(
      `[investments] ${what} failed:`,
      err instanceof Error ? err.message : String(err),
    );
    return null;
  });
}

/** `base`: what an empty return or volatility means today (current rates, or the defaults). */
function settingsView(
  row: InvestSettingsRow | null,
  base: AdvisorSettingsView["defaults"] = DEFAULT_SLEEVE_ASSUMPTIONS,
): AdvisorSettingsView {
  let overrides: CmaOverrides | null = null;
  try {
    const parsed = row?.cmaJson ? CmaOverrides.safeParse(JSON.parse(row.cmaJson)) : null;
    overrides = parsed?.success ? parsed.data : null;
  } catch {
    overrides = null;
  }
  const cma = Object.fromEntries(
    SLEEVES.map((s) => [
      s,
      {
        returnBps: overrides?.sleeves?.[s]?.returnBps ?? null,
        volBps: overrides?.sleeves?.[s]?.volBps ?? null,
      },
    ]),
  ) as AdvisorSettingsView["cma"];
  return {
    jurisdiction: row?.jurisdiction ?? "ES",
    autoAnalysis: row?.autoAnalysis ?? true,
    autoReview: row?.autoReview ?? true,
    inflationBps: row?.inflationBps ?? null,
    defaultInflationBps: DEFAULT_INFLATION_BPS,
    cma,
    defaults: { ...base },
  };
}

const TABS = ["recommendations", "portfolio", "history", "alerts"] as const;
type TabParam = (typeof TABS)[number];

function tabParam(value: string | string[] | undefined): TabParam | null {
  return typeof value === "string" && (TABS as readonly string[]).includes(value)
    ? (value as TabParam)
    : null;
}

export default async function InvestmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  if (!investEnabled()) notFound();

  try {
    await ensureUniverse();
  } catch (err) {
    if (!isMissingTable(err)) throw err;
    const t = await getTranslations("investments");
    return (
      <div className="mx-auto max-w-3xl">
        <GlassCard asChild>
          <section aria-labelledby="invest-migrate">
            <h2 id="invest-migrate" className="text-title text-ink-1">
              {t("migrate.title")}
            </h2>
            <p className="mt-2 text-callout text-ink-2">{t("migrate.body")}</p>
            <pre className="mt-3 overflow-x-auto rounded-control bg-nest px-3 py-2 text-subhead text-ink-1">
              pnpm db:migrate
            </pre>
          </section>
        </GlassCard>
      </div>
    );
  }

  const { userId } = session;
  // One clock for both: the portfolio and the suggested orders price listings by the same day.
  const now = Date.now();
  const [portfolio, history, transactions, brokers, settings, locale] = await Promise.all([
    getPortfolio(userId, undefined, now),
    getHistory(userId),
    listTransactions(userId),
    listBrokers(userId),
    getInvestSettings(userId),
    getLocale(),
  ]);
  // A broken read model must not take the ledger down with it.
  const recommendations = await getRecommendations(userId, { portfolio, now }).catch(
    (err: unknown) => {
      console.error(
        "[investments] recommendations failed:",
        err instanceof Error ? err.message : String(err),
      );
      return null;
    },
  );
  const alerts = await listAlerts(userId).catch((err: unknown) => {
    console.error("[investments] alerts failed:", err instanceof Error ? err.message : String(err));
    return null;
  });
  const [memory, track, proposals, exposure, tax, series, tour] = await Promise.all([
    soft("memory", loadMemory(userId)),
    soft("track record", getTrackRecord(userId)),
    soft("proposals", listProposals(userId)),
    soft("currency exposure", getCurrencyExposure(portfolio)),
    soft("tax estimate", getTaxView(userId)),
    soft("value series", getPortfolioValueSeries(userId)),
    getTour("investments", [
      {},
      { element: "#portfolio-value", side: "bottom", align: "start" },
      { element: "#invest-actions", side: "bottom", align: "start" },
      { element: "#holdings-title", side: "bottom", align: "start" },
      { element: "#invest-tabs", side: "bottom" },
    ]),
  ]);
  const tab = tabParam((await searchParams).tab);

  return (
    <div className="mx-auto max-w-6xl">
      <InvestmentsView
        portfolio={portfolio}
        series={series}
        history={history}
        transactions={transactions}
        recommendations={recommendations}
        alerts={alerts}
        initialTab={tab}
        extras={{
          memory,
          track,
          proposals,
          exposure,
          tax,
          settings: settingsView(settings, recommendations?.baseAssumptions),
        }}
        brokers={brokers.map((b) => ({
          id: b.id,
          name: b.name,
          fractional: b.fractional,
          minOrderCents: b.minOrderCents,
          currency: b.currency,
          archived: b.archivedAt !== null,
        }))}
        intlLocale={locale === "es" ? "es-ES" : "en-GB"}
        manualMode={marketData() === null}
        disclaimerAcked={settings?.disclaimerAckAt != null}
        tour={<TourButton {...tour} />}
        readOnly={!!session.isGuest}
      />
    </div>
  );
}
