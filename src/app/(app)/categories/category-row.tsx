import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bullet } from "@/components/charts/bullet";
import { CategoryTile } from "@/components/money/category-tile";
import { Money } from "@/components/money/money";
import { LinkPending } from "@/components/ui/link-pending";
import { budgetStatus } from "@/lib/categories/budget-status";
import type { CategoryWithSpend } from "@/lib/categories/list";
import { cn } from "@/lib/utils";

/**
 * One category in the list: what was spent and, with a budget, how much of it
 * that is. Opens the category at `?id=`.
 */
export function CategoryRow({
  category: c,
  name,
  pace,
  selected,
  currency,
  intlLocale,
}: {
  category: CategoryWithSpend;
  name: string;
  /** How far into the month today is, 0–1. */
  pace: number;
  selected: boolean;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("categories");
  const budget = c.budgetMonthlyCents ?? 0;
  return (
    <Link
      href={`/categories?id=${c.id}`}
      replace
      scroll={false}
      prefetch={false}
      data-category={c.id}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex min-h-14 items-center gap-3 rounded-card px-3 py-2.5 transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        // Only beside the panel: on a phone the category opens over the list.
        selected && "lg:bg-glass-2",
      )}
    >
      <CategoryTile icon={c.icon} color={c.color} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-callout font-medium text-ink-1">{name}</span>
            <LinkPending />
          </span>
          <span className="figure shrink-0 text-callout font-semibold text-ink-1">
            <Money cents={c.spentThisMonthCents} currency={currency} intlLocale={intlLocale} />
          </span>
        </span>
        {budget > 0 ? (
          <>
            <span aria-hidden className="my-0.5 block">
              <Bullet value={c.spentThisMonthCents} target={budget} pace={budget * pace} />
            </span>
            <span className="flex justify-between gap-3 text-subhead text-ink-2">
              <BudgetLeft category={c} currency={currency} intlLocale={intlLocale} />
              <span className="shrink-0">
                {t.rich("ofAmount", {
                  amount: () => (
                    <Money
                      cents={budget}
                      currency={currency}
                      intlLocale={intlLocale}
                      round={budget % 100 === 0}
                    />
                  ),
                })}
              </span>
            </span>
          </>
        ) : c.budgetSet ? (
          <span className="block text-subhead text-ink-2">
            <BudgetLeft category={c} currency={currency} intlLocale={intlLocale} />
          </span>
        ) : (
          <span className="block text-subhead text-ink-2">
            {c.unconverted.length > 0
              ? t("missingCurrencies", { currencies: c.unconverted.join(", ") })
              : t("txCount", { count: c.txCount })}
          </span>
        )}
      </span>
    </Link>
  );
}

/** "€40.00 left", "€12.00 over", or that it can't be known. */
export function BudgetLeft({
  category,
  currency,
  intlLocale,
}: {
  category: Pick<
    CategoryWithSpend,
    "budgetMonthlyCents" | "budgetSet" | "spentThisMonthCents" | "unconverted"
  >;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("categories");
  const status = budgetStatus(category);
  if (status.kind === "none") {
    const { budgetSet } = category;
    // It has one, in a currency without a rate.
    return budgetSet ? (
      <span>
        {t.rich("budgetNoRate", {
          amount: () => (
            <Money
              cents={budgetSet.cents}
              currency={budgetSet.currency}
              intlLocale={intlLocale}
              convert={false}
            />
          ),
        })}
      </span>
    ) : null;
  }
  if (status.kind === "unknown") {
    return <span>{t("missingCurrencies", { currencies: status.currencies.join(", ") })}</span>;
  }
  const over = status.kind === "over";
  const key = over ? (status.atLeast ? "overAtLeast" : "over") : "left";
  return (
    <span className={cn(over && "font-semibold text-loss")}>
      {t.rich(key, {
        amount: () => (
          <Money
            cents={over ? status.overCents : status.leftCents}
            currency={currency}
            intlLocale={intlLocale}
          />
        ),
      })}
    </span>
  );
}
