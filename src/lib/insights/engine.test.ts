import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const invest = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/lib/investments/config", () => ({
  investEnabled: () => invest.enabled,
  marketData: () => null,
}));

const { eq } = await import("drizzle-orm");
const { accounts, insightDismissals, insights, institutions, requisitions, transactions, users } =
  await import("@/db/schema");
const { computeInsights, dismissInsights, listActiveInsights, monthKey } = await import("./engine");

const USER = 1;
const OTHER = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const MARCH_20 = new Date("2026-03-20T12:00:00Z");

let accountId = 0;
let tx = 0;

async function income(userId: number, date: Date, cents = 250_000) {
  await fixture.db.insert(transactions).values({
    userId,
    accountId,
    externalId: `tx-${tx++}`,
    bookingDate: date,
    amountCents: cents,
    currency: "EUR",
    merchantName: "Payroll",
    rawDescription: "Payroll",
    needsReview: false,
  });
}

beforeAll(async () => {
  await fixture.db.insert(users).values([
    { id: USER, encryptionSalt: "s1" },
    { id: OTHER, encryptionSalt: "s2" },
  ]);
  const [inst] = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "BANK", name: "Bank", country: "ES" })
    .returning({ id: institutions.id });
  const [req] = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst!.id,
      providerRequisitionId: "enc",
      status: "linked",
      reference: "ref",
    })
    .returning({ id: requisitions.id });
  const [acc] = await fixture.db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: req!.id,
      providerAccountId: "enc",
      name: "Everyday",
      balanceCents: 4_200, // under €100: a low-balance insight
    })
    .returning({ id: accounts.id });
  accountId = acc!.id;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("insights", () => {
  it("are computed on read, in the user's language, and written nowhere", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MARCH_20);
    await income(USER, new Date("2026-03-15T00:00:00Z"));

    const en = await listActiveInsights(USER, "en");
    expect(en.map((i) => i.key)).toEqual([`low_balance:${accountId}`, "on_track:2026-03"]);
    expect(en[0]).toMatchObject({
      kind: "low_balance",
      severity: "warning",
      title: "Low balance in Everyday",
      actionHref: "/banks",
    });
    expect(en[0]?.body).toContain("€42");
    expect(en[0]?.metrics).toEqual({
      accountId,
      balanceCents: 4_200,
      thresholdCents: 10_000,
      rate: 1,
    });
    expect(en[0]?.currency).toBe("EUR");
    expect(en.find((i) => i.kind === "on_track")).toMatchObject({
      metrics: { savedCents: 250_000, incomeCents: 250_000, expenseCents: 0 },
      currency: "EUR",
    });
    const es = await computeInsights(USER, "es");
    expect(es.find((i) => i.kind === "on_track")?.title).toBe("¡Vas bien este mes!");

    expect(await fixture.db.select().from(insights)).toEqual([]);
    expect(await fixture.db.select().from(insightDismissals)).toEqual([]);
  });

  it("stay dismissed across recomputes, and come back when the key changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MARCH_20);
    const low = `low_balance:${accountId}`;

    expect(await dismissInsights(USER, [low, "on_track:2026-03"], "en")).toEqual([
      low,
      "on_track:2026-03",
    ]);
    expect(await listActiveInsights(USER, "en")).toEqual([]);
    // Recomputing (every page render does) does not bring them back.
    expect(await listActiveInsights(USER, "en")).toEqual([]);

    // Twelve days later it is April: a new month is a new on-track insight.
    vi.setSystemTime(new Date(MARCH_20.getTime() + 12 * DAY_MS));
    expect(monthKey(new Date())).toBe("2026-04");
    await income(USER, new Date("2026-04-01T00:00:00Z"));
    expect((await listActiveInsights(USER, "en")).map((i) => i.key)).toEqual(["on_track:2026-04"]);

    // After 30 days the low-balance dismissal lapses; the next dismissal prunes it.
    vi.setSystemTime(new Date(MARCH_20.getTime() + 31 * DAY_MS));
    expect((await listActiveInsights(USER, "en")).map((i) => i.key)).toContain(low);
    await dismissInsights(USER, ["on_track:2026-04"], "en");
    const kept = await fixture.db
      .select({ key: insightDismissals.insightKey })
      .from(insightDismissals)
      .where(eq(insightDismissals.userId, USER));
    expect(kept.map((k) => k.key)).toEqual(["on_track:2026-04"]);
  });

  it("accept only keys the user's own rules produce now", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MARCH_20);
    const before = await fixture.db.select().from(insightDismissals);
    // Another user's account, a made-up key, a key that does not apply now.
    expect(
      await dismissInsights(
        OTHER,
        [`low_balance:${accountId}`, "anything", "on_track:2026-03"],
        "en",
      ),
    ).toEqual([]);
    expect(await fixture.db.select().from(insightDismissals)).toEqual(before);
  });
});

