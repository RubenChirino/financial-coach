import { TrendingUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { CategoryTile } from "@/components/money/category-tile";
import { Badge } from "@/components/ui/badge";
import { GroupCard } from "@/components/ui/group-card";
import { formatDate } from "@/lib/format";
import { monthlyEquivalentCents, type SubscriptionInHome } from "@/lib/recurring/list";
import type { PriceIncrease } from "@/lib/recurring/price-increase";
import { cn } from "@/lib/utils";
import { ActiveSwitch } from "./active-switch";
import { SubscriptionAmount } from "./subscription-amount";

const FREQUENCY = [
  [7, "freqWeekly"],
  [14, "freqBiweekly"],
  [31, "freqMonthly"],
  [100, "freqQuarterly"],
] as const;

const frequencyKey = (days: number) =>
  FREQUENCY.find(([max]) => days <= max)?.[1] ?? ("freqYearly" as const);

/**
 * Subscriptions with what each costs, a bar for its monthly cost against the
 * dearest one, a badge when its price went up, and the switch that counts it.
 */
export function SubscriptionList({
  title,
  rows,
  widestCents,
  rises,
  locale,
  intlLocale,
  readOnly,
}: {
  title: string;
  rows: readonly SubscriptionInHome[];
  /** The bars' full width: the highest monthly cost on the page, in the home currency. */
  widestCents: number;
  rises: ReadonlyMap<number, PriceIncrease>;
  locale: "es" | "en";
  intlLocale: string;
  readOnly: boolean;
}) {
  const t = useTranslations("subscriptions");
  return (
    <GroupCard heading="h2" title={title} trailing={<span className="tnum">{rows.length}</span>}>
      <ul className="m-0 list-none p-0">
        {rows.map((s) => {
          const rise = rises.get(s.id);
          const category = locale === "es" ? s.categoryNameEs : s.categoryNameEn;
          const share = s.homeMonthlyCents === null ? 0 : s.homeMonthlyCents / widestCents;
          return (
            <li key={s.id} className="flex items-center gap-3 px-3 py-3">
              <CategoryTile icon={s.categoryIcon ?? "Repeat"} color={s.categoryColor} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3 text-callout">
                  <span
                    className={cn(
                      "min-w-0 truncate font-medium",
                      s.isActive ? "text-ink-1" : "text-ink-2",
                    )}
                  >
                    {s.merchantName}
                  </span>
                  <span className="shrink-0 font-semibold text-ink-1">
                    <SubscriptionAmount
                      cents={s.averageAmountCents}
                      currency={s.currency}
                      intlLocale={intlLocale}
                    />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3 text-subhead text-ink-2">
                  <span className="min-w-0 truncate">
                    {t(frequencyKey(s.frequencyDays))}
                    {category ? ` · ${category}` : ""}
                  </span>
                  <MonthlyCost subscription={s} intlLocale={intlLocale} />
                </div>
                {s.isActive && share > 0 ? (
                  <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-glass-2">
                    <div
                      className="sensitive-shape h-full origin-left animate-grow-x rounded-full bg-hub-accent"
                      style={{ width: `${Math.min(share, 1) * 100}%` }}
                    />
                  </div>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-3">
                  {rise ? (
                    <Badge tone="warn" size="sm">
                      <TrendingUp aria-hidden />
                      {t("priceUp", { pct: rise.pct })}
                    </Badge>
                  ) : null}
                  <span>{t("lastSeen", { date: formatDate(s.lastSeenAt, intlLocale) })}</span>
                </div>
              </div>
              <ActiveSwitch
                id={s.id}
                isActive={s.isActive}
                disabled={readOnly}
                label={t("activeLabel", { name: s.merchantName })}
                errorText={t("activeError")}
              />
            </li>
          );
        })}
      </ul>
    </GroupCard>
  );
}

/** The cost a month, for one charged at any other pace: a monthly one says it already. */
function MonthlyCost({
  subscription: s,
  intlLocale,
}: {
  subscription: SubscriptionInHome;
  intlLocale: string;
}) {
  const t = useTranslations("subscriptions");
  if (s.currency === null) return <span className="shrink-0">{t("currencyUnknown")}</span>;
  if (frequencyKey(s.frequencyDays) === "freqMonthly") return null;
  return (
    <span className="shrink-0">
      {t.rich("monthlyEquivalent", {
        amt: () => (
          <SubscriptionAmount
            cents={monthlyEquivalentCents(s.averageAmountCents, s.frequencyDays)}
            currency={s.currency}
            intlLocale={intlLocale}
          />
        ),
      })}
    </span>
  );
}
