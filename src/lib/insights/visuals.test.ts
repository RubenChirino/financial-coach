import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/accounts/account-series", async (original) => {
  const real = await original<typeof import("@/lib/accounts/account-series")>();
  return { ...real, getAccountSeries: vi.fn(real.getAccountSeries) };
});

const {
  accounts,
  categories,
  institutions,
  investAlerts,
  recurringSubscriptions,
  requisitions,
  transactions,
  users,
} = await import("@/db/schema");
const { getInsightVisuals } = await import("./visuals");
const { eq } = await import("drizzle-orm");
const { getAccountSeries } = await import("@/lib/accounts/account-series");

const USER = 1;
const OTHER = 2;
let accountId = 0;
let subscriptionId = 0;
let alertId = 0;
let otherAlertId = 0;

const insight = (key: string, kind: string, metrics: Record<string, number>, rateFrom = "EUR") =>
  ({ key, kind, metrics, currency: "EUR", rateFrom }) as unknown as Parameters<
    typeof getInsightVisuals
  >[1][number];

beforeAll(async () => {
  const { db } = fixture;
  await db.insert(users).values([
    { id: USER, encryptionSalt: "a" },
    { id: OTHER, encryptionSalt: "b" },
  ]);
  const [inst] = await db
    .insert(institutions)
    .values({ providerInstitutionId: "I", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst?.id as number,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "r",
    })
    .returning({ id: requisitions.id });
  const [acc] = await db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: req?.id as number,
      providerAccountId: "ENC-A",
      name: "Main",
      currency: "EUR",
      balanceCents: 5_000,
    })
    .returning({ id: accounts.id });
  accountId = acc?.id as number;
  // Eight monthly charges, the last one dearer, under two spellings.
  const now = Date.now();
  await db.insert(transactions).values(
    Array.from({ length: 8 }, (_, i) => ({
      userId: USER,
      accountId,
      externalId: `t${i}`,
      bookingDate: new Date(now - (8 - i) * 30 * 86_400_000),
      amountCents: i === 7 ? -1_600 : -1_000 - i,
      currency: "EUR",
      merchantName: i % 2 ? "Cloudbox" : "CLOUDBOX",
      rawDescription: "Cloudbox",
    })),
  );
  const [sub] = await db
    .insert(recurringSubscriptions)
    .values({
      userId: USER,
      merchantName: "Cloudbox",
      averageAmountCents: 1_000,
      currency: "EUR",
      frequencyDays: 30,
      lastSeenAt: new Date(now - 30 * 86_400_000),
      isActive: true,
    })
    .returning({ id: recurringSubscriptions.id });
  subscriptionId = sub?.id as number;
  const drift = [
    { code: "drift", group: "equity", currentBps: 7_000, targetBps: 6_000, off: true },
    { code: "new_money", groups: ["fixed_income"] },
  ];
  const alert = (userId: number) => ({
    userId,
    origin: "rules" as const,
    kind: "rebalance" as const,
    action: "rebalance" as const,
    triggersJson: JSON.stringify(drift),
    dedupeKey: "drift:moderate",
  });
  const rows = await db
    .insert(investAlerts)
    .values([alert(USER), alert(OTHER)])
    .returning({ id: investAlerts.id });
  alertId = rows[0]?.id as number;
  otherAlertId = rows[1]?.id as number;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getInsightVisuals", () => {
  it("compares with the month before only when neither month leaves money out", async () => {
    // Nothing goes online: GBP has no stored rate.
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    const [cat] = await fixture.db
      .insert(categories)
      .values({ slug: "fun", nameEs: "Ocio", nameEn: "Fun", icon: "x", color: "#000" })
      .returning({ id: categories.id });
    const categoryId = cat?.id as number;
    const now = new Date();
    const spent = (id: string, monthsAgo: number, currency: string) => ({
      userId: USER,
      accountId,
      categoryId,
      externalId: id,
      bookingDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1)),
      amountCents: -12_000,
      currency,
      rawDescription: id,
    });
    const budget = async () => {
      const over = insight("over", "overspend", {
        categoryId,
        spentCents: 12_000,
        budgetCents: 10_000,
      });
      const v = (await getInsightVisuals(USER, [over])).get("over");
      return v?.type === "budget" ? v : undefined;
    };

    await fixture.db.insert(transactions).values([spent("f0", 0, "EUR"), spent("f1", 1, "EUR")]);
    expect((await budget())?.byDay?.previous.cumulative.at(-1)).toBe(12_000);
    // Spending moved since the rule read €120: the lines would contradict it.
    const moved = insight("over", "overspend", {
      categoryId,
      spentCents: 8_000,
      budgetCents: 5_000,
    });
    const stale = (await getInsightVisuals(USER, [moved])).get("over");
    expect(stale?.type === "budget" && stale.byDay).toBe(null);
    expect((await budget())?.atLeast).toBe(false);
    // A warning that left money out stays without lines once its rate arrives.
    const minimum = insight("over", "overspend", {
      categoryId,
      spentCents: 12_000,
      budgetCents: 10_000,
      atLeast: 1,
    });
    const later = (await getInsightVisuals(USER, [minimum])).get("over");
    expect(later?.type === "budget" && later.byDay).toBe(null);
    await fixture.db.insert(transactions).values(spent("f2", 1, "GBP"));
    expect(await budget()).toMatchObject({ spentCents: 12_000, byDay: null, atLeast: false });
    await fixture.db.insert(transactions).values(spent("f3", 0, "GBP"));
    expect(await budget()).toMatchObject({ spentCents: 12_000, byDay: null, atLeast: true });
    await fixture.client.execute("DELETE FROM transactions WHERE raw_description LIKE 'f%'");
  });

  it("leaves out the charges once the warned one is a transfer", async () => {
    const [latest] = await fixture.db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.externalId, "t7"));
    const sub = () =>
      getInsightVisuals(USER, [
        insight("sub", "recurring_increase", {
          subscriptionId,
          averageCents: 500,
          rate: 0.5,
          latestId: latest!.id,
          latestCents: 800,
        }),
      ]);
    expect((await sub()).get("sub")?.type).toBe("charges");
    await fixture.db
      .update(transactions)
      .set({ transferGroupId: "t" })
      .where(eq(transactions.id, latest!.id));
    expect((await sub()).has("sub")).toBe(false);
    await fixture.db
      .update(transactions)
      .set({ transferGroupId: null })
      .where(eq(transactions.id, latest!.id));
  });

  it("keeps the other charts when one can't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(getAccountSeries).mockRejectedValueOnce(new Error("params: Cloudbox"));
    const v = await getInsightVisuals(USER, [
      insight("low", "low_balance", { accountId, thresholdCents: 10_000, rate: 1 }),
      insight("goal", "goal_near", { savedCents: 90, targetCents: 100 }),
    ]);
    expect([...v.keys()]).toEqual(["goal"]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Cloudbox");
  });

  it("gives each kind its figures", async () => {
    const v = await getInsightVisuals(USER, [
      insight("sub", "recurring_increase", { subscriptionId, averageCents: 500, rate: 0.5 }),
      insight("review", "needs_review", { count: 2 }),
      insight("low", "low_balance", {
        accountId,
        balanceCents: 5_000,
        thresholdCents: 10_000,
        rate: 1,
      }),
      insight("goal", "goal_near", { savedCents: 90, targetCents: 100 }),
      insight("drift", "invest_alert", { alertId }),
    ]);
    const charges = v.get("sub");
    expect(charges?.type === "charges" && charges.charges.map((c) => c.cents)).toEqual([
      501, 502, 502, 503, 503, 800,
    ]);
    expect(v.get("review")).toEqual({ type: "review", pending: 2, total: 8 });
    const balance = v.get("low");
    expect(balance?.type === "balance" && balance.values.at(-1)).toBe(5_000);
    expect(v.get("goal")).toEqual({ type: "goal", ratio: 0.9 });
    const drift = v.get("drift");
    expect(drift?.type === "drift" && drift.lines.map((l) => l.group)).toEqual(["equity"]);
  });

  it("leaves out a balance that has no rate or can't be worked back", async () => {
    const low = (rate?: number) =>
      insight("low", "low_balance", {
        accountId,
        thresholdCents: 10_000,
        ...(rate === undefined ? {} : { rate }),
      });
    expect((await getInsightVisuals(USER, [low()])).size).toBe(0);
    await fixture.db.insert(transactions).values({
      userId: USER,
      accountId,
      externalId: "abroad",
      bookingDate: new Date(Date.now() - 2 * 86_400_000),
      amountCents: -1_000,
      currency: "GBP",
      rawDescription: "abroad",
    });
    expect((await getInsightVisuals(USER, [low(1)])).size).toBe(0);
    await fixture.client.execute("DELETE FROM transactions WHERE raw_description = 'abroad'");
  });

  it("draws nothing it doesn't have, or that belongs to someone else", async () => {
    const v = await getInsightVisuals(USER, [
      insight("paused", "invest_paused", {}),
      insight("gone", "recurring_increase", { subscriptionId: 999 }),
      // Billed in euros by now: the rate was for dollars.
      insight("switched", "recurring_increase", { subscriptionId, rate: 0.8 }, "USD"),
      insight("theirs", "invest_alert", { alertId: otherAlertId }),
    ]);
    expect([...v.keys()]).toEqual([]);
  });
});
