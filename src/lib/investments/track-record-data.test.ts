import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/env", () => ({ env: () => ({ AUTH_MODE: "local" }) }));

const schema = await import("@/db/schema");
const { getTrackRecord } = await import("./track-record-data");
const { loadCalibration } = await import("./analysis/calibration-data");
const { addDays } = await import("./exchanges");

const START = "2026-01-05";
const NOW = Date.parse("2026-04-30T22:00:00Z");
const ids: number[] = [];

/** Four made-up funds that grow 0, 1, 2 and 3 thousandths a day. */
async function seedFunds() {
  for (let k = 0; k < 4; k++) {
    const [sec] = await fixture.db
      .insert(schema.investSecurities)
      .values({ name: `Fund ${k}`, vehicle: "etf", sleeve: "core_equity", metadataSource: "seed" })
      .returning();
    const [listing] = await fixture.db
      .insert(schema.investListings)
      .values({
        symbol: `F${k}.XETRA`,
        securityId: sec!.id,
        exchange: "XETRA",
        quoteCurrency: "EUR",
        timezone: "Europe/Berlin",
        status: "active",
      })
      .returning();
    ids.push(listing!.id);
    await fixture.db.insert(schema.investPriceBars).values(
      Array.from({ length: 100 }, (_, i) => ({
        listingId: listing!.id,
        day: addDays(START, i),
        close: 100 * (1 + k / 1_000) ** i,
      })),
    );
  }
}

const MODEL = { provider: "anthropic", model: "claude-opus-5-5" } as const;

async function insertRun(
  userId: number,
  day: string,
  output: unknown,
  inputs: unknown = {},
  more: Partial<typeof schema.investAnalyses.$inferInsert> = {},
) {
  const [row] = await fixture.db
    .insert(schema.investAnalyses)
    .values({
      userId,
      kind: "full",
      trigger: "manual",
      status: "ok",
      ...MODEL,
      startedAt: new Date(`${day}T22:30:00Z`),
      baselineJson: JSON.stringify({
        moderate: { lines: [{ listingId: ids[0], weightBps: 10_000 }] },
      }),
      outputJson: typeof output === "string" ? output : JSON.stringify(output),
      inputsJson: JSON.stringify(inputs),
      ...more,
    })
    .returning();
  return row!.id;
}

beforeAll(async () => {
  await seedFunds();
  for (const id of [1, 2, 3, 4, 5]) {
    await fixture.db.insert(schema.users).values({ id, encryptionSalt: `salt-${id}` });
  }
});

describe("track record attribution", () => {
  it("splits the result into baseline, optimizer, AI and keeping the plan", async () => {
    const first = await insertRun(1, addDays(START, 10), { moderate: { origin: "llm" } });
    const calibration = { factor: 1, measured: false, horizons: [] };
    const steps = { code: [[ids[1], 10_000]], final: [[ids[2], 10_000]] };
    await insertRun(
      1,
      addDays(START, 20),
      { moderate: { plans: steps }, research: {} },
      { calibration },
    );
    // The plan shown is still the first run's: the second only reconfirmed it.
    await fixture.db.insert(schema.investRecommendations).values({
      userId: 1,
      analysisId: first,
      tier: "moderate",
      listingId: ids[3]!,
      origin: "llm",
      sleeve: "core_equity",
      weightBps: 10_000,
      targetCents: 0,
      orderCents: 0,
      orderUnitsE8: 0,
      currency: "EUR",
      status: "active",
      createdAt: new Date(`${addDays(START, 10)}T22:30:00Z`),
    });
    const view = await getTrackRecord(1, NOW);
    const own = view.tiers.find((t) => t.tier === "moderate")!;
    // 79 days from the 21st to the last bar; the first run recorded no steps.
    const grown = (k: number) => (1 + k / 1_000) ** 79 - 1;
    expect(own.attribution!.startDay).toBe(addDays(START, 20));
    expect(own.attribution!.baseline).toBeCloseTo(0);
    expect(own.attribution!.optimizer).toBeCloseTo(grown(1));
    expect(own.attribution!.ai).toBeCloseTo(grown(2) - grown(1));
    expect(own.attribution!.patience).toBeCloseTo(grown(3) - grown(2));
    expect(view.tiers.find((t) => t.tier === "aggressive")!.attribution).toBeNull();
    expect(view.calibration).toEqual(calibration);
  });

  it("has none for runs from before the steps were recorded, or unreadable ones", async () => {
    await insertRun(2, addDays(START, 5), "{not json");
    await insertRun(2, addDays(START, 6), { moderate: { plans: { final: "x" } } });
    const view = await getTrackRecord(2, NOW);
    expect(view.tiers.every((t) => t.attribution === null)).toBe(true);
    expect(view.calibration).toBeNull();
  });
});

