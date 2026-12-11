import { ChartNoAxesCombined } from "lucide-react";
import { useTranslations } from "next-intl";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { Sparkline } from "@/components/charts/sparkline";
import { Delta } from "@/components/money/delta";
import { InstitutionMark } from "@/components/money/institution-mark";
import { Money } from "@/components/money/money";
import { GroupCard } from "@/components/ui/group-card";
import { ListRow } from "@/components/ui/list-row";
import type { AccountGroup, AccountRow } from "@/lib/home/account-groups";
import type { HomePortfolio } from "@/lib/home/portfolio";

/** The cushion usually suggested is 3 to 6 months of spending: full at 6. */
const FULL_CUSHION_MONTHS = 6;

/** The accounts grouped by what the money is for, each group with its total. */
export function AccountCards({
  groups,
  portfolio,
  emergencyMonths,
  currency,
  intlLocale,
}: {
  groups: readonly AccountGroup[];
  portfolio: HomePortfolio;
  /** Months of spending the emergency fund covers; null when unknown. */
  emergencyMonths: number | null;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("home.accounts");
  return (
    <section aria-labelledby="home-accounts" className="space-y-3">
      <h2 id="home-accounts" className="text-headline text-ink-1">
        {t("title")}
      </h2>
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => (
          <GroupCard
            key={g.key}
            collapsible
            heading="h3"
            title={t(`groups.${g.key}`)}
            subtitle={t("count", { count: g.rows.length + (g.hasPortfolio ? 1 : 0) })}
            trailing={
              g.totalCents === null ? null : (
                <>
                  <Money cents={g.totalCents} currency={currency} intlLocale={intlLocale} />
                  {g.unconverted > 0 ? (
                    <span className="block text-caption font-normal text-ink-3">
                      {t("partial")}
                    </span>
                  ) : null}
                </>
              )
            }
          >
            {g.unconverted > 0 ? (
              <p className="mx-3 mb-2 text-subhead text-ink-3">
                {t("unconverted", { count: g.unconverted })}
              </p>
            ) : null}
            {g.key === "emergency" && emergencyMonths !== null ? (
              <Cushion months={emergencyMonths} intlLocale={intlLocale} />
            ) : null}
            {g.hasPortfolio && portfolio.valueCents !== null ? (
              <ListRow
                href="/investments"
                leading={
                  <span
                    aria-hidden
                    className="flex size-10 items-center justify-center rounded-control bg-brand-soft text-brand"
                  >
                    <ChartNoAxesCombined className="size-4.5" />
                  </span>
                }
                title={t("portfolio")}
                subtitle={t("portfolioSub")}
                trend={<Trend values={portfolio.month.values} />}
                value={
                  <Money cents={portfolio.valueCents} currency={currency} intlLocale={intlLocale} />
                }
                valueSub={<Delta ratio={portfolio.month.returnPct} intlLocale={intlLocale} />}
              />
            ) : null}
            {g.rows.map((a) => (
              <AccountListRow key={a.id} account={a} home={currency} intlLocale={intlLocale} />
            ))}
          </GroupCard>
        ))}
      </div>
      <p className="text-caption text-ink-3">{t("trendNote")}</p>
    </section>
  );
}

function AccountListRow({
  account: a,
  home,
  intlLocale,
}: {
  account: AccountRow;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("home.accounts");
  const foreign = a.currency.toUpperCase() !== home.toUpperCase();
  const where = [
    // The digits first: they tell two accounts at one bank apart even cut short.
    a.ibanLast4 ? `•• ${a.ibanLast4}` : null,
    a.isManual ? t("manual") : a.isImported ? t("imported") : a.institutionName,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ListRow
      href={`/transactions?accountId=${a.id}`}
      leading={
        <InstitutionMark
          name={a.isManual || a.isImported ? a.name : a.institutionName}
          logoUrl={a.institutionLogoUrl}
        />
      }
      title={a.name}
      subtitle={
        foreign && a.homeCents !== null ? (
          <>
            <Money cents={a.homeCents} currency={home} intlLocale={intlLocale} prefix="≈ " />
            {` · ${where}`}
          </>
        ) : (
          where
        )
      }
      trend={a.trend ? <Trend values={a.trend.values} /> : null}
      value={
        // A foreign account shows what its bank shows; the line under it says
        // what it adds to the total.
        <Money
          cents={a.balanceCents}
          currency={a.currency}
          intlLocale={intlLocale}
          convert={!foreign}
        />
      }
      valueSub={a.trend ? <Delta ratio={a.trend.changePct} intlLocale={intlLocale} /> : null}
    />
  );
}

function Trend({ values }: { values: readonly number[] }) {
  const flat = values.every((v) => v === values[0]);
  return <Sparkline values={values} height={28} tone={flat ? "ink" : "auto"} />;
}

function Cushion({ months, intlLocale }: { months: number; intlLocale: string }) {
  const t = useTranslations("home.accounts");
  // Rounded down, so 2.96 months never reads as the 3 usually advised.
  const shown = Math.floor(months * 10) / 10;
  const figure = new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 1 }).format(shown);
  return (
    <div className="mx-3 mb-2 flex items-center gap-4 py-2">
      <LiquidGauge
        size={84}
        value={months / FULL_CUSHION_MONTHS}
        tone={months >= 3 ? "gain" : "warn"}
      >
        <span aria-hidden className="text-headline font-semibold tnum">
          {figure}
        </span>
      </LiquidGauge>
      <div className="min-w-0">
        <p className="text-callout font-semibold text-ink-1">
          {t("cushion", { count: shown, months: figure })}
        </p>
        <p className="text-subhead text-ink-2">{t("cushionHint")}</p>
      </div>
    </div>
  );
}
