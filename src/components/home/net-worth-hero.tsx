import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  HeroChart,
  HeroFigure,
  HeroRangeSelector,
  HeroScrubProvider,
} from "@/components/charts/hero-chart";
import { Money } from "@/components/money/money";
import type { netWorthRanges } from "@/lib/home/net-worth-ranges";
import type { NetWorthBreakdown } from "@/lib/networth/breakdown";
import { cn } from "@/lib/utils";
import { InfoSheet } from "./info-sheet";

/**
 * Net worth: the figure, its change over the chosen range, the full-bleed
 * line and, behind the ⓘ, what it is made of. `notes` say what the figure or
 * the line leaves out.
 */
export function NetWorthHero({
  breakdown,
  ranges,
  notes,
  intlLocale,
  children,
}: {
  breakdown: NetWorthBreakdown;
  ranges: ReturnType<typeof netWorthRanges>;
  notes: readonly string[];
  intlLocale: string;
  /** The quick actions. */
  children?: ReactNode;
}) {
  const t = useTranslations("home.netWorth");
  return (
    <section aria-labelledby="net-worth" className="flex flex-col gap-4">
      <HeroScrubProvider ranges={ranges} currency={breakdown.currency} intlLocale={intlLocale}>
        <div>
          <div className="flex items-center gap-1">
            <h2 id="net-worth" className="text-callout font-medium text-ink-2">
              {t("title")}
            </h2>
            <InfoSheet label={t("info")} title={t("sheetTitle")} description={t("sheetBody")}>
              <Breakdown breakdown={breakdown} intlLocale={intlLocale} />
            </InfoSheet>
          </div>
          <HeroFigure current={breakdown.totalCents} />
        </div>
        {/* Clipped sideways: today's pulsing dot would otherwise widen the page. */}
        <div className="-mx-4 overflow-x-clip md:mx-0">
          <HeroChart title={t("title")} />
        </div>
        <HeroRangeSelector className="self-start" />
      </HeroScrubProvider>
      {notes.length > 0 ? (
        <ul className="m-0 list-none space-y-1 p-0 text-caption text-ink-3">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {children}
    </section>
  );
}

function Breakdown({
  breakdown,
  intlLocale,
}: {
  breakdown: NetWorthBreakdown;
  intlLocale: string;
}) {
  const t = useTranslations("home.netWorth");
  const { currency, lines, possibleDuplicate, unconverted } = breakdown;
  const widest = Math.max(1, ...lines.map((l) => Math.abs(l.cents)));
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  return (
    <div className="flex flex-col gap-5">
      <ul className="m-0 list-none space-y-3 p-0">
        {lines.map((l) => (
          <li key={l.key}>
            <div className="flex items-baseline justify-between gap-3 text-callout">
              <span className="min-w-0 truncate text-ink-2">{t(`lines.${l.key}`)}</span>
              <span className="shrink-0 font-semibold text-ink-1">{money(l.cents)}</span>
            </div>
            <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-glass-2">
              <div
                className={cn(
                  "sensitive-shape h-full rounded-full",
                  l.cents < 0 ? "bg-loss" : "bg-hub-accent",
                )}
                style={{ width: `${(Math.abs(l.cents) / widest) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <dl className="m-0 space-y-2 border-t border-stroke pt-4 text-callout">
        <Total label={t("assets")}>{money(breakdown.assetsCents)}</Total>
        <Total label={t("debts")}>{money(breakdown.debtsCents)}</Total>
        <Total label={t("title")} strong>
          {money(breakdown.totalCents)}
        </Total>
      </dl>
      {possibleDuplicate ? (
        <div className="flex gap-3 rounded-card bg-warn-soft p-4 text-subhead text-ink-1">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          <div className="space-y-1.5">
            <p className="font-semibold">{t("duplicateTitle")}</p>
            <p className="text-ink-2">{t("duplicateBody")}</p>
            <Link href="/banks" className="inline-block font-semibold text-brand hover:underline">
              {t("duplicateAction")}
            </Link>
          </div>
        </div>
      ) : null}
      {unconverted > 0 ? (
        <p className="text-subhead text-ink-3">{t("notes.unconverted", { count: unconverted })}</p>
      ) : null}
    </div>
  );
}

function Total({
  label,
  strong,
  children,
}: {
  label: string;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={strong ? "font-semibold text-ink-1" : "text-ink-2"}>{label}</dt>
      <dd className="m-0 font-semibold text-ink-1">{children}</dd>
    </div>
  );
}
