import { useTranslations } from "next-intl";
import { CategoryTile } from "@/components/money/category-tile";
import { Money } from "@/components/money/money";
import { GroupCard } from "@/components/ui/group-card";
import { ListRow } from "@/components/ui/list-row";
import type { TransactionRow } from "@/lib/transactions/list";
import { MoreLink } from "./more-link";

/** The latest few transactions. */
export function RecentCard({
  rows,
  locale,
  intlLocale,
}: {
  rows: readonly TransactionRow[];
  locale: "es" | "en";
  intlLocale: string;
}) {
  const t = useTranslations("home.recent");
  const day = new Intl.DateTimeFormat(intlLocale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return (
    <GroupCard
      className="h-full"
      heading="h2"
      title={t("title")}
      trailing={<MoreLink href="/transactions">{t("all")}</MoreLink>}
    >
      {rows.length === 0 ? (
        <p className="px-3 py-8 text-center text-callout text-ink-2">{t("empty")}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => {
            const category = locale === "es" ? r.categoryNameEs : r.categoryNameEn;
            return (
              <li key={r.id}>
                <ListRow
                  leading={<CategoryTile icon={r.categoryIcon} color={r.categoryColor} />}
                  title={r.merchantName ?? r.rawDescription}
                  subtitle={`${category ?? r.categoryNameEs ?? t("uncategorized")} · ${r.institutionName}`}
                  value={
                    <Money
                      cents={r.amountCents}
                      currency={r.currency}
                      intlLocale={intlLocale}
                      signDisplay="exceptZero"
                      className={r.amountCents > 0 ? "text-gain" : undefined}
                    />
                  }
                  valueSub={<span className="text-ink-3">{day.format(r.bookingDate)}</span>}
                />
              </li>
            );
          })}
        </ul>
      )}
    </GroupCard>
  );
}
