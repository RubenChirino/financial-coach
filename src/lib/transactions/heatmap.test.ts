import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
await fixture.client.execute("INSERT INTO users (id, encryption_salt) VALUES (1, 's')");
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
// Other currencies convert at stored rates; never reach the ECB here.
vi.mock("@/lib/investments/fx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/investments/fx")>()),
  syncFxRates: vi.fn(async () => 0),
}));

const { accounts, institutions, investFxRates, requisitions, transactions } = await import(
  "@/db/schema"
);
const { getSpendingHeatmap } = await import("./heatmap");

const USER = 1;

beforeAll(async () => {
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "I", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "ref",
    })
    .returning({ id: requisitions.id });
  const [account] = await fixture.db
    .insert(accounts)
    .values({ userId: USER, requisitionId: req!.id, providerAccountId: "ENC", name: "Main" })
    .returning({ id: accounts.id });
  const row = (
    externalId: string,
    iso: string,
    amountCents: number,
    currency = "EUR",
    transferGroupId: string | null = null,
  ) => ({
    userId: USER,
    accountId: account!.id,
    externalId,
    bookingDate: new Date(`${iso}T00:00:00Z`),
    amountCents,
    currency,
    rawDescription: externalId,
    needsReview: false,
    transferGroupId,
  });
  await fixture.db
    .insert(transactions)
    .values([
      row("old", "2024-05-01", -100),
      row("small1", "2024-06-01", -3, "USD"),
      row("small2", "2024-06-01", -3, "USD"),
      row("pay", "2026-11-01", 200_000),
      row("rent", "2026-11-01", -90_000),
      row("usd", "2026-11-02", -10_000, "USD"),
      row("jpy", "2026-11-02", -700, "JPY"),
      row("move", "2026-11-03", -50_000, "EUR", "t-1"),
    ]);
  // 1 EUR = 1.25 USD, so 100 USD = 80 EUR. No rate for JPY.
  await fixture.db
    .insert(investFxRates)
    .values({ base: "EUR", quote: "USD", day: "2026-11-10", rate: 1.25 });
});

describe("getSpendingHeatmap", () => {
  it("opens on the latest year with data and lists them all", async () => {
    const map = await getSpendingHeatmap(USER, "auto");
    expect(map.year).toBe(2026);
    expect(map.availableYears).toEqual([2024, 2026]);
    expect((await getSpendingHeatmap(USER, 2024)).months[4]?.days[0]?.spentCents).toBe(100);
  });

  it("adds a day's payments up before converting them", async () => {
    const map = await getSpendingHeatmap(USER, 2024);
    // Two 3-cent dollar payments are 6 cents, €0.048: 5 cents, not twice 2.
    expect(map.months[5]?.days[0]?.spentCents).toBe(5);
    expect(map.months[5]?.totalSpentCents).toBe(5);
  });

  it("converts to the home currency, names what it can't, and leaves transfers out", async () => {
    const { months, currency, unconverted } = await getSpendingHeatmap(USER, 2026);
    const november = months[10];
    expect(currency).toBe("EUR");
    expect(november?.days[0]).toEqual({
      day: 1,
      spentCents: 90_000,
      receivedCents: 200_000,
      partial: false,
    });
    expect(november?.days[1]).toMatchObject({ spentCents: 8_000, partial: true });
    expect(november?.days[2]).toMatchObject({ spentCents: 0, partial: false });
    expect([november?.partial, months[0]?.partial]).toEqual([true, false]);
    expect(november?.netCents).toBe(200_000 - 90_000 - 8_000);
    expect(unconverted).toEqual(["JPY"]);
  });
});