describe("recurring_increase", () => {
  it("flags a subscription whose latest charge rose, from one query over all of them", async () => {
    const { recurringSubscriptions } = await import("@/db/schema");
    const charge = async (merchantName: string, date: Date, cents: number) =>
      fixture.db.insert(transactions).values({
        userId: USER,
        accountId,
        externalId: `tx-${tx++}`,
        bookingDate: date,
        amountCents: -cents,
        currency: "EUR",
        merchantName,
        rawDescription: merchantName,
        needsReview: false,
      });
    const sub = (merchantName: string, averageAmountCents: number) => ({
      userId: USER,
      merchantName,
      seriesKey: `out:${merchantName.toLowerCase()}`,
      averageAmountCents,
      currency: "EUR",
      frequencyDays: 30,
      lastSeenAt: MARCH_20,
    });
    const [hiked] = await fixture.db
      .insert(recurringSubscriptions)
      .values([sub("Streamly", 1_000), sub("Gymbox", 3_000)])
      .returning({ id: recurringSubscriptions.id });
    // Streamly: older charges at the average, the latest one 30 % higher.
    await charge("Streamly", new Date(MARCH_20.getTime() - 60 * DAY_MS), 1_000);
    await charge("Streamly", new Date(MARCH_20.getTime() - 2 * DAY_MS), 1_300);
    // Gymbox: an older high charge, but the latest is at the average.
    await charge("Gymbox", new Date(MARCH_20.getTime() - 40 * DAY_MS), 4_500);
    await charge("Gymbox", new Date(MARCH_20.getTime() - 5 * DAY_MS), 3_000);

    const keys = (await computeInsights(USER, "en", MARCH_20))
      .map((i) => i.key)
      .filter((k) => k.startsWith("recurring_increase:"));
    expect(keys).toEqual([`recurring_increase:${hiked?.id}:1300`]);
  });
});

describe("investments", () => {
  it("lists open warning alerts and failing monitoring, only while the feature is on", async () => {
    const { investAlerts, investJobs, investSecurities } = await import("@/db/schema");
    const [sec] = await fixture.db
      .insert(investSecurities)
      .values({ name: "Acme Robotics", vehicle: "stock", metadataSource: "seed" })
      .returning({ id: investSecurities.id });
    const alert = (dedupeKey: string, over: Partial<typeof investAlerts.$inferInsert>) => ({
      userId: USER,
      securityId: sec!.id,
      origin: "ai" as const,
      kind: "exit" as const,
      action: "close" as const,
      severity: "warning" as const,
      dedupeKey,
      ...over,
    });
    const [open] = await fixture.db
      .insert(investAlerts)
      .values([
        alert("exit:1", {}),
        alert("context:1", { kind: "context", action: "hold", severity: "info" }),
        alert("exit:2", { status: "dismissed" }),
        alert("exit:3", { userId: OTHER }),
      ])
      .returning({ id: investAlerts.id });
    await fixture.db.insert(investJobs).values([
      { key: "prices", failures: 2 },
      { key: `review:${OTHER}`, userId: OTHER, failures: 5 },
    ]);

    const investKeys = async (userId: number) =>
      (await computeInsights(userId, "en", MARCH_20)).filter((i) => i.kind.startsWith("invest_"));
    const mine = await investKeys(USER);
    expect(mine.map((i) => i.key)).toEqual([`invest_alert:${open?.id}`]);
    expect(mine[0]).toMatchObject({
      severity: "warning",
      title: "Consider selling Acme Robotics",
      actionHref: "/investments?tab=alerts",
    });

    // Three failures in a row on a shared job: monitoring counts as paused.
    await fixture.db.update(investJobs).set({ failures: 3 }).where(eq(investJobs.key, "prices"));
    expect((await investKeys(USER)).map((i) => i.key)).toContain("invest_paused");

    invest.enabled = false;
    try {
      expect(await investKeys(USER)).toEqual([]);
    } finally {
      invest.enabled = true;
    }
    await fixture.db.delete(investAlerts);
    await fixture.db.delete(investJobs);
  });
});

