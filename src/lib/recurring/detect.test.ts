import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
await fixture.client.execute("INSERT INTO users (id, encryption_salt) VALUES (1, 's')");
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false, encryptionKey: Buffer.alloc(32) }),
}));

const { accounts, categories, institutions, recurringSubscriptions, requisitions, transactions } =
  await import("@/db/schema");
const { detectRecurringSubscriptions, evaluateMerchant, pendingRebuildFor } = await import(
  "./detect"
);
const { setSubscriptionActiveAction } = await import("./actions");
const { and, eq, lte } = await import("drizzle-orm");

const NOW = new Date("2026-04-15T12:00:00.000Z");
const USER = 1;

function daysAgo(n: number): Date {
  return new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
}

async function seedSkeleton() {
  const inst = await fixture.db
    .insert(institutions)
    .values({ providerInstitutionId: "INST-1", name: "Bank", logoUrl: null, country: "ES" })
    .returning({ id: institutions.id });
  const req = await fixture.db
    .insert(requisitions)
    .values({
      userId: USER,
      institutionId: inst[0]!.id,
      providerRequisitionId: "ENC",
      status: "linked",
      reference: "ref",
      link: null,
    })
    .returning({ id: requisitions.id });
  const acc = await fixture.db
    .insert(accounts)
    .values({
      userId: USER,
      requisitionId: req[0]!.id,
      providerAccountId: "ENC",
      ibanLast4: "1234",
      name: "Checking",
      ownerName: null,
      balanceCents: 100_000,
      currency: "EUR",
    })
    .returning({ id: accounts.id });
  const cat = await fixture.db
    .insert(categories)
    .values({
      slug: "subscriptions",
      nameEs: "Suscripciones",
      nameEn: "Subscriptions",
      icon: "📺",
      color: "#8b5cf6",
      sortOrder: 1,
    })
    .returning({ id: categories.id });
  return { accountId: acc[0]!.id, subscriptionsCategoryId: cat[0]!.id };
}

describe("evaluateMerchant (pure)", () => {
  it("detects a clean monthly subscription", () => {
    const txs = [
      { date: daysAgo(90), amountCents: -1199, categoryId: 1 },
      { date: daysAgo(60), amountCents: -1199, categoryId: 1 },
      { date: daysAgo(30), amountCents: -1199, categoryId: 1 },
      { date: daysAgo(1), amountCents: -1199, categoryId: 1 },
    ];
    const r = evaluateMerchant("Netflix", txs, NOW);
    expect(r).not.toBeNull();
    expect(r?.frequencyDays).toBe(30);
    expect(r?.averageAmountCents).toBe(1199);
    expect(r?.isActive).toBe(true);
  });

  it("rejects a series with too few occurrences", () => {
    const txs = [
      { date: daysAgo(60), amountCents: -1000, categoryId: null },
      { date: daysAgo(30), amountCents: -1000, categoryId: null },
    ];
    expect(evaluateMerchant("X", txs, NOW)).toBeNull();
  });

  it("rejects when amounts vary too much", () => {
    const txs = [
      { date: daysAgo(90), amountCents: -1000, categoryId: null },
      { date: daysAgo(60), amountCents: -3000, categoryId: null },
      { date: daysAgo(30), amountCents: -1500, categoryId: null },
      { date: daysAgo(1), amountCents: -8000, categoryId: null },
    ];
    expect(evaluateMerchant("Mercadona", txs, NOW)).toBeNull();
  });

  it("rejects when cadence does not match a known interval", () => {
    // Random gaps: 5, 19, 11 days — median 11, doesn't snap to weekly (7) or biweekly (14).
    const txs = [
      { date: daysAgo(35), amountCents: -1000, categoryId: null },
      { date: daysAgo(30), amountCents: -1000, categoryId: null },
      { date: daysAgo(11), amountCents: -1000, categoryId: null },
      { date: daysAgo(0), amountCents: -1000, categoryId: null },
    ];
    expect(evaluateMerchant("Random", txs, NOW)).toBeNull();
  });

  it("marks isActive=false when the last hit is older than 1.5 cycles", () => {
    // 3 monthly hits, last one ~60 days ago — 60 > 1.5 * 30.
    const txs = [
      { date: daysAgo(120), amountCents: -999, categoryId: null },
      { date: daysAgo(90), amountCents: -999, categoryId: null },
      { date: daysAgo(60), amountCents: -999, categoryId: null },
    ];
    const r = evaluateMerchant("OldGym", txs, NOW);
    expect(r).not.toBeNull();
    expect(r?.isActive).toBe(false);
  });

  it("snaps gaps with mild jitter to the nearest cadence", () => {
    // Real bank dates aren't perfectly periodic. ±2 day jitter on monthly should still match.
    const txs = [
      { date: daysAgo(91), amountCents: -2599, categoryId: null },
      { date: daysAgo(58), amountCents: -2599, categoryId: null },
      { date: daysAgo(29), amountCents: -2599, categoryId: null },
      { date: daysAgo(2), amountCents: -2599, categoryId: null },
    ];
    const r = evaluateMerchant("Spotify", txs, NOW);
    expect(r?.frequencyDays).toBe(30);
  });

  it("picks the modal categoryId across the series", () => {
    const txs = [
      { date: daysAgo(90), amountCents: -1199, categoryId: 7 },
      { date: daysAgo(60), amountCents: -1199, categoryId: 7 },
      { date: daysAgo(30), amountCents: -1199, categoryId: 9 },
      { date: daysAgo(1), amountCents: -1199, categoryId: 7 },
    ];
    expect(evaluateMerchant("X", txs, NOW)?.categoryId).toBe(7);
  });
});