describe("the days a plan earns", () => {
  const moderate = async (user: number) =>
    (await getTrackRecord(user, NOW)).tiers.find((t) => t.tier === "moderate")!;
  const show = (userId: number, analysisId: number, day: string) =>
    fixture.db.insert(schema.investRecommendations).values({
      userId,
      analysisId,
      tier: "moderate",
      listingId: ids[3]!,
      origin: "llm",
      sleeve: "core_equity",
      weightBps: 10_000,
      targetCents: 0,
      orderCents: 0,
      orderUnitsE8: 0,
      currency: "EUR",
      status: "active",
      createdAt: new Date(`${day}T23:58:00Z`),
    });
  const plans = (final: unknown[]) => ({
    moderate: { plans: { code: [[ids[1], 10_000]], final } },
  });

  it("start when its run ends, on the next day if it crossed midnight", async () => {
    const day = addDays(START, 20);
    const run = await insertRun(
      4,
      day,
      plans([[ids[2], 10_000]]),
      {},
      {
        startedAt: new Date(`${day}T23:58:00Z`),
        finishedAt: new Date(`${addDays(day, 1)}T00:12:00Z`),
      },
    );
    await show(4, run, day);
    const own = await moderate(4);
    expect(own.attribution!.startDay).toBe(addDays(day, 1));
    // 78 days are left, not 79, for every step alike.
    expect(own.attribution!.optimizer).toBeCloseTo(1.001 ** 78 - 1);
    expect(own.recommended!.startDay).toBe(addDays(day, 1));
    expect(own.lines[0]!.day).toBe(addDays(day, 1));
  });

  it("earn nothing while the plan is all in cash", async () => {
    const run = await insertRun(5, addDays(START, 20), plans([[ids[2], 10_000]]));
    await show(5, run, addDays(START, 20));
    await insertRun(5, addDays(START, 30), plans([]));
    const own = await moderate(5);
    const { baseline, optimizer, ai } = own.attribution!;
    // Ten days of the fund, then cash to the end.
    expect(baseline + optimizer + ai).toBeCloseTo(1.002 ** 10 - 1);
  });
});

describe("loadCalibration", () => {
  it("reads one run a week, from the user's own finished runs", async () => {
    const opinion = { view: 1, confidence: 0.5 };
    const research = { "F3.XETRA": opinion, "GONE.XETRA": opinion };
    // Daily runs for two weeks, then one that broke.
    for (let i = 0; i < 14; i++) await insertRun(3, addDays("2023-01-02", i), { research });
    await insertRun(3, "2023-02-10", "{not json");
    const universe = Array.from({ length: 6 }, (_, i) => ({
      listingId: i + 1,
      securityId: i + 1,
      symbol: `F${i}.XETRA`,
      vehicle: "stock" as const,
      sleeve: "satellite" as const,
    }));
    const series = new Map(
      universe.map((u) => [
        u.listingId,
        Array.from({ length: 400 }, (_, i) => ({
          day: addDays("2023-01-01", i),
          value: 100 * (1 + u.listingId / 10_000) ** i,
        })),
      ]),
    );
    const now = Date.parse("2024-01-15T12:00:00Z");
    const c = await loadCalibration(3, MODEL, { universe, series, today: "2024-01-15" }, now);
    expect(c).toMatchObject({ factor: 1, measured: false });
    // The 14 runs are one opinion: the same instrument over overlapping months.
    expect(c.horizons).toEqual([
      expect.objectContaining({ months: 3, views: 1, hits: 1, fromDay: "2023-01-02" }),
      expect.objectContaining({ months: 6, views: 1, hits: 1, fromDay: "2023-01-02" }),
    ]);
    const other = await loadCalibration(1, MODEL, { universe, series, today: "2024-01-15" }, now);
    expect(other.horizons.every((h) => h.views === 0)).toBe(true);
    // A model the user has just switched to starts without the last one's record.
    const fresh = { provider: "openai", model: "gpt-5" } as const;
    const switched = await loadCalibration(
      3,
      fresh,
      { universe, series, today: "2024-01-15" },
      now,
    );
    expect(switched).toMatchObject({ factor: 1, measured: false });
    expect(switched.horizons.every((h) => h.views === 0)).toBe(true);
  });
});
