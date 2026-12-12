import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { GroupCard } from "@/components/ui/group-card";
import { formatDate } from "@/lib/format";
import type { UpcomingRenewal } from "@/lib/recurring/list";
import { cn } from "@/lib/utils";
import { SubscriptionAmount } from "./subscription-amount";

/** Rows shown before "Show all". */
const FIRST = 8;

/** The first of each month in the window, as a share of its width. */
function monthTicks(days: number, now: Date, intlLocale: string) {
  const fmt = new Intl.DateTimeFormat(intlLocale, { month: "short", timeZone: "UTC" });
  const out: { key: number; left: number; label: string }[] = [];
  for (let i = 1; ; i++) {
    const ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1);
    const left = ((ms - now.getTime()) / 86_400_000 / days) * 100;
    if (left > 100) return out;
    out.push({ key: ms, left, label: fmt.format(ms) });
  }
}

/**
 * The charges expected in the next `days` days: one row per subscription,
 * soonest first, with a dot for each charge along the same stretch of time.
 */
export function RenewalsCard({
  renewals,
  days,
  intlLocale,
  now,
}: {
  renewals: readonly UpcomingRenewal[];
  days: number;
  intlLocale: string;
  /** The clock the renewals were read by: dots and months share one scale. */
  now: Date;
}) {
  const t = useTranslations("subscriptions");
  const ticks = monthTicks(days, now, intlLocale);
  const row = (r: UpcomingRenewal) => (
    <RenewalRow
      key={r.id}
      renewal={r}
      days={days}
      now={now.getTime()}
      ticks={ticks}
      intlLocale={intlLocale}
    />
  );
  return (
    <GroupCard heading="h2" title={t("upcomingTitle")} subtitle={t("upcomingHint", { days })}>
      {/* Inset by half a dot, like each row's track. */}
      <div aria-hidden className="relative mx-4 mt-1 h-4 text-caption text-ink-3">
        <span className="absolute left-0">{t("dueToday")}</span>
        {ticks
          // "Today" needs its room at the start, and a name its own at the end.
          .filter((m) => m.left > 14 && m.left < 94)
          .map((m) => (
            <span key={m.key} className="absolute pl-1" style={{ left: `${m.left}%` }}>
              {m.label}
            </span>
          ))}
      </div>
      <ul className="m-0 list-none p-0">{renewals.slice(0, FIRST).map(row)}</ul>
      {renewals.length > FIRST ? (
        <details className="group">
          <summary className="mx-1 flex min-h-11 cursor-pointer list-none items-center justify-center gap-1.5 rounded-control text-subhead font-semibold text-brand hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand group-open:hidden [&::-webkit-details-marker]:hidden">
            {t("showAllRenewals", { count: renewals.length - FIRST })}
            <ChevronDown aria-hidden className="size-4" />
          </summary>
          <ul className="m-0 list-none p-0">{renewals.slice(FIRST).map(row)}</ul>
        </details>
      ) : null}
    </GroupCard>
  );
}

function RenewalRow({
  renewal: r,
  days,
  now,
  ticks,
  intlLocale,
}: {
  renewal: UpcomingRenewal;
  days: number;
  now: number;
  ticks: readonly { key: number; left: number }[];
  intlLocale: string;
}) {
  const t = useTranslations("subscriptions");
  const due =
    r.daysUntil <= 0
      ? t("dueToday")
      : r.daysUntil === 1
        ? t("dueTomorrow")
        : t("dueInDays", { days: r.daysUntil });
  return (
    <li className="px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3 text-callout">
        <span className="min-w-0 truncate font-medium text-ink-1">{r.merchantName}</span>
        <span className="shrink-0 font-semibold text-ink-1">
          <SubscriptionAmount cents={r.amountCents} currency={r.currency} intlLocale={intlLocale} />
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-3 text-subhead text-ink-2">
        <span>
          {due} · {formatDate(r.nextChargeAt, intlLocale)}
        </span>
        {r.currency ? null : <span className="text-ink-3">{t("currencyUnknown")}</span>}
      </div>
      <div aria-hidden className="relative mx-1 mt-1.5 h-2.5">
        <span className="absolute inset-x-0 top-1/2 h-px bg-stroke" />
        {ticks.map((m) => (
          <span
            key={m.key}
            className="absolute inset-y-0 w-px bg-chart-grid"
            style={{ left: `${m.left}%` }}
          />
        ))}
        {r.chargesAt.map((at, i) => (
          <span
            key={at}
            className={cn(
              "absolute top-1/2 -translate-1/2 rounded-full bg-hub-accent",
              i === 0 ? "size-2.5" : "size-1.5 opacity-60",
            )}
            style={{ left: `${Math.max(0, ((at - now) / 86_400_000 / days) * 100)}%` }}
          />
        ))}
      </div>
    </li>
  );
}
