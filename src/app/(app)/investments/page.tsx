import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getCurrentSession } from "@/lib/auth/session";
import { getLocale } from "@/lib/i18n/locale";
import { listAlerts } from "@/lib/investments/alerts";
import { investEnabled, marketData } from "@/lib/investments/config";
import {
  getHistory,
  getPortfolio,
  listBrokers,
  listTransactions,
} from "@/lib/investments/portfolio";
import { getRecommendations } from "@/lib/investments/recommendations";
import { getInvestSettings } from "@/lib/investments/settings";
import { ensureUniverse } from "@/lib/investments/universe";
import { InvestmentsView } from "./investments-view";

export const dynamic = "force-dynamic";

/** The invest tables are missing: the database predates migration 0034. */
function isMissingTable(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/no such table/i.test(e.message)) return true;
  }
  return false;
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
        <section className="coin-card p-6">
          <h2 className="text-[15px] font-semibold">{t("migrate.title")}</h2>
          <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t("migrate.body")}</p>
          <pre className="mt-3 rounded-md bg-[color:var(--surface-app)] px-3 py-2 text-[13px]">
            pnpm db:migrate
          </pre>
        </section>
      </div>
    );
  }

  const { userId } = session;
  const [portfolio, history, transactions, brokers, settings, locale] = await Promise.all([
    getPortfolio(userId),
    getHistory(userId),
    listTransactions(userId),
    listBrokers(userId),
    getInvestSettings(userId),
    getLocale(),
  ]);
  // A broken read model must not take the ledger down with it.
  const recommendations = await getRecommendations(userId, { portfolio }).catch((err: unknown) => {
    console.error(
      "[investments] recommendations failed:",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  });
  const alerts = await listAlerts(userId).catch((err: unknown) => {
    console.error("[investments] alerts failed:", err instanceof Error ? err.message : String(err));
    return null;
  });
  const tab = tabParam((await searchParams).tab);

  return (
    <div className="mx-auto max-w-5xl">
      <InvestmentsView
        portfolio={portfolio}
        history={history}
        transactions={transactions}
        recommendations={recommendations}
        alerts={alerts}
        initialTab={tab}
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
        readOnly={!!session.isGuest}
      />
    </div>
  );
}