describe("amounts in another currency", () => {
  // 1 EUR = 1.25 USD, so $1 = €0.80. Every user here has EUR as home; no GBP rate.
  async function setUp(userId: number, balanceCents: number, currency: string) {
    const { investFxRates } = await import("@/db/schema");
    await fixture.db.insert(users).values({ id: userId, encryptionSalt: `s${userId}` });
    await fixture.db
      .insert(investFxRates)
      .values({ base: "EUR", quote: "USD", day: "2026-03-20", rate: 1.25 })
      .onConflictDoNothing();
    const [inst] = await fixture.db
      .insert(institutions)
      .values({ providerInstitutionId: `BANK-${userId}`, name: "Bank", country: "US" })
      .returning({ id: institutions.id });
    const [req] = await fixture.db
      .insert(requisitions)
      .values({
        userId,
        institutionId: inst!.id,
        providerRequisitionId: "enc",
        status: "linked",
        reference: `ref-${userId}`,
      })
      .returning({ id: requisitions.id });
    const [acc] = await fixture.db
      .insert(accounts)
      .values({
        userId,
        requisitionId: req!.id,
        providerAccountId: `enc-${userId}`,
        name: "Travel card",
        balanceCents,
        currency,
      })
      .returning({ id: accounts.id });
    return async (
      cents: number,
      ccy: string,
      date: Date,
      extra: Partial<typeof transactions.$inferInsert> = {},
    ) =>
      fixture.db.insert(transactions).values({
        userId,
        accountId: acc!.id,
        externalId: `tx-${tx++}`,
        bookingDate: date,
        amountCents: cents,
        currency: ccy,
        rawDescription: "tx",
        needsReview: false,
        ...extra,
      });
  }

  const offline = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("warn about an empty account also without its exchange rate", async () => {
    offline();
    await setUp(30, 0, "JPY");
    await setUp(31, 500, "JPY");
    const low = async (userId: number) =>
      (await computeInsights(userId, "en", MARCH_20)).filter((i) => i.kind === "low_balance");
    const [empty] = await low(30);
    expect(empty?.body).toContain("€0");
    expect(empty?.metrics).not.toHaveProperty("rate");
    expect(await low(31)).toEqual([]); // ¥5 can't be compared with €100
  });

  it("don't warn about an account added by hand until it has held something", async () => {
    offline();
    const addTx = await setUp(37, 0, "EUR");
    await fixture.db.update(accounts).set({ isManual: true }).where(eq(accounts.userId, 37));
    const low = async () =>
      (await computeInsights(37, "en", MARCH_20)).filter((i) => i.kind === "low_balance");
    expect(await low()).toEqual([]);
    await addTx(-500, "EUR", MARCH_20);
    expect(await low()).toHaveLength(1);
  });

  it("round a minimum overspend down", async () => {
    const { budgets, categories } = await import("@/db/schema");
    offline();
    const add = await setUp(32, 50_000, "EUR");
    const [cat] = await fixture.db
      .insert(categories)
      .values({ slug: "floor", nameEs: "Suelo", nameEn: "Floor", icon: "x", color: "#000" })
      .returning({ id: categories.id });
    const categoryId = cat!.id;
    await fixture.db.insert(budgets).values({ userId: 32, categoryId, monthlyCents: 10_000 });
    const over = async () =>
      (await computeInsights(32, "en", MARCH_20)).find((i) => i.kind === "overspend")?.body;
    await add(-12_760, "EUR", MARCH_20, { categoryId });
    expect(await over()).toContain("28%");
    // Some of it has no rate: "at least 28%" would claim more than is known.
    await add(-100, "JPY", MARCH_20, { categoryId });
    expect(await over()).toContain("27%");
  });

  it("compare budgets, savings and balances in the home currency", async () => {
    const { budgets, categories } = await import("@/db/schema");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MARCH_20);
    offline();
    const BUDGETS = 3;
    // $110 = €88: under €100, though 11,000 raw cents is not.
    const add = await setUp(BUDGETS, 11_000, "USD");
    const [dining, books] = await fixture.db
      .insert(categories)
      .values([
        { slug: "fx-dining", nameEs: "Restaurantes", nameEn: "Dining", icon: "🍽️", color: "#f00" },
        { slug: "fx-books", nameEs: "Libros", nameEn: "Books", icon: "📚", color: "#00f" },
      ])
      .returning({ id: categories.id });
    await fixture.db.insert(budgets).values([
      { userId: BUDGETS, categoryId: dining!.id, monthlyCents: 10_000 },
      { userId: BUDGETS, categoryId: books!.id, monthlyCents: 10_000 },
    ]);
    const day = (d: number) => new Date(Date.UTC(2026, 2, d, 12));
    await add(20_000, "EUR", day(2)); // €200 in
    await add(10_000, "USD", day(3)); // $100 = €80 in
    await add(-6_000, "EUR", day(4), { categoryId: dining!.id }); // €60
    await add(-6_000, "USD", day(5), { categoryId: dining!.id }); // $60 = €48
    await add(-11_000, "USD", day(6), { categoryId: books!.id }); // $110 = €88

    const insights = await computeInsights(BUDGETS, "en", MARCH_20);
    const of = (kind: string) => insights.filter((i) => i.kind === kind);
    // Dining: €108 of €100 (8 % over). Books: €88 of €100, not over (raw cents read 110 %).
    expect(of("overspend").map((i) => [i.key, i.body])).toEqual([
      [`overspend:${dining!.id}:2026-03`, "You've spent 8% over your Dining budget this month."],
    ]);
    // €280 in, €196 out: €84 saved (raw cents would read 70).
    expect(of("on_track").map((i) => i.body)).toEqual([
      "You've saved €84 so far this month. Keep it up!",
    ]);
    expect(of("low_balance").map((i) => i.body)).toEqual([
      "Your Travel card balance is €88. Consider transferring funds.",
    ]);

    // Spending in a currency with no rate: the saving can't be known, so no
    // on-track insight; the overspend stands without it.
    await add(-1_000, "GBP", day(7), { categoryId: books!.id });
    const after = await computeInsights(BUDGETS, "en", MARCH_20);
    expect(after.map((i) => i.kind)).not.toContain("on_track");
    expect(after.filter((i) => i.kind === "overspend").map((i) => i.key)).toEqual([
      `overspend:${dining!.id}:2026-03`,
    ]);

    // Missing spending in the flagged category itself: the percentage is a floor.
    await add(-1_000, "GBP", day(8), { categoryId: dining!.id });
    const partial = await computeInsights(BUDGETS, "en", MARCH_20);
    expect(partial.filter((i) => i.kind === "overspend").map((i) => i.body)).toEqual([
      "You've spent at least 8% over your Dining budget this month. Some spending has no exchange rate yet and isn't counted.",
    ]);
  });

  it("compare each subscription in its stored currency and show it in the home one", async () => {
    const { recurringSubscriptions } = await import("@/db/schema");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MARCH_20);
    offline();
    const SUBS = 4;
    const add = await setUp(SUBS, 500_000, "USD");
    const charge = (merchantName: string, cents: number, ccy: string, daysAgo: number) =>
      add(-cents, ccy, new Date(MARCH_20.getTime() - daysAgo * DAY_MS), { merchantName });
    const sub = (merchantName: string, averageAmountCents: number, currency: string | null) => ({
      userId: SUBS,
      merchantName,
      seriesKey: `-${merchantName.toLowerCase()}`,
      averageAmountCents,
      currency,
      frequencyDays: 30,
      lastSeenAt: MARCH_20,
    });
    const [cloud, casebox, , , spellco] = await fixture.db
      .insert(recurringSubscriptions)
      .values([
        sub("Cloudbox", 1_000, "USD"),
        sub("Casebox", 2_000, "USD"),
        sub("Tinyapp", 600, "USD"),
        sub("Mixbox", 1_000, "EUR"),
        sub("Spellco", 1_000, "USD"),
        sub("Oldrow", 1_000, null),
      ])
      .returning({ id: recurringSubscriptions.id });
    // Cloudbox: $10 → $13 (+30 %), €8.00 → €10.40.
    await charge("Cloudbox", 1_000, "USD", 30);
    await charge("Cloudbox", 1_300, "USD", 2);
    // Tinyapp: $6.00 → $7.20 (+20 %), but only €0.96 more: under the €1 minimum.
    await charge("Tinyapp", 600, "USD", 30);
    await charge("Tinyapp", 720, "USD", 2);
    // Mixbox: its average is in euros, but the latest charge is in dollars.
    await charge("Mixbox", 1_000, "EUR", 30);
    await charge("Mixbox", 1_300, "USD", 2);
    // Casebox: one series under two spellings; its latest charge uses the other.
    await charge("Casebox", 2_000, "USD", 30);
    await charge("CASEBOX", 2_600, "USD", 2);
    // Spellco: an older euro charge under another spelling doesn't matter: the
    // stored average is in dollars, like the latest charge.
    await charge("SPELLCO", 1_000, "EUR", 60);
    await charge("Spellco", 1_000, "USD", 30);
    await charge("Spellco", 1_300, "USD", 2);
    // Oldrow: from before the currency column, so its unit is unknown.
    await charge("Oldrow", 1_000, "USD", 30);
    await charge("Oldrow", 1_300, "USD", 2);

    const hits = (await computeInsights(SUBS, "en", MARCH_20)).filter(
      (i) => i.kind === "recurring_increase",
    );
    expect(hits).toHaveLength(3);
    expect(hits.map((i) => [i.key, i.body])).toEqual(
      expect.arrayContaining([
        [
          `recurring_increase:${casebox?.id}:2600`,
          "Your latest Casebox charge was €20.80 — 30% above its €16.00 average.",
        ],
        [
          `recurring_increase:${cloud?.id}:1300`,
          "Your latest Cloudbox charge was €10.40 — 30% above its €8.00 average.",
        ],
        [
          `recurring_increase:${spellco?.id}:1300`,
          "Your latest Spellco charge was €10.40 — 30% above its €8.00 average.",
        ],
      ]),
    );
  });
});
