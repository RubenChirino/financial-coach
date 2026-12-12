import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TransactionRow } from "@/lib/transactions/list";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
// Server actions reach the database; nothing here calls them.
vi.mock("@/lib/transactions/actions", () => ({}));
vi.mock("@/lib/categorize/rules-actions", () => ({}));
vi.mock("@/lib/transfers/actions", () => ({}));

const { matchingCategories } = await import("./category-sheet");
const { moveDay, SpendingHeatmap } = await import("./spending-heatmap");
const { groupByDay, TransactionsView } = await import("./transactions-view");

const row = (id: number, over: Partial<TransactionRow> = {}): TransactionRow => ({
  id,
  bookingDate: new Date("2026-03-02T00:00:00Z"),
  amountCents: -1_250,
  currency: "EUR",
  merchantName: "Cafe Luna",
  rawDescription: "COMPRA CAFE LUNA",
  categoryId: 1,
  categorySlug: "dining",
  categoryIcon: "coffee",
  categoryColor: "#aa5500",
  categoryNameEs: "Restaurantes",
  categoryNameEn: "Dining out",
  needsReview: false,
  accountName: "Main",
  ibanLast4: "1234",
  institutionName: "Bank",
  transferGroupId: null,
  ...over,
});

const query = { review: false, q: "", dates: [] as string[] };
const options = [
  { id: 1, slug: "dining", nameEs: "Restaurantes", nameEn: "Dining out", icon: "x", color: "#aaa" },
  { id: 2, slug: "home", nameEs: "Vivienda", nameEn: "Housing", icon: "x", color: "#bbb" },
];

