import { PieChart } from "lucide-react";
import { redirect } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { CategoryTile } from "@/components/money/category-tile";
import { PageMessages } from "@/components/page-messages";
import { EmptyState } from "@/components/ui/empty-state";
import { GroupCard } from "@/components/ui/group-card";
import { homeCurrencyOf } from "@/lib/accounts/balances";
import { getDailyCumulativeSpend } from "@/lib/accounts/spending";
import { getCurrentSession } from "@/lib/auth/session";
import { getCategoryHistory } from "@/lib/categories/history";
import { type CategoryWithSpend, listCategoriesWithSpend } from "@/lib/categories/list";
import { budgetOverview, groupByBudget, stableDefault } from "@/lib/categories/overview";
import { getMonthSummary } from "@/lib/dashboard/summary";
import { paceAgainst } from "@/lib/home/month";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { listTransactions } from "@/lib/transactions/list";
import { LeftToSpend, MonthFigures } from "./budget-summary";
import { CategoryDetail } from "./category-detail";
import { CategoryPanel } from "./category-panel";
import { CategoryRow } from "./category-row";

export const dynamic = "force-dynamic";

const RECENT = 6;

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams?: Promise<{ id?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId } = session;
  const sp = (await searchParams) ?? {};
  // One clock and one home currency for every figure: across midnight at a
  // month's end, or a currency changed in another tab, they must still match.
  const now = new Date();
  const home = await homeCurrencyOf(userId);
  const at = { now, home };

  const [t, messages, locale, rows, month, lastMonth, spending, lastSpending] = await Promise.all([
    getTranslations("categories"),
    getMessages(),
    getLocale(),
    listCategoriesWithSpend(userId, now, home),
    getMonthSummary(userId, 0, at),
    getMonthSummary(userId, -1, at),
    getDailyCumulativeSpend(userId, 0, now, { home }),
    getDailyCumulativeSpend(userId, -1, now, { home }),
  ]);

  if (rows.length === 0) {
    return (
      <div className="mx-auto max-w-6xl">
        <EmptyState Icon={PieChart} title={t("empty")} />
      </div>
    );
  }

  const groups = groupByBudget(rows);
  const listed = [...groups.budgeted, ...groups.unbudgeted, ...groups.unused];
  const picked = listed.find((c) => c.id === Number(sp.id));
  // Not the list's first row: saving a budget reorders the list, and the open
  // category would change under the user. Spending doesn't move on a save.
  const selected = picked ?? (stableDefault(listed) as CategoryWithSpend);
  const [history, { rows: payments }] = await Promise.all([
    getCategoryHistory(userId, selected.id, {
      now,
      home,
      current: { spentCents: selected.spentThisMonthCents, unconverted: selected.unconverted },
    }),
    listTransactions({ userId, categoryId: selected.id, limit: RECENT }),
  ]);

  const day = spending.cumulative.length;
  const pace = day / spending.daysInMonth;
  const amounts = { currency: home, intlLocale: intlLocaleFor(locale) };
  const nameOf = (c: CategoryWithSpend) => (locale === "es" ? c.nameEs : c.nameEn);
  const list = (categories: readonly CategoryWithSpend[]) => (
    <ul className="m-0 list-none p-0">
      {categories.map((c) => (
        <li key={c.id}>
          <CategoryRow
            category={c}
            name={nameOf(c)}
            pace={pace}
            selected={c.id === selected.id}
            {...amounts}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <PageMessages messages={{ categories: messages.categories }}>
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <LeftToSpend
            overview={budgetOverview(rows, day, spending.daysInMonth)}
            month={month.month}
            pace={pace}
            {...amounts}
          />
          <MonthFigures
            now={month}
            before={lastMonth}
            spendingPace={paceAgainst(spending, lastSpending)}
            {...amounts}
          />
        </div>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="space-y-4">
            {groups.budgeted.length > 0 ? (
              <GroupCard
                heading="h2"
                title={t("budgeted")}
                subtitle={t("categoryCount", { count: groups.budgeted.length })}
              >
                {list(groups.budgeted)}
              </GroupCard>
            ) : null}
            {groups.unbudgeted.length > 0 ? (
              <GroupCard heading="h2" title={t("unbudgeted")} subtitle={t("unbudgetedBody")}>
                {list(groups.unbudgeted)}
              </GroupCard>
            ) : null}
            {groups.unused.length > 0 ? (
              <GroupCard
                heading="h2"
                title={t("unused")}
                subtitle={t("categoryCount", { count: groups.unused.length })}
                collapsible
                defaultOpen={
                  listed.length === groups.unused.length ||
                  groups.unused.some((c) => c.id === picked?.id)
                }
              >
                {list(groups.unused)}
              </GroupCard>
            ) : null}
          </div>
          <CategoryPanel
            categoryId={selected.id}
            picked={picked !== undefined}
            title={nameOf(selected)}
            description={t("txCountMonth", { count: selected.txCount })}
            leading={<CategoryTile icon={selected.icon} color={selected.color} />}
          >
            <CategoryDetail
              category={selected}
              name={nameOf(selected)}
              history={history}
              payments={payments}
              pace={pace}
              readOnly={session.isGuest === true}
              {...amounts}
            />
          </CategoryPanel>
        </div>
      </div>
    </PageMessages>
  );
}
