"use client";

import { Percent } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Bars } from "@/components/charts/bars";
import { Money } from "@/components/money/money";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatRate } from "@/lib/format/percent";
import type { InterestBucket, InterestView } from "@/lib/interest/accrual";
import { catalogEntry } from "@/lib/interest/catalog";
import { cn } from "@/lib/utils";
import { InterestRateSheet } from "./interest-rate-sheet";

type Scope = "monthly" | "yearly" | "all";

export interface InterestOverviewAccount {
  id: number;
  name: string;
  currency: string;
  interestRateBps: number | null;
  interestCatalogKey: string | null;
}

const total = (b: InterestBucket) => b.earnedCents + b.projectedCents;

/**
 * One account's interest, as estimated from its balances and rates: by month
 * (the last months earned, this one and the next ones expected, hatched), by
 * year, or since the first rate. Pick a bar's label to read its amount.
 */
export function InterestOverview({
  view,
  account,
  institutionName,
  intlLocale,
  readOnly,
}: {
  view: InterestView;
  account: InterestOverviewAccount;
  institutionName: string | null;
  intlLocale: string;
  readOnly: boolean;
}) {
  const t = useTranslations("bank.interest");
  const [scope, setScope] = useState<Scope>("monthly");
  const thisMonthAt = view.months.findIndex((m) => m.key === view.thisMonth.key);
  const thisYear = view.thisMonth.key.slice(0, 4);
  const thisYearAt = view.years.findIndex((y) => y.key === thisYear);
  const [month, setMonth] = useState(thisMonthAt);
  const [year, setYear] = useState(thisYearAt);
  const [changing, setChanging] = useState(false);

  const monthName = (key: string, style: "short" | "long") =>
    new Intl.DateTimeFormat(intlLocale, {
      month: style,
      ...(style === "long" ? { year: "numeric" } : {}),
      timeZone: "UTC",
    }).format(new Date(`${key}-01T00:00:00Z`));
  const day = (d: string) =>
    new Intl.DateTimeFormat(intlLocale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(`${d}T00:00:00Z`),
    );
  const money = (cents: number, sign = false) => (
    <Money
      cents={cents}
      currency={view.currency}
      intlLocale={intlLocale}
      convert={false}
      signDisplay={sign ? "always" : "auto"}
    />
  );

  const buckets = scope === "monthly" ? view.months : view.years;
  const picked = scope === "monthly" ? month : year;
  const bucket = scope === "all" ? null : (buckets[picked] ?? null);
  const firstAhead = scope === "monthly" ? thisMonthAt : thisYearAt;
  const pick = scope === "monthly" ? setMonth : setYear;

  const headline = {
    all: () => t("since", { date: day(view.since) }),
    monthly: () => t("returnsIn", { period: monthName(bucket?.key ?? view.thisMonth.key, "long") }),
    yearly: () => t("returnsIn", { period: bucket?.key ?? thisYear }),
  }[scope]();
  const amount = bucket ? total(bucket) : view.totalEarnedCents;
  const estimate = bucket !== null && bucket.projectedCents > 0;

  return (
    <div className="flex flex-col gap-6">
      <section aria-live="polite">
        <p className="m-0 text-subhead text-ink-2">{headline}</p>
        <p className="m-0 mt-1 text-title font-semibold text-gain tnum">
          {estimate ? "≈ " : null}
          {money(amount, true)}
        </p>
        {estimate && bucket.earnedCents > 0 ? (
          <p className="m-0 mt-1 text-caption text-ink-3">
            {t("soFar")} {money(bucket.earnedCents)} · {t("expected")}{" "}
            {money(bucket.projectedCents)}
          </p>
        ) : null}
      </section>

      {scope === "all" ? (
        <dl className="m-0 grid grid-cols-2 gap-3">
          <Stat label={t("earnedSoFar")}>{money(view.totalEarnedCents, true)}</Stat>
          <Stat label={t("next12")}>{money(view.next[12], true)}</Stat>
        </dl>
      ) : (
        <Bars
          categories={buckets.map((b, i) => ({
            key: b.key,
            label: (
              <button
                type="button"
                onClick={() => pick(i)}
                aria-pressed={i === picked}
                className={cn(
                  "rounded-xs px-1 text-caption hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                  i === picked && "font-semibold text-gain",
                )}
              >
                {scope === "monthly" ? monthName(b.key, "short") : b.key}
              </button>
            ),
          }))}
          series={[{ key: "interest", label: t("legend"), tone: "gain" }]}
          values={buckets.map((b) => [total(b)])}
          highlight={picked}
          projectedFrom={firstAhead >= 0 ? firstAhead : undefined}
          labelEvery={1}
          height={180}
        />
      )}

      <SegmentedControl<Scope>
        className="self-center"
        label={t("scopeLabel")}
        value={scope}
        onChange={setScope}
        options={[
          { value: "monthly", label: t("monthly") },
          { value: "yearly", label: t("yearly") },
          { value: "all", label: t("allTime") },
        ]}
      />

      <RateRows view={view} catalogKey={account.interestCatalogKey} intlLocale={intlLocale} />

      <p className="m-0 text-caption text-ink-3">
        {t("note")}
        {view.partial
          ? ` ${t("notePartial", { currency: view.currency, date: day(view.since) })}`
          : null}
        {view.approximate ? ` ${t("noteApproximate")}` : null}
      </p>

      {readOnly ? null : (
        <Button type="button" variant="glass" onClick={() => setChanging(true)}>
          <Percent aria-hidden /> {view.rateBps === null ? t("set") : t("change")}
        </Button>
      )}
      {changing ? (
        <InterestRateSheet
          account={account}
          institutionName={institutionName}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </div>
  );
}

/** The rate now, where it came from, and what the next months should bring. */
function RateRows({
  view,
  catalogKey,
  intlLocale,
}: {
  view: InterestView;
  catalogKey: string | null;
  intlLocale: string;
}) {
  const t = useTranslations("bank.interest");
  if (view.rateBps === null) {
    return (
      <dl className="m-0 divide-y divide-stroke">
        <Row label={t("currentRate")}>
          <span className="text-ink-2">{t("noRate")}</span>
        </Row>
      </dl>
    );
  }
  const entry = catalogEntry(catalogKey);
  const source = !entry
    ? t("typed")
    : entry.rateBps === view.rateBps
      ? t("fromList", { bank: entry.bank })
      : t("typedAt", { bank: entry.bank });
  return (
    <dl className="m-0 divide-y divide-stroke">
      <Row label={t("currentRate")}>
        <span className="font-semibold text-gain">
          {t("ratePct", { rate: formatRate(view.rateBps, intlLocale) })}
        </span>
      </Row>
      <Row label={t("sourceLabel")}>{source}</Row>
      {([3, 6, 12] as const).map((n) => (
        <Row key={n} label={t("nextMonths", { count: n })}>
          <span className="text-gain">
            {"≈ "}
            <Money
              cents={view.next[n]}
              currency={view.currency}
              intlLocale={intlLocale}
              convert={false}
              signDisplay="always"
            />
          </span>
        </Row>
      ))}
    </dl>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card bg-nest p-4">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="m-0 mt-1 text-headline text-gain tnum">{children}</dd>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <dt className="text-callout text-ink-2">{label}</dt>
      <dd className="m-0 text-right text-callout text-ink-1 tnum">{children}</dd>
    </div>
  );
}