function render(node: React.ReactNode, locale: "en" | "es" = "en") {
  const out = renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? en : es}
      timeZone="UTC"
      onError={(e) => {
        throw e;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );
  return { out, text: out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

const view = (over: Partial<Parameters<typeof TransactionsView>[0]> = {}) => (
  <TransactionsView
    rows={[row(1)]}
    initialNextCursor={null}
    accountCount={1}
    toolbar={null}
    filterTotals={{
      inCents: 250_000,
      outCents: 100_000,
      netCents: 150_000,
      currency: "EUR",
      unconverted: [],
      rates: { USD: 0.8 },
      count: 1,
    }}
    categoryOptions={options}
    locale="en"
    intlLocale="en-GB"
    query={query}
    needsReview={3}
    heatmap={null}
    aside={null}
    {...over}
  />
);

// Not the rows' own day, nor the one after: those read "Today" and "Yesterday".
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T12:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("TransactionsView", () => {
  it("shows the server's totals, the day and the row", () => {
    const { text } = render(view());
    expect(text).toContain("Everything so far");
    expect(text).toContain("€2,500");
    expect(text).toContain("Monday 2 Mar");
    expect(text).toContain("Dining out · Bank ··1234");
    expect(text).toContain("-€12.50");
  });

  it("adds a day up in the home currency and leaves transfers out", () => {
    const { text } = render(
      view({
        rows: [
          row(1, { amountCents: -1_000 }),
          row(2, { amountCents: -10_000, currency: "USD" }),
          row(3, { amountCents: -99_900, transferGroupId: "t" }),
        ],
      }),
    );
    expect(text).toContain("-€90.00"); // 10 € + 100 $ at 0.8
    expect(text).toContain("Transfer");
  });

  it("gives no day total while a currency has no rate", () => {
    const { text } = render(view({ rows: [row(1), row(2, { currency: "JPY" })] }));
    expect(text).not.toContain("-€25.00");
    expect(text.match(/-€12\.50/g)).toHaveLength(1);
  });

  it("links each filter to the listing without it, and only it", () => {
    const { out, text } = render(
      view({
        query: { review: true, q: "luna", accountId: 7, dates: ["2026-03-02"] },
        accountLabel: "Bank · Main",
      }),
    );
    expect(text).toContain("Bank · Main");
    expect(text).toContain("Results for &quot;luna&quot;");
    expect(out).toContain('href="/transactions?review=1&amp;dates=2026-03-02"');
    expect(out).toContain('href="/transactions?review=1&amp;accountId=7"');
    // An old link's term stays in memory: no link built here puts it back.
    expect(out).not.toContain("q=luna");
  });

  it("says nothing matches, with a way back, when filters leave nothing", () => {
    const { text } = render(view({ rows: [], query: { ...query, review: true } }));
    expect(text).toContain("No transactions match your filters.");
    expect(text).toContain("Show all transactions");
  });
});

describe("SpendingHeatmap", () => {
  const months = Array.from({ length: 12 }, (_, month) => ({
    month,
    days: Array.from({ length: new Date(Date.UTC(2025, month + 1, 0)).getUTCDate() }, (_, d) => ({
      day: d + 1,
      spentCents: month === 2 && d === 1 ? 4_000 : 0,
      receivedCents: 0,
      partial: month === 3 && d === 0,
    })),
    totalSpentCents: month === 2 ? 4_000 : 0,
    totalReceivedCents: 0,
    netCents: month === 2 ? -4_000 : 0,
    partial: month === 3,
  }));
  const data = { year: 2025, currency: "EUR", months, unconverted: [], availableYears: [2025] };

  it("names each day, marks the picked ones, and is one Tab stop", () => {
    const { out } = render(
      <SpendingHeatmap
        data={data}
        query={{ ...query, dates: ["2025-03-02"] }}
        intlLocale="en-GB"
      />,
    );
    expect(out).toContain('aria-label="2 March 2025: spent €40.00"');
    expect(out).toContain('aria-label="3 March 2025: no activity"');
    expect(out).toContain('aria-label="1 April 2025: with amounts that have no exchange rate yet"');
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    const days = out.match(/<button[^>]*data-day[^>]*>/g) ?? [];
    expect(days).toHaveLength(365);
    expect(days.filter((d) => d.includes('tabindex="0"'))).toHaveLength(1);
    expect(out).toMatch(/<details[^>]* open=""/);
  });

  it("says when no more days can be picked", () => {
    const dates = Array.from({ length: 31 }, (_, d) => `2025-01-${String(d + 1).padStart(2, "0")}`);
    const said = (picked: string[]) =>
      render(
        <SpendingHeatmap data={data} query={{ ...query, dates: picked }} intlLocale="en-GB" />,
      ).text.includes("the most you can");
    expect([said(dates), said(dates.slice(1))]).toEqual([true, false]);
  });

  it("stays closed until a day or a year is asked for", () => {
    const { out } = render(<SpendingHeatmap data={data} query={query} intlLocale="es-ES" />, "es");
    expect(out).not.toMatch(/<details[^>]* open=""/);
    expect(out).toContain("Marzo");
  });
});

describe("helpers", () => {
  it("moves by day and week, inside the year", () => {
    expect(moveDay("2026-03-01", "ArrowLeft", "2026-01-01", "2026-12-31")).toBe("2026-02-28");
    expect(moveDay("2026-03-01", "ArrowDown", "2026-01-01", "2026-12-31")).toBe("2026-03-08");
    expect(moveDay("2026-01-03", "ArrowUp", "2026-01-01", "2026-12-31")).toBe("2026-01-03");
    expect(moveDay("2026-01-03", "Enter", "2026-01-01", "2026-12-31")).toBeNull();
  });

  it("groups by day, latest first, keeping the order inside one", () => {
    const days = groupByDay([
      row(1, { bookingDate: new Date("2026-03-01T23:00:00Z") }),
      row(2),
      row(3),
    ]);
    expect(days.map((d) => [d.day, d.rows.map((r) => r.id)])).toEqual([
      ["2026-03-02", [2, 3]],
      ["2026-03-01", [1]],
    ]);
  });

  it("finds categories by their name in the user's language", () => {
    expect(matchingCategories(options, " vivi", "es").map((o) => o.id)).toEqual([2]);
    expect(matchingCategories(options, "vivi", "en")).toEqual([]);
    expect(matchingCategories(options, "", "en")).toHaveLength(2);
  });
});
