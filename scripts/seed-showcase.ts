/**
 * Fills a SCRATCH database with fifteen months of realistic, fictional data,
 * so every redesigned screen has something to show in a browser pass: a
 * salary, rent, groceries, subscriptions (one with a price rise), a trip to
 * Portugal, budgets with one overspent, a goal at 85 %, an emergency fund, a
 * dollar account, a car loan, a manual investment account, a low cash
 * balance, transactions to review, daily balance snapshots, and an
 * investments ledger with prices (see seed-showcase-invest.ts).
 *
 * Every name is made up. Run it after onboarding a throwaway user:
 *
 *   docker compose -p <scratch> run --rm \
 *     -e DATABASE_URL=/app/data/scratch-showcase.db -e APP_SECRET=… -e SEED_PIN=… \
 *     dev pnpm db:seed:showcase
 *
 * It fills the owner's profile; to fill another person's, add
 * `-e SEED_USER_ID=<id>` and that person's PIN as SEED_PIN.
 *
 * It refuses any database whose path does not contain "scratch", a wrong PIN,
 * and a user who already has accounts, transactions, budgets, goals or
 * investments. If
 * only the final derived-data step fails, rerun with SEED_DERIVED_ONLY=1.
 * Same output on every run (fixed PRNG seed),
 * relative to today.
 *
 * Runs with `--conditions=react-server` (see package.json) so it can reuse
 * the app's own server modules: the data key comes from the PIN exactly as
 * at sign-in, and recurring/transfer detection and today's snapshot run
 * through the same pipeline step as an import.
 */
import "./load-env";
import { eq, inArray, sql } from "drizzle-orm";
import { seedInvestments } from "./seed-showcase-invest";
import { seedUserQuery } from "./seed-user";

const DAY_MS = 86_400_000;
const MONTHS = 15;