describe("detectRecurringSubscriptions (DB)", () => {
  beforeEach(async () => {
    await fixture.client.execute("DELETE FROM recurring_subscriptions");
    await fixture.client.execute("DELETE FROM transactions");
    await fixture.client.execute("DELETE FROM accounts");
    await fixture.client.execute("DELETE FROM requisitions");
    await fixture.client.execute("DELETE FROM institutions");
    await fixture.client.execute("DELETE FROM categories");
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("persists detected subscriptions and ignores noise", async () => {
    const { accountId, subscriptionsCategoryId } = await seedSkeleton();
    let txCounter = 0;
    const newTx = (date: Date, amount: number, merchant: string, categoryId: number | null) => ({
      userId: USER,
      accountId,
      externalId: `tx-${txCounter++}`,
      bookingDate: date,
      amountCents: amount,
      currency: "EUR",
      merchantName: merchant,
      rawDescription: merchant,
      categoryId,
      needsReview: false,
    });

    await fixture.db.insert(transactions).values([
      // Netflix monthly — should be detected.
      newTx(daysAgo(90), -1199, "Netflix", subscriptionsCategoryId),
      newTx(daysAgo(60), -1199, "Netflix", subscriptionsCategoryId),
      newTx(daysAgo(30), -1199, "Netflix", subscriptionsCategoryId),
      newTx(daysAgo(2), -1199, "Netflix", subscriptionsCategoryId),
      // Random groceries — varied amounts, irregular dates → not a sub.
      newTx(daysAgo(50), -3527, "Mercadona", null),
      newTx(daysAgo(40), -2210, "Mercadona", null),
      newTx(daysAgo(33), -1898, "Mercadona", null),
      newTx(daysAgo(15), -4302, "Mercadona", null),
      // One-off purchase — single occurrence, definitely not a sub.
      newTx(daysAgo(20), -50_000, "Amazon", null),
    ]);

    const out = await detectRecurringSubscriptions({ userId: USER, now: NOW });
    expect(out.map((s) => s.merchantName)).toEqual(["Netflix"]);

    const rows = await fixture.db.select().from(recurringSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.merchantName).toBe("Netflix");
    expect(rows[0]?.frequencyDays).toBe(30);
    expect(rows[0]?.isActive).toBe(true);
    expect(rows[0]?.categoryId).toBe(subscriptionsCategoryId);
  });

  it("is idempotent — running twice yields the same row count", async () => {
    const { accountId } = await seedSkeleton();
    let txCounter = 0;
    const newTx = (date: Date, amount: number, merchant: string) => ({
      userId: USER,
      accountId,
      externalId: `tx-${txCounter++}`,
      bookingDate: date,
      amountCents: amount,
      currency: "EUR",
      merchantName: merchant,
      rawDescription: merchant,
      categoryId: null,
      needsReview: false,
    });

    await fixture.db
      .insert(transactions)
      .values([
        newTx(daysAgo(90), -999, "Spotify"),
        newTx(daysAgo(60), -999, "Spotify"),
        newTx(daysAgo(30), -999, "Spotify"),
        newTx(daysAgo(1), -999, "Spotify"),
      ]);

    await detectRecurringSubscriptions({ userId: USER, now: NOW });
    await detectRecurringSubscriptions({ userId: USER, now: NOW });
    const rows = await fixture.db.select().from(recurringSubscriptions);
    expect(rows).toHaveLength(1);
  });

  it("groups merchants by normalised name (ignores S.L., long digit suffixes)", async () => {
    const { accountId } = await seedSkeleton();
    let txCounter = 0;
    const newTx = (date: Date, merchant: string) => ({
      userId: USER,
      accountId,
      externalId: `tx-${txCounter++}`,
      bookingDate: date,
      amountCents: -1500,
      currency: "EUR",
      merchantName: merchant,
      rawDescription: merchant,
      categoryId: null,
      needsReview: false,
    });

    // Same merchant written 4 different ways across months — should still
    // collapse to a single subscription.
    await fixture.db
      .insert(transactions)
      .values([
        newTx(daysAgo(90), "GymPlus S.L. 20251201"),
        newTx(daysAgo(60), "GymPlus SL 20260102"),
        newTx(daysAgo(30), "GymPlus  20260203"),
        newTx(daysAgo(1), "GymPlus 20260404"),
      ]);
    const out = await detectRecurringSubscriptions({ userId: USER, now: NOW });
    expect(out).toHaveLength(1);
    expect(out[0]?.merchantName.toLowerCase()).toContain("gymplus");
  });

  describe("currency", () => {
    let accountId = 0;
    let n = 0;
    const charge = (days: number, amount: number, currency: string, merchant = "Cloudbox") => ({
      userId: USER,
      accountId,
      externalId: `ccy-${n++}`,
      bookingDate: daysAgo(days),
      amountCents: -amount,
      currency,
      merchantName: merchant,
      rawDescription: merchant,
      categoryId: null,
      needsReview: false,
    });
    const subs = () => fixture.db.select().from(recurringSubscriptions);

    beforeEach(async () => {
      ({ accountId } = await seedSkeleton());
    });

    it("stores the currency of the charges it averaged, upper-cased", async () => {
      await fixture.db
        .insert(transactions)
        .values([90, 60, 30, 2].map((d) => charge(d, 1_000, d === 30 ? "usd" : "USD")));
      const [out] = await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(out).toMatchObject({ currency: "USD", averageAmountCents: 1_000 });
      expect((await subs())[0]).toMatchObject({ currency: "USD", averageAmountCents: 1_000 });
    });

    it("averages only the latest currency once it forms a series on its own", async () => {
      // €8 charges until the series moved to $10: the average is $10, not a mix.
      await fixture.db
        .insert(transactions)
        .values([
          ...[210, 180, 150, 120].map((d) => charge(d, 800, "EUR")),
          ...[90, 60, 30, 2].map((d) => charge(d, 1_000, "USD")),
        ]);
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const rows = await subs();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        seriesKey: "-cloudbox",
        currency: "USD",
        averageAmountCents: 1_000,
      });
      expect(rows[0]!.lastSeenAt.getTime()).toBe(daysAgo(2).getTime());
    });

    it("leaves out money moved between the user's own accounts", async () => {
      const transfer = (days: number) => ({
        ...charge(days, -100_000, "EUR", "Savings"),
        transferGroupId: `t-${days}`,
      });
      await fixture.db.insert(transactions).values([90, 60, 30, 2].map(transfer));
      expect(await detectRecurringSubscriptions({ userId: USER, now: NOW })).toEqual([]);
      // Marked as "not a transfer": it counts, and a row found then goes away
      // once it is one again.
      await fixture.db.update(transactions).set({ transferGroupId: null });
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect((await subs()).map((s) => s.averageAmountCents)).toEqual([-100_000]);
      await fixture.db.update(transactions).set({ transferGroupId: "t" });
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(await subs()).toEqual([]);
    });

    it("keeps the previous currency's series until the new one has enough charges", async () => {
      await fixture.db
        .insert(transactions)
        .values([
          ...[150, 120, 90, 60].map((d) => charge(d, 800, "EUR")),
          ...[30, 2].map((d) => charge(d, 1_000, "USD")),
        ]);
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const rows = await subs();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ currency: "EUR", averageAmountCents: 800 });
      expect(rows[0]!.lastSeenAt.getTime()).toBe(daysAgo(60).getTime());
    });
  });

  describe("a write that raced another writer", () => {
    it("is refused and detection runs again on what is there now", async () => {
      const { accountId } = await seedSkeleton();
      let k = 0;
      const charge = (days: number, amount: number, currency: string) => ({
        userId: USER,
        accountId,
        externalId: `race-${k++}`,
        bookingDate: daysAgo(days),
        amountCents: -amount,
        currency,
        merchantName: "Cloudbox",
        rawDescription: "Cloudbox",
        needsReview: false,
      });
      await fixture.db
        .insert(transactions)
        .values([
          ...[180, 150, 120].map((d) => charge(d, 800, "EUR")),
          ...[90, 60, 30].map((d) => charge(d, 1_000, "USD")),
        ]);
      // An undo deletes the dollar charges after detection read them but
      // before its write (the second batch: read, write).
      const batch = fixture.db.batch.bind(fixture.db);
      let calls = 0;
      vi.spyOn(fixture.db, "batch").mockImplementation((async (items: never) => {
        calls++;
        if (calls === 2) {
          await fixture.client.execute("DELETE FROM transactions WHERE currency = 'USD'");
        }
        return batch(items);
      }) as typeof fixture.db.batch);

      const out = await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(calls).toBe(4);
      expect(out).toMatchObject([{ currency: "EUR", averageAmountCents: 800 }]);
      expect(await fixture.db.select().from(recurringSubscriptions)).toMatchObject([
        { currency: "EUR", averageAmountCents: 800 },
      ]);
    });

    it("sees another set of transfers with the same id sum", async () => {
      const { accountId } = await seedSkeleton();
      const ids = (
        await fixture.db
          .insert(transactions)
          .values(
            [180, 150, 120, 90, 60, 30].map((d, i) => ({
              userId: USER,
              accountId,
              externalId: `pair-${i}`,
              bookingDate: daysAgo(d),
              // Each set of links leaves a different average: 850, then 950.
              amountCents: -([800, 1_000, 1_000, 800, 900, 900][i] as number),
              currency: "EUR",
              merchantName: "Cloudbox",
              rawDescription: "Cloudbox",
              needsReview: false,
            })),
          )
          .returning({ id: transactions.id })
      ).map((r) => r.id);
      const [a, b, c, d] = ids as [number, number, number, number];
      // Consecutive ids: the second and third add up to the first and fourth.
      expect(b + c).toBe(a + d);
      await fixture.client.execute(
        `UPDATE transactions SET transfer_group_id = 'g' WHERE id IN (${b}, ${c})`,
      );
      // Between detection's read and its write, one pair is unlinked and
      // another linked.
      const batch = fixture.db.batch.bind(fixture.db);
      let calls = 0;
      vi.spyOn(fixture.db, "batch").mockImplementation((async (items: never) => {
        calls++;
        if (calls === 2) {
          await fixture.client.execute(
            `UPDATE transactions SET transfer_group_id = CASE WHEN id IN (${a}, ${d}) THEN 'h' END`,
          );
        }
        return batch(items);
      }) as typeof fixture.db.batch);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      // Refused once, then run again on the new links: not the stale 850.
      expect(calls).toBe(4);
      expect(await fixture.db.select().from(recurringSubscriptions)).toMatchObject([
        { merchantName: "Cloudbox", averageAmountCents: 950 },
      ]);
    });

    it("sees another set of transfers with the same id sum and square sum", async () => {
      const { accountId } = await seedSkeleton();
      // {2, 3, 5, 8} and {1, 4, 6, 7}: four rows each, both summing to 18 with
      // squares summing to 102, so only the exact ids tell the sets apart.
      // Each set is a monthly series of its own, half a month apart.
      const days: Record<number, number> = {
        2: 120,
        3: 90,
        5: 60,
        8: 30,
        1: 105,
        4: 75,
        6: 45,
        7: 15,
      };
      const first = new Set([2, 3, 5, 8]);
      await fixture.db.insert(transactions).values(
        [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
          id,
          userId: USER,
          accountId,
          externalId: `sq-${id}`,
          bookingDate: daysAgo(days[id] as number),
          // Whichever set is left out leaves its own average: 800 or 1,000.
          amountCents: first.has(id) ? -1_000 : -800,
          currency: "EUR",
          merchantName: "Cloudbox",
          rawDescription: "Cloudbox",
          needsReview: false,
        })),
      );
      await fixture.client.execute(
        "UPDATE transactions SET transfer_group_id = 'g' WHERE id IN (2, 3, 5, 8)",
      );
      const batch = fixture.db.batch.bind(fixture.db);
      let calls = 0;
      vi.spyOn(fixture.db, "batch").mockImplementation((async (items: never) => {
        calls++;
        if (calls === 2) {
          await fixture.client.execute(
            "UPDATE transactions SET transfer_group_id = CASE WHEN id IN (1, 4, 6, 7) THEN 'h' END",
          );
        }
        return batch(items);
      }) as typeof fixture.db.batch);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(calls).toBe(4);
      // Refused once and run again: what is left is 2, 3, 5 and 8, not the stale 800.
      expect(await fixture.db.select().from(recurringSubscriptions)).toMatchObject([
        { merchantName: "Cloudbox", averageAmountCents: 1_000 },
      ]);
    });

    it("sees a category or a pause the user changed in between", async () => {
      const { accountId } = await seedSkeleton();
      const [cat] = await fixture.db
        .insert(categories)
        .values({ slug: "apps", nameEs: "Apps", nameEn: "Apps", icon: "x", color: "#000" })
        .returning({ id: categories.id });
      const charge = (id: string, days: number, amount: number, merchant: string) => ({
        userId: USER,
        accountId,
        externalId: id,
        bookingDate: daysAgo(days),
        amountCents: -amount,
        currency: "EUR",
        merchantName: merchant,
        rawDescription: merchant,
        needsReview: false,
      });
      await fixture.db
        .insert(transactions)
        .values([
          ...[90, 60, 30].map((d) => charge(`c${d}`, d, 800, "Cloudbox")),
          charge("u30", 30, 900, "Undobox"),
        ]);
      // Its other charges were undone: detection is about to delete it.
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Undobox",
        seriesKey: "-undobox",
        averageAmountCents: 2_000,
        currency: "EUR",
        frequencyDays: 30,
        lastSeenAt: daysAgo(2),
        isActive: true,
      });
      const batch = fixture.db.batch.bind(fixture.db);
      let calls = 0;
      vi.spyOn(fixture.db, "batch").mockImplementation((async (items: never) => {
        calls++;
        if (calls === 2) {
          await fixture.db
            .update(recurringSubscriptions)
            .set({ userStatus: "active" })
            .where(eq(recurringSubscriptions.merchantName, "Undobox"));
        }
        if (calls === 4) {
          await fixture.db
            .update(transactions)
            .set({ categoryId: cat!.id })
            .where(eq(transactions.merchantName, "Cloudbox"));
        }
        return batch(items);
      }) as typeof fixture.db.batch);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(calls).toBe(6);
      const rows = await fixture.db.select().from(recurringSubscriptions);
      expect(
        rows
          .map((r) => [
            r.merchantName,
            r.averageAmountCents,
            r.categoryId,
            r.userStatus,
            r.isActive,
          ])
          .sort(),
      ).toEqual([
        ["Cloudbox", 800, cat!.id, null, true],
        // Kept because the user marked it active in between, and still so.
        ["Undobox", 900, null, "active", true],
      ]);
    });
  });

  describe("identity across runs", () => {
    let accountId = 0;
    let n = 0;
    const charge = (date: Date, merchant: string, amount = -1_199) => ({
      userId: USER,
      accountId,
      externalId: `id-${n++}`,
      bookingDate: date,
      amountCents: amount,
      currency: "EUR",
      merchantName: merchant,
      rawDescription: merchant,
      categoryId: null,
      needsReview: false,
    });
    const monthly = (merchant: string, amount?: number) =>
      [90, 60, 30, 2].map((d) => charge(daysAgo(d), merchant, amount));
    const subs = () => fixture.db.select().from(recurringSubscriptions);

    beforeEach(async () => {
      ({ accountId } = await seedSkeleton());
    });

    it("keeps the row's id and the user's pause when the series is found again", async () => {
      await fixture.db.insert(transactions).values(monthly("Netflix"));
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const [first] = await subs();
      expect(first).toMatchObject({ seriesKey: "-netflix", isActive: true, userStatus: null });

      await setSubscriptionActiveAction(first!.id, false);
      // A new charge arrives and detection runs again (every ingest does).
      await fixture.db.insert(transactions).values(charge(daysAgo(0), "Netflix", -1_299));
      await detectRecurringSubscriptions({ userId: USER, now: NOW });

      const rows = await subs();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: first!.id,
        isActive: false,
        userStatus: "inactive",
        averageAmountCents: 1_219,
      });
      expect(rows[0]!.lastSeenAt.getTime()).toBe(daysAgo(0).getTime());
    });

    it("a pause for a row detection already removed saves nothing and says so", async () => {
      await fixture.db.insert(transactions).values(monthly("Netflix"));
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const [row] = await subs();
      await fixture.client.execute("DELETE FROM transactions");
      await detectRecurringSubscriptions({ userId: USER, now: NOW });

      expect(await setSubscriptionActiveAction(row!.id, false)).toEqual({
        ok: false,
        error: "notFound",
      });
      expect(await subs()).toEqual([]);
    });

    it("drops a series that is no longer found, unless the user set its status", async () => {
      await fixture.db
        .insert(transactions)
        .values([...monthly("Netflix"), ...monthly("Spotify", -999)]);
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const spotify = (await subs()).find((r) => r.seriesKey === "-spotify");
      await setSubscriptionActiveAction(spotify!.id, true);

      await fixture.client.execute("DELETE FROM transactions");
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect((await subs()).map((r) => r.seriesKey)).toEqual(["-spotify"]);
    });

    it("rebuilds a kept row of unknown currency from its series' latest charges", async () => {
      const legacy = (merchantName: string) => ({
        userId: USER,
        merchantName,
        averageAmountCents: 1_000,
        currency: null,
        frequencyDays: 30,
        lastSeenAt: daysAgo(30),
        isActive: true,
        userStatus: "active" as const,
      });
      await fixture.db
        .insert(recurringSubscriptions)
        .values([legacy("Cloudbox"), legacy("Undobox"), legacy("Gonebox")]);
      // Too few charges to be found as a series again, so the rows are only kept.
      const charged = (merchant: string, days: number, cents: number, currency: string) => ({
        ...charge(daysAgo(days), merchant, -cents),
        currency,
      });
      await fixture.db.insert(transactions).values([
        charged("Cloudbox", 300, 1_200, "usd"),
        charged("CLOUDBOX", 30, 1_400, "USD"),
        // A refund is another series: it isn't averaged in.
        { ...charged("Cloudbox", 20, 5_000, "EUR"), amountCents: 5_000 },
        // Undobox's €10 average came from charges an import undo deleted; only
        // a newer $20 charge is left. The €10 is never relabelled as dollars:
        // the average is rebuilt from the charge that names its unit.
        charged("Undobox", 300, 1_000, "EUR"),
        charged("Undobox", 30, 2_000, "USD"),
      ]);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const rows = await subs();
      expect(
        rows.map((r) => [r.merchantName, r.averageAmountCents, r.currency, r.isActive]).sort(),
      ).toEqual([
        ["Cloudbox", 1_300, "USD", true],
        // No charges left: the unit can't be known, so nothing is stored.
        ["Gonebox", 1_000, null, true],
        ["Undobox", 2_000, "USD", true],
      ]);
    });

    it("rebuilds a kept row of known currency once none of its charges is in it", async () => {
      const pinned = (merchantName: string) => ({
        userId: USER,
        merchantName,
        seriesKey: `-${merchantName.toLowerCase()}`,
        averageAmountCents: 2_000,
        currency: "USD",
        frequencyDays: 30,
        lastSeenAt: daysAgo(30),
        isActive: true,
        userStatus: "active" as const,
      });
      await fixture.db
        .insert(recurringSubscriptions)
        .values([pinned("Undobox"), pinned("Keepbox"), pinned("Gonebox")]);
      // What an import undo left: Undobox lost its dollar charges, Keepbox kept
      // one of them, and Gonebox has none at all.
      await fixture.db.insert(transactions).values([
        { ...charge(daysAgo(30), "Undobox", -1_000), currency: "EUR" },
        { ...charge(daysAgo(60), "Keepbox", -2_100), currency: "usd" },
        { ...charge(daysAgo(30), "Keepbox", -900), currency: "EUR" },
      ]);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(
        (await subs())
          .map((r) => [r.merchantName, r.averageAmountCents, r.currency, r.userStatus])
          .sort(),
      ).toEqual([
        ["Gonebox", 2_000, null, "active"],
        // The $20 came from charges that are gone: it follows the one left.
        ["Keepbox", 2_100, "USD", "active"],
        ["Undobox", 1_000, "EUR", "active"],
      ]);
    });

    it("never rebuilds a kept row from a transfer", async () => {
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Undobox",
        seriesKey: "-undobox",
        averageAmountCents: 1_000,
        currency: "EUR",
        frequencyDays: 30,
        lastSeenAt: daysAgo(30),
        isActive: true,
        userStatus: "active",
      });
      await fixture.db
        .insert(transactions)
        .values({ ...charge(daysAgo(10), "Undobox", -50_000), transferGroupId: "t" });
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      // No charge is left to say what the average is in.
      expect((await subs())[0]).toMatchObject({ averageAmountCents: 1_000, currency: null });
    });

    it("rebuilds a kept row when an undo removed some of its charges", async () => {
      await fixture.db
        .insert(transactions)
        .values([
          charge(daysAgo(70), "Undobox", -900),
          charge(daysAgo(40), "Undobox", -1_000),
          charge(daysAgo(10), "Undobox", -1_100),
          ...monthly("Stopbox"),
        ]);
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      await fixture.db.update(recurringSubscriptions).set({ userStatus: "active", isActive: true });
      const before = await subs();
      expect(before.find((r) => r.merchantName === "Undobox")?.averageAmountCents).toBe(1_000);

      // The undo deletes the last two charges: the 9.00 left can't form a series.
      await fixture.db
        .delete(transactions)
        .where(
          and(eq(transactions.merchantName, "Undobox"), lte(transactions.amountCents, -1_000)),
        );
      // A year on, Stopbox is out of detection's window with all its charges.
      const later = new Date(NOW.getTime() + 365 * 24 * 60 * 60 * 1000);
      for (const now of [NOW, later, later]) {
        await detectRecurringSubscriptions({ userId: USER, now });
        const rows = await subs();
        const undone = rows.find((r) => r.merchantName === "Undobox");
        expect([undone?.averageAmountCents, undone?.currency]).toEqual([900, "EUR"]);
        expect(undone?.lastSeenAt).toEqual(daysAgo(70));
        const stopped = before.find((r) => r.merchantName === "Stopbox");
        expect(rows.find((r) => r.merchantName === "Stopbox")).toMatchObject({
          averageAmountCents: stopped?.averageAmountCents,
          lastSeenAt: stopped?.lastSeenAt,
        });
      }
    });

    it("rebuilds every kept row when asked to, as the retry after a failed refresh does", async () => {
      // Kept, out of detection's window, with an average its charges no
      // longer give: an undo took one, and the refresh after it failed.
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Oldbox",
        seriesKey: "-oldbox",
        averageAmountCents: 5_000,
        currency: "EUR",
        frequencyDays: 30,
        lastSeenAt: daysAgo(280),
        isActive: true,
        userStatus: "active",
      });
      await fixture.db
        .insert(transactions)
        .values([400, 370, 340, 310, 280].map((d) => charge(daysAgo(d), "Oldbox", -1_000)));
      const average = async () =>
        (await subs()).find((r) => r.merchantName === "Oldbox")?.averageAmountCents;

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(await average()).toBe(5_000);
      await detectRecurringSubscriptions({ userId: USER, now: NOW, rebuild: "kept" });
      expect(await average()).toBe(1_000);
    });

    it("keeps rebuild keys owed after a failed run, and the next run rebuilds them", async () => {
      // A kept series whose stored average its charges no longer give.
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Retrybox",
        seriesKey: "-retrybox",
        averageAmountCents: 5_000,
        currency: "EUR",
        frequencyDays: 30,
        lastSeenAt: daysAgo(280),
        isActive: true,
        userStatus: "active",
      });
      await fixture.db
        .insert(transactions)
        .values([400, 370, 340, 310, 280].map((d) => charge(daysAgo(d), "Retrybox", -1_000)));
      const average = async () =>
        (await subs()).find((r) => r.merchantName === "Retrybox")?.averageAmountCents;

      const batch = vi.spyOn(fixture.db, "batch").mockRejectedValueOnce(new Error("disk full"));
      await expect(
        detectRecurringSubscriptions({ userId: USER, now: NOW, rebuild: new Set(["-retrybox"]) }),
      ).rejects.toThrow("disk full");
      expect([...pendingRebuildFor(USER)]).toEqual(["-retrybox"]);
      expect(pendingRebuildFor(77).size).toBe(0);
      expect(await average()).toBe(5_000);

      // The next ordinary run takes the key over, rebuilds, and clears it.
      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(await average()).toBe(1_000);
      expect(pendingRebuildFor(USER).size).toBe(0);
      batch.mockRestore();
    });

    it("keeps rebuild keys owed when the read works but the write fails", async () => {
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Writebox",
        seriesKey: "-writebox",
        averageAmountCents: 5_000,
        currency: "EUR",
        frequencyDays: 30,
        lastSeenAt: daysAgo(280),
        isActive: true,
        userStatus: "active",
      });
      await fixture.db
        .insert(transactions)
        .values([400, 370, 340, 310, 280].map((d) => charge(daysAgo(d), "Writebox", -1_000)));
      const average = async () =>
        (await subs()).find((r) => r.merchantName === "Writebox")?.averageAmountCents;

      // The first batch (the read) goes through; the second (the write) fails.
      const real = fixture.db.batch.bind(fixture.db);
      let calls = 0;
      const batch = vi.spyOn(fixture.db, "batch").mockImplementation((async (items: never) => {
        calls++;
        if (calls === 2) throw new Error("disk full");
        return real(items);
      }) as typeof fixture.db.batch);
      await expect(
        detectRecurringSubscriptions({ userId: USER, now: NOW, rebuild: new Set(["-writebox"]) }),
      ).rejects.toThrow("disk full");
      expect(calls).toBe(2);
      expect([...pendingRebuildFor(USER)]).toEqual(["-writebox"]);
      expect(await average()).toBe(5_000);
      batch.mockRestore();

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      expect(await average()).toBe(1_000);
      expect(pendingRebuildFor(USER).size).toBe(0);
    });

    it("gives rows from before series keys their key, keeping their id", async () => {
      const [legacy] = await fixture.db
        .insert(recurringSubscriptions)
        .values({
          userId: USER,
          merchantName: "Netflix",
          averageAmountCents: 1_199,
          frequencyDays: 30,
          lastSeenAt: daysAgo(30),
          isActive: true,
        })
        .returning();
      // A stale legacy row whose series is gone, and an income series.
      await fixture.db.insert(recurringSubscriptions).values({
        userId: USER,
        merchantName: "Old Gym",
        averageAmountCents: 3_000,
        frequencyDays: 30,
        lastSeenAt: daysAgo(200),
        isActive: false,
      });
      await fixture.db
        .insert(transactions)
        .values([...monthly("Netflix"), ...monthly("Acme Payroll", 250_000)]);

      await detectRecurringSubscriptions({ userId: USER, now: NOW });
      const rows = await subs();
      expect(rows.map((r) => [r.seriesKey, r.averageAmountCents]).sort()).toEqual([
        ["+acme payroll", -250_000],
        ["-netflix", 1_199],
      ]);
      expect(rows.find((r) => r.seriesKey === "-netflix")?.id).toBe(legacy!.id);
      expect(
        await fixture.db
          .select()
          .from(recurringSubscriptions)
          .where(eq(recurringSubscriptions.merchantName, "Old Gym")),
      ).toEqual([]);
    });
  });
});
