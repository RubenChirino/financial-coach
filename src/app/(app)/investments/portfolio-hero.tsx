"use client";

import { Info, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo } from "react";
import {
  HeroChart,
  HeroFigure,
  HeroRangeSelector,
  HeroScrubProvider,
} from "@/components/charts/hero-chart";
import { ChangeLine } from "@/components/money/change-line";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatSignedPct } from "@/lib/format/percent";
import { heroRanges, portfolioFigure } from "@/lib/investments/hero-ranges";
import type { PortfolioView, XirrState } from "@/lib/investments/portfolio";
import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import { cn } from "@/lib/utils";

/** The annual return's caption says what it is, or why it isn't shown yet. */
const XIRR_CAPTION: Record<XirrState, string> = {
  ok: "xirrHint",
  needs_prices: "needsPrices",
  too_recent: "xirrPending",
  unavailable: "xirrUnavailable",
};

/**
 * What the portfolio is worth: the figure, today's change, the line over the
 * chosen range with the money put in dashed under it, and behind the ⓘ what
 * the figure is made of. `children` are the quick actions.
 */
export function PortfolioHero({
  portfolio,
  series,
  intlLocale,
  children,
}: {
  portfolio: PortfolioView;
  /** Null when it couldn't be read. */
  series: PortfolioValueSeries | null;
  intlLocale: string;
  children?: ReactNode;
}) {
  const t = useTranslations("investments.ui.hero");
  const home = portfolio.homeCurrency;
  const { totals, dayChange } = portfolio;
  // The series reads the portfolio again: if a quote moved in between, its
  // returns belong to another valuation than the figure, so none is shown.
  const sameValuation = series?.valueCents === totals.valueCents;
  const ranges = useMemo(
    () => heroRanges(series?.ranges ?? [], { withChange: sameValuation }),
    [series, sameValuation],
  );
  const drawn = Object.keys(ranges).length > 0;
  const figure = portfolioFigure(portfolio);
  const note = seriesNote(series, totals.valueCents === null);

  const head = (
    <div className="flex items-center gap-1">
      <h2 id="portfolio-value" className="text-callout font-medium text-ink-2">
        {t("title")}
      </h2>
      <Breakdown portfolio={portfolio} intlLocale={intlLocale} />
    </div>
  );
  const today =
    dayChange !== null ? (
      <ChangeLine
        cents={dayChange.cents}
        ratio={dayChange.pct}
        currency={home}
        intlLocale={intlLocale}
        period={dayChange.complete ? t("today") : t("todayPartial")}
      />
    ) : null;

  return (
    <section aria-labelledby="portfolio-value" className="flex flex-col gap-4">
      {drawn ? (
        <HeroScrubProvider
          ranges={ranges}
          defaultRange="1M"
          currency={home}
          intlLocale={intlLocale}
        >
          <div>
            {head}
            {/* Today's point drops out when a holding is unpriced, so the
                figure at rest is today's, not the last day the chart has. */}
            <HeroFigure current={figure} pinCurrent />
            {today}
          </div>
          <div className="-mx-4 overflow-x-clip md:mx-0">
            <HeroChart title={t("chart")} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <HeroRangeSelector />
            <span className="flex items-center gap-2 text-caption text-ink-3">
              <span aria-hidden className="w-5 border-t-2 border-dashed border-ink-3" />
              {t("costLine")}
            </span>
          </div>
        </HeroScrubProvider>
      ) : (
        <div>
          {head}
          <HeroAmount cents={figure} currency={home} intlLocale={intlLocale} />
          {today}
        </div>
      )}
      {note ? (
        <p className="flex items-start gap-2 text-subhead text-ink-2">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          {t(note)}
        </p>
      ) : null}
      {children}
    </section>
  );
}

type Note = "unpriced" | "noPrices" | "missingFx" | "partial" | "unavailable";

/** What the figure or the line leaves out, if anything. */
function seriesNote(series: PortfolioValueSeries | null, unpriced: boolean): Note | null {
  if (unpriced) return "unpriced";
  if (series === null) return "unavailable";
  if (series.status === "no_prices") return "noPrices";
  if (series.status === "missing_fx") return "missingFx";
  if (series.status === "partial") return "partial";
  return null;
}

/** Behind the ⓘ: cost, gains, dividends, fees and the annual return. */
function Breakdown({ portfolio, intlLocale }: { portfolio: PortfolioView; intlLocale: string }) {
  const t = useTranslations("investments.ui.hero");
  const tp = useTranslations("investments.ui.portfolio");
  const { totals, homeCurrency: home } = portfolio;
  const money = (cents: number, signed = false) => (
    <Money
      cents={cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );
  const tone = (v: number | null) =>
    v === null || v === 0 ? "" : v > 0 ? "text-gain" : "text-loss";
  const rows: { key: string; label: string; value: ReactNode; sub?: string; className?: string }[] =
    [
      { key: "cost", label: tp("invested"), value: money(totals.costCents) },
      {
        key: "unrealized",
        label: tp("unrealized"),
        value: totals.unrealizedCents === null ? "—" : money(totals.unrealizedCents, true),
        sub: totals.unrealizedCents === null ? tp("needsPrices") : undefined,
        className: tone(totals.unrealizedCents),
      },
      {
        key: "realized",
        label: tp("realized"),
        value: money(totals.realizedCents, true),
        className: tone(totals.realizedCents),
      },
      { key: "dividends", label: tp("dividends"), value: money(totals.dividendsNetCents) },
      { key: "fees", label: tp("fees"), value: money(totals.feesCents) },
      {
        key: "xirr",
        label: tp("xirr"),
        value: totals.xirr === null ? "—" : formatSignedPct(totals.xirr, intlLocale),
        sub: tp(XIRR_CAPTION[totals.xirrState]),
        className: tone(totals.xirr),
      },
    ];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton label={t("info")} variant="plain" size="sm">
          <Info aria-hidden />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-4">
        <p className="text-headline text-ink-1">{t("infoTitle")}</p>
        <dl className="m-0 mt-3 space-y-2.5">
          {rows.map((r) => (
            <div key={r.key} className="flex items-baseline justify-between gap-3 text-callout">
              <dt className="text-ink-2">
                {r.label}
                {r.sub ? <span className="block text-caption text-ink-3">{r.sub}</span> : null}
              </dt>
              <dd className={cn("m-0 shrink-0 font-semibold text-ink-1 tnum", r.className)}>
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}
