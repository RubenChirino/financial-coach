import { describe, expect, it, vi } from "vitest";
import type { SpendingStats } from "@/lib/accounts/spending";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const { accounts, institutions, requisitions, users } = await import("@/db/schema");
const { getDebtPlan } = await import("./data");

const USER = 1;
await fixture.db.insert(users).values({ id: USER, encryptionSalt: "s" }); // home: EUR
const [inst] = await fixture.db
  .insert(institutions)
  .values({ providerInstitutionId: "MANUAL", name: "Manual", country: "ES" })
  .returning({ id: institutions.id });
const [req] = await fixture.db
  .insert(requisitions)
  .values({
    userId: USER,
    institutionId: inst!.id,
    providerRequisitionId: "manual",
    status: "linked",
    reference: "manual",
  })
  .returning({ id: requisitions.id });
await fixture.db.insert(accounts).values({
  userId: USER,
  requisitionId: req!.id,
  providerAccountId: "loan",
  name: "Card",
  kind: "loan",
  balanceCents: -500_000,
  debtRateBps: 2_000,
  debtMinPaymentCents: 10_000,
});

const stats = (over: Partial<SpendingStats>): SpendingStats => ({
  monthsOfData: 5,
  monthsUnconverted: 0,
  avgMonthlyExpenseCents: 200_000,
  avgMonthlyIncomeCents: 300_000,
  incomeCv: 0.05,
  monthlySurplusCents: 100_000,
  ...over,
});

describe("getDebtPlan suggestion", () => {
  it("suggests half the surplus when every month could be converted", async () => {
    const plan = await getDebtPlan(USER, { home: "EUR", stats: stats({}) });
    expect(plan.suggestion).toMatchObject({ source: "surplus", cents: 50_000 });
  });

  it("falls back to the minimums when a month was left out for a missing rate", async () => {
    // The left-out month may be the costly one: the surplus can't be trusted.
    const plan = await getDebtPlan(USER, {
      home: "EUR",
      stats: stats({ monthsOfData: 4, monthsUnconverted: 1 }),
    });
    expect(plan.suggestion).toMatchObject({ source: "minimums", cents: 10_000 });
  });
});