function refuse(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const url = process.env.DATABASE_URL ?? "";
if (!url.includes("scratch"))
  refuse('DATABASE_URL must point at a scratch database (its path must contain "scratch").');
const pin = process.env.SEED_PIN;
if (!pin) refuse("Set SEED_PIN to the throwaway PIN used during onboarding.");

/** mulberry32: a tiny seeded PRNG, so every run produces the same data. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(42);
const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;

function startOfUtcDay(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * One snapshot per account per day for the 180 days before today, worked
 * back from each account's final balance through that day's transactions.
 */
function dailySnapshots(
  userId: number,
  accRows: readonly { id: number; currency: string; balanceCents: number }[],
  netByAccountDay: ReadonlyMap<string, number>,
  today: number,
) {
  const out: {
    userId: number;
    accountId: number;
    balanceCents: number;
    currency: string;
    capturedAt: Date;
  }[] = [];
  for (const a of accRows) {
    let balance = a.balanceCents;
    for (let d = 0; d < 180; d++) {
      const day = today - d * DAY_MS;
      if (d > 0) {
        out.push({
          userId,
          accountId: a.id,
          balanceCents: balance,
          currency: a.currency,
          capturedAt: new Date(day + 22 * 3_600_000),
        });
      }
      balance -= netByAccountDay.get(`${a.id}:${day}`) ?? 0;
    }
  }
  return out;
}

async function main() {
  const { db } = await import("../src/db/client");
  const schema = await import("../src/db/schema");
  const { encryptField, FIELD } = await import("../src/lib/crypto");
  const { pinKeySource, readDataKey } = await import("../src/lib/auth/keys");
  const { checkPin } = await import("../src/lib/auth/pin");
  const {
    accounts,
    balanceHistory,
    budgets,
    categories,
    goals,
    institutions,
    investBrokers,
    investTransactions,
    requisitions,
    transactions,
    users,
  } = schema;

  const target = seedUserQuery();
  if ("error" in target) refuse(target.error);
  const [user] = await db
    .select({
      id: users.id,
      encryptionSalt: users.encryptionSalt,
      wrappedDek: users.wrappedDek,
      pinHash: users.pinHash,
      pinSalt: users.pinSalt,
    })
    .from(users)
    .where(target.where)
    .orderBy(...target.orderBy)
    .limit(1);
  if (!user?.pinHash || !user.pinSalt) {
    refuse(
      target.where
        ? "No person with a PIN has that SEED_USER_ID."
        : "No PIN user yet: complete onboarding first.",
    );
  }
  // Check the PIN as sign-in does. A user without a wrapped key yet would
  // otherwise get a key derived from any PIN, and the encrypted references
  // written below would never open again.
  if (!checkPin(pin as string, user.pinSalt, user.pinHash).ok)
    refuse("SEED_PIN is not this user's PIN.");

  // A run whose derived step failed: redo only that step on the committed seed.
  // Only a user whose data is exactly this seed's (its showcase connections
  // and nothing else) qualifies, since the step reconciles all of a user's
  // transfers, subscriptions and snapshots.
  if (process.env.SEED_DERIVED_ONLY === "1") {
    const [mine] = await db.all<{ showcase: number; other: number }>(sql`
      select
        (select count(*) from ${requisitions} where ${requisitions.userId} = ${user.id}
           and ${requisitions.reference} like 'showcase-%') as showcase,
        (select count(*) from ${requisitions} where ${requisitions.userId} = ${user.id}
           and ${requisitions.reference} not like 'showcase-%') as other`);
    if (Number(mine?.showcase) === 0 || Number(mine?.other) > 0)
      refuse("SEED_DERIVED_ONLY needs a user whose only data is a committed showcase seed.");
    await finishDerived(user.id, null);
    return;
  }

  // Anything the seed would add to (or collide with, like a budget's unique
  // user/category pair) means this is not a fresh user: refuse before writing.
  const [existing] = await db.all<{ n: number }>(sql`
    select (select count(*) from ${transactions} where ${transactions.userId} = ${user.id})
         + (select count(*) from ${accounts} where ${accounts.userId} = ${user.id})
         + (select count(*) from ${budgets} where ${budgets.userId} = ${user.id})
         + (select count(*) from ${goals} where ${goals.userId} = ${user.id})
         + (select count(*) from ${investTransactions} where ${investTransactions.userId} = ${user.id})
         + (select count(*) from ${investBrokers} where ${investBrokers.userId} = ${user.id}) as n`);
  if (Number(existing?.n) > 0)
    refuse(
      "This user already has accounts, transactions, budgets, goals or investments; start from a fresh scratch database.",
    );

  let key: Buffer;
  try {
    key = readDataKey(pinKeySource(user, pin as string));
  } catch {
    refuse("SEED_PIN does not open this user's data key.");
  }
  const userId = user.id;
  // Every write below is one transaction: a failure leaves the user untouched,
  // so the seed can simply be run again.
  const stats = await db.transaction(async (db) => {
    await db
      .update(users)
      .set({ homeCountry: "ES", homeCity: "Madrid", currency: "EUR" })
      .where(eq(users.id, userId));

    const catRows = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
    const cat = new Map(catRows.map((c) => [c.slug, c.id]));
    const catId = (slug: string) => cat.get(slug) ?? null;

    // ── Institutions, consents and accounts ─────────────────────────────────
    const now = Date.now();
    const today = startOfUtcDay(now);
    async function institution(id: string, name: string) {
      const [row] = await db
        .insert(institutions)
        .values({ providerInstitutionId: id, name, country: "ES", logoUrl: null })
        .onConflictDoUpdate({ target: institutions.providerInstitutionId, set: { name } })
        .returning({ id: institutions.id });
      return row?.id as number;
    }
    async function consent(
      institutionId: number,
      provider: "demo" | "manual",
      ref: string,
      expiresInDays: number | null,
    ) {
      const [row] = await db
        .insert(requisitions)
        .values({
          userId,
          institutionId,
          provider,
          providerRequisitionId: encryptField(`showcase-${ref}`, key, FIELD.requisitionRef),
          status: "linked",
          reference: `showcase-${ref}`,
          expiresAt: expiresInDays === null ? null : new Date(today + expiresInDays * DAY_MS),
        })
        .returning({ id: requisitions.id });
      return row?.id as number;
    }
    const atlantico = await consent(
      await institution("SHOWCASE_ATLANTICO", "Banco Atlántico"),
      "demo",
      "atlantico",
      74,
    );
    const nube = await consent(await institution("SHOWCASE_NUBE", "Nube Bank"), "demo", "nube", 12);
    const manual = await consent(
      await institution("SHOWCASE_MANUAL", "Manual"),
      "manual",
      "manual",
      null,
    );

    type Kind = (typeof accounts.$inferInsert)["kind"];
    async function account(
      requisitionId: number,
      name: string,
      opts: {
        kind?: Kind;
        purpose?: "spending" | "emergency" | "savings";
        currency?: string;
        last4?: string;
        manual?: boolean;
        rateBps?: number;
        minPayment?: number;
      },
    ) {
      const [row] = await db
        .insert(accounts)
        .values({
          userId,
          requisitionId,
          providerAccountId: encryptField(`showcase-${name}`, key, FIELD.accountRef),
          name,
          ibanLast4: opts.last4 ?? null,
          kind: opts.kind ?? "bank",
          purpose: opts.purpose ?? null,
          currency: opts.currency ?? "EUR",
          isManual: opts.manual ?? false,
          debtRateBps: opts.rateBps ?? null,
          debtMinPaymentCents: opts.minPayment ?? null,
          lastSyncedAt: opts.manual ? null : new Date(now - 2 * 3_600_000),
        })
        .returning({ id: accounts.id });
      return row?.id as number;
    }
    const main = await account(atlantico, "Cuenta nómina", { purpose: "spending", last4: "4821" });
    const emergency = await account(atlantico, "Colchón", { purpose: "emergency", last4: "9930" });
    const travel = await account(nube, "Hucha viajes", { purpose: "savings", last4: "1177" });
    const dollars = await account(nube, "Dollar wallet", {
      purpose: "spending",
      currency: "USD",
      last4: "6402",
    });
    const cash = await account(manual, "Efectivo", { kind: "cash", manual: true });
    const loan = await account(manual, "Préstamo coche", {
      kind: "loan",
      manual: true,
      rateBps: 649,
      minPayment: 25_000,
    });
    const broker = await account(manual, "Bróker (manual)", { kind: "investment", manual: true });

    // ── Transactions ────────────────────────────────────────────────────────
    type Tx = typeof transactions.$inferInsert;
    const txs: Tx[] = [];
    let seq = 0;
    let transferSeq = 0;
    const desc = (merchant: string, city = "Madrid", cc = "Es") =>
      `Pago Movil En ${merchant}, ${city} ${cc}, Tarj. :*4821`;
    function add(
      accountId: number,
      t: number,
      cents: number,
      merchant: string | null,
      slug: string | null,
      extra: Partial<Tx> = {},
    ) {
      if (t > now) return;
      txs.push({
        userId,
        accountId,
        externalId: `showcase-${++seq}`,
        bookingDate: new Date(t),
        amountCents: cents,
        currency: "EUR",
        merchantName: merchant,
        rawDescription: merchant ? desc(merchant) : "Movimiento",
        categoryId: slug ? catId(slug) : null,
        // Not "rule": adding a rule clears rows marked so that no rule matches.
        categorySource: slug ? "llm" : null,
        confidence: slug ? 95 : null,
        ...extra,
      });
    }
    function transfer(from: number, to: number, t: number, cents: number, label: string) {
      if (t > now) return;
      const group = `showcase-transfer-${++transferSeq}`;
      const common = {
        transferGroupId: group,
        categoryId: catId("transfers"),
        categorySource: "llm" as const,
        rawDescription: label,
      };
      add(from, t, -cents, null, null, common);
      add(to, t, cents, null, null, common);
    }

    const first = new Date(today);
    const startMonth = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - (MONTHS - 1), 1);
    const at = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m, d, h);
    const thisMonthIndex = MONTHS - 1;
    const tripMonth = MONTHS - 6;

    // A week in Portugal, paid from the travel pot.
    const seedTrip = (y: number, m: number) => {
      const trip: [number, string, string, number][] = [
        [3, "Hotel Alfama", "accommodation", -48_000],
        [3, "Tasca do Rio", "dining", -4_200],
        [4, "Elétrico 28", "transport", -900],
        [4, "Pastelaria Sol", "coffee", -650],
        [5, "Museu Azul", "entertainment", -1_800],
        [5, "Mercado Ribeira", "dining", -3_600],
        [6, "Comboio Sintra", "transport", -1_250],
        [7, "Loja Cortiça", "shopping", -3_900],
      ];
      for (const [d, merchant, slug, cents] of trip) {
        add(travel, at(y, m, 10 + d, 13), cents, merchant, cat.has(slug) ? slug : "travel", {
          rawDescription: desc(merchant, "Lisboa", "Pt"),
        });
      }
      add(travel, at(y, m, 10, 7), -21_000, "Aerolínea Céfiro", "travel", {
        rawDescription: desc("Aerolínea Céfiro", "Madrid", "Es"),
      });
    };

    /** Income, bills and the monthly transfers between accounts. */
    const seedFixed = (i: number, y: number, m: number) => {
      // Income and fixed costs.
      add(main, at(y, m, 1, 8), -95_000, "Inmobiliaria Brisa", "housing", {
        rawDescription: "Recibo alquiler Inmobiliaria Brisa",
      });
      add(main, at(y, m, 5), -between(5_200, 9_400), "Iberluz Energía", "utilities");
      add(main, at(y, m, 7), -3_500, "Ondanet Fibra", "telecom");
      add(main, at(y, m, 3), i >= MONTHS - 2 ? -1_599 : -1_299, "Streamflix", "subscriptions");
      add(main, at(y, m, 12), -1_099, "Sonora Music", "subscriptions");
      add(main, at(y, m, 2), -3_990, "Pulso Gym", "fitness");
      add(
        main,
        at(y, m, 28, 7),
        265_000 + (m % 12 === 5 || m % 12 === 11 ? 120_000 : 0),
        "Nómina Oleaje SL",
        "income",
        {
          rawDescription: "Transferencia nómina Oleaje SL",
        },
      );
      transfer(main, emergency, at(y, m, 29), 30_000, "Traspaso a Colchón");
      transfer(main, travel, at(y, m, 29, 13), 15_000, "Traspaso a Hucha viajes");
      transfer(main, loan, at(y, m, 10), 25_000, "Cuota préstamo coche");
      if (i % 2 === 0) transfer(main, cash, at(y, m, 15), 10_000, "Retirada cajero");
    };

    /** A few dollar card payments (online services billed in USD). */
    const seedDollars = (i: number, y: number, m: number) => {
      if (i % 3 === 1) {
        add(dollars, at(y, m, 14), -between(1_500, 6_000), "Pixelforge Online", "shopping", {
          currency: "USD",
          rawDescription: "Pixelforge Online, San Francisco Us, Tarj. :*6402",
        });
      }
      if (i === 0)
        add(dollars, at(y, m, 2), 150_000, null, null, {
          currency: "USD",
          rawDescription: "Ingreso inicial",
        });
    };

    /** `count` payments on random days up to `maxDay`, each from `merchants`. */
    const spendTimes = (
      count: number,
      o: {
        account: number;
        y: number;
        m: number;
        maxDay: number;
        hour: number;
        cents: [number, number];
        merchants: readonly string[];
        slug: string | null;
      },
    ) => {
      for (let k = 0; k < count; k++) {
        const merchant = o.merchants.length > 0 ? pick(o.merchants) : null;
        add(
          o.account,
          at(o.y, o.m, between(1, o.maxDay), o.hour),
          -between(...o.cents),
          merchant,
          o.slug,
          {
            rawDescription: merchant ? desc(merchant) : "Pago en efectivo",
          },
        );
      }
    };

    /** Groceries, eating out, coffee, transport, cash and dollar payments. */
    const seedEveryday = (i: number, y: number, m: number, days: number) => {
      for (let d = 1; d <= days; d += between(3, 5)) {
        add(
          main,
          at(y, m, d, 18),
          -between(2_800, 11_000),
          pick(["Mercado Sol", "SuperVerde", "Frutería Lumen"]),
          "groceries",
        );
      }
      const month = { account: main, y, m, maxDay: days };
      // This month eats out more than its budget, on days that have already happened.
      const thisMonth = i === thisMonthIndex;
      spendTimes(thisMonth ? 7 : between(2, 4), {
        ...month,
        maxDay: thisMonth ? Math.max(1, new Date(now).getUTCDate() - 1) : days,
        hour: 21,
        cents: [1_800, 6_500],
        merchants: ["Taberna Faro", "Sushi Marea", "La Brasa"],
        slug: "dining",
      });
      spendTimes(between(4, 8), {
        ...month,
        hour: 9,
        cents: [180, 420],
        merchants: ["Café Coral"],
        slug: "coffee",
      });
      spendTimes(between(2, 4), {
        ...month,
        hour: 8,
        cents: [1_200, 4_000],
        merchants: ["Metro Ligero", "Taxi Ámbar"],
        slug: "transport",
      });
      add(main, at(y, m, between(10, 20)), -between(4_500, 7_500), "Gasolinera Ruta", "fuel");
      spendTimes(rand() < 0.6 ? 1 : 0, {
        ...month,
        hour: 17,
        cents: [2_500, 14_000],
        merchants: ["Tienda Nácar", "Librería Atlas", "Hogar Duna"],
        slug: "shopping",
      });
      spendTimes(rand() < 0.3 ? 1 : 0, {
        ...month,
        hour: 12,
        cents: [1_500, 6_000],
        merchants: ["Farmacia Alba", "Farmacia Río", "Parafarmacia Lis"],
        slug: "pharmacy",
      });
      spendTimes(between(1, 3), {
        ...month,
        account: cash,
        hour: 11,
        cents: [500, 2_500],
        merchants: [],
        slug: null,
      });
      seedDollars(i, y, m);
    };

    const seedMonth = (i: number) => {
      const base = new Date(startMonth);
      const y = base.getUTCFullYear();
      const m = base.getUTCMonth() + i;
      const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      seedFixed(i, y, m);
      seedEveryday(i, y, m, days);
      if (i === tripMonth) seedTrip(y, m);
    };
    for (let i = 0; i < MONTHS; i++) seedMonth(i);

    // Three recent payments the categorizer was unsure about.
    for (const [daysAgo, merchant, cents] of [
      [2, "Bazar Kiri", -2_350],
      [4, "TPV Comercio 0921", -890],
      [6, "Bizum Recibido", 2_500],
    ] as const) {
      add(main, today - daysAgo * DAY_MS + 15 * 3_600_000, cents, merchant, null, {
        needsReview: true,
        confidence: 35,
      });
    }

    // ── Balances: opening balances, then running totals ─────────────────────
    const opening = new Map<number, number>([
      [main, 180_000],
      [emergency, 150_000],
      [travel, 40_000],
      [dollars, 0],
      [cash, 0], // set below
      [loan, -1_200_000],
      [broker, 0],
    ]);
    const finalBalance = new Map(opening);
    for (const t of txs)
      finalBalance.set(t.accountId, (finalBalance.get(t.accountId) ?? 0) + t.amountCents);
    // The cash wallet opens with whatever leaves it at €64 today (a low-balance
    // insight); the manual broker account holds a fixed value.
    const cashOpening = 6_400 - ((finalBalance.get(cash) ?? 0) - (opening.get(cash) ?? 0));
    opening.set(cash, cashOpening);
    finalBalance.set(cash, 6_400);
    finalBalance.set(broker, 1_240_000);

    for (let k = 0; k < txs.length; k += 500)
      await db.insert(transactions).values(txs.slice(k, k + 500));
    for (const [id, cents] of finalBalance)
      await db.update(accounts).set({ balanceCents: cents }).where(eq(accounts.id, id));

    // Daily snapshots for the last 180 days (today's comes from the pipeline below).
    const accRows = await db
      .select({ id: accounts.id, currency: accounts.currency, balanceCents: accounts.balanceCents })
      .from(accounts)
      .where(inArray(accounts.id, [...finalBalance.keys()]));
    const netByAccountDay = new Map<string, number>();
    for (const t of txs) {
      const k = `${t.accountId}:${startOfUtcDay((t.bookingDate as Date).getTime())}`;
      netByAccountDay.set(k, (netByAccountDay.get(k) ?? 0) + t.amountCents);
    }
    const snapshots = dailySnapshots(userId, accRows, netByAccountDay, today);
    for (let k = 0; k < snapshots.length; k += 500)
      await db.insert(balanceHistory).values(snapshots.slice(k, k + 500));

    // ── Budgets and goals ───────────────────────────────────────────────────
    const budgetRows = (
      [
        ["groceries", 45_000],
        ["dining", 15_000], // overspent this month
        ["transport", 9_000],
        ["shopping", 12_000],
        ["subscriptions", 4_000],
      ] as const
    ).flatMap(([slug, monthlyCents]) => {
      const categoryId = catId(slug);
      return categoryId === null ? [] : [{ userId, categoryId, monthlyCents }];
    });
    if (budgetRows.length > 0) await db.insert(budgets).values(budgetRows);
    await db.insert(goals).values([
      {
        userId,
        title: "Viaje a Japón",
        emoji: "🗾",
        targetCents: 300_000,
        savedCents: 255_000,
        deadline: new Date(today + 120 * DAY_MS),
      },
      {
        userId,
        title: "Entrada del piso",
        emoji: "🏠",
        targetCents: 2_500_000,
        savedCents: 640_000,
        deadline: new Date(today + 900 * DAY_MS),
      },
    ]);

    const invest = await seedInvestments(db, schema, { userId, today, rand });

    return {
      transactions: txs.length,
      accounts: accRows.length,
      snapshots: snapshots.length,
      investTransactions: invest.transactions,
      priceBars: invest.bars,
    };
  });

  await finishDerived(userId, stats);
}

/**
 * Recurring subscriptions, transfers and today's snapshot, through the same
 * pipeline step as an import. That step logs a failure instead of throwing,
 * so a failed step exits non-zero here, with the command that retries only
 * this step (the seed's own rows are already committed).
 */
async function finishDerived(
  userId: number,
  stats: {
    transactions: number;
    accounts: number;
    snapshots: number;
    investTransactions: number;
    priceBars: number;
  } | null,
) {
  const { refreshDerivedData } = await import("../src/lib/ingest/pipeline");
  const derived = await refreshDerivedData(userId, { newRows: true, source: "demo" });
  if (stats) {
    console.info(
      `✓ showcase: ${stats.transactions} transactions, ${stats.accounts} accounts, ${stats.snapshots} snapshots`,
    );
    console.info(
      `✓ investments: ${stats.investTransactions} ledger rows, ${stats.priceBars} price bars`,
    );
  }
  if (derived.failed.length > 0) {
    console.error(
      `✗ derived data failed: ${derived.failed.join(", ")}. Retry just that step with SEED_DERIVED_ONLY=1.`,
    );
    process.exit(1);
  }
  console.info(`✓ derived data: ${derived.recurring ?? 0} subscriptions detected`);
  console.info("  Trips are detected on read: open /travels.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
