import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/investments/config", () => ({ investEnabled: () => true }));

// One security held through two listings: an old one-unit lot as AAA and a
// newer ten-unit lot as BBB. The portfolio shows it as BBB, the bigger one.
const ledger = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/investments/ledger", () => ({
  loadLedger: async () => {
    if (ledger.fail) throw new Error("no such table: invest_transactions");
    return {
      listings: new Map([
        [11, { name: "Acme Corp", symbol: "AAA" }],
        [12, { name: "Acme Corp", symbol: "BBB" }],
      ]),
    };
  },
  toLedgerTxns: () => [],
}));
vi.mock("@/lib/investments/lots", () => ({
  buildLots: () => ({
    open: [
      { securityId: 7, ownership: "sole", listingId: 11, unitsE8: 1e8 },
      { securityId: 7, ownership: "sole", listingId: 12, unitsE8: 10e8 },
    ],
  }),
}));

const { goals, users } = await import("@/db/schema");
const { searchCommands } = await import("./search");

beforeAll(async () => {
  await fixture.db.insert(users).values({ id: 1, encryptionSalt: "s1" });
  await fixture.db.insert(goals).values({ userId: 1, title: "Acme goal", targetCents: 100_000 });
});

describe("searchCommands holdings", () => {
  it("labels a holding by the listing the portfolio shows, and finds it by any symbol", async () => {
    for (const q of ["BBB", "AAA", "acme"]) {
      const { holdings } = await searchCommands(1, q, "en");
      expect(holdings, q).toEqual([
        expect.objectContaining({ label: "Acme Corp", hint: "BBB", id: "holding:7:sole" }),
      ]);
    }
  });

  it("keeps the other results when Investments can't be read", async () => {
    ledger.fail = true;
    try {
      const r = await searchCommands(1, "acme", "en");
      expect(r.holdings).toEqual([]);
      // The other groups still answer.
      expect(r.goals.map((g) => g.label)).toEqual(["Acme goal"]);
    } finally {
      ledger.fail = false;
    }
  });
});
