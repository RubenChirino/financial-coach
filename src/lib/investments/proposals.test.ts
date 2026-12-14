import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
vi.mock("@/lib/investments/universe", () => ({ ensureUniverse: async () => {} }));

const schema = await import("@/db/schema");
const {
  checkProposals,
  collectProposals,
  confirmProposal,
  listProposals,
  rejectProposal,
  storeProposals,
} = await import("./proposals");
type MarketDataProvider = import("./providers/market-data").MarketDataProvider;
type SymbolMatch = import("./providers/market-data").SymbolMatch;

const MATCHES: SymbolMatch[] = [
  {
    symbol: "SMLC.XETRA",
    code: "SMLC",
    exchange: "XETRA",
    name: "Test World Small Cap UCITS ETF",
    type: "ETF",
    country: "Germany",
    currency: "EUR",
    isin: null,
  },
  {
    symbol: "ACME.AS",
    code: "ACME",
    exchange: "AS",
    name: "Acme NV",
    type: "Common Stock",
    country: "Netherlands",
    currency: "EUR",
    isin: null,
  },
  {
    symbol: "LEV3.XETRA",
    code: "LEV3",
    exchange: "XETRA",
    name: "Test 3x Leveraged Daily ETP",
    type: "ETF",
    country: "Germany",
    currency: "EUR",
    isin: null,
  },
];

const provider = {
  id: "fake",
  search: async (q: string) => MATCHES.filter((m) => m.code === q),
} as unknown as MarketDataProvider;

// A checksum-valid ISIN (Apple's, public) for the confirmation step.
const VALID_ISIN = "US0378331005";

beforeAll(async () => {
  await fixture.db.insert(schema.users).values([
    { id: 1, encryptionSalt: "salt-1" },
    { id: 2, encryptionSalt: "salt-2" },
  ]);
});

describe("AI-proposed instruments", () => {
  it("keeps valid, unknown symbols from the answers, at most three", () => {
    const known = new Set(["WRLD.XETRA"]);
    const got = collectProposals(
      [
        {
          tier: "moderate",
          answer: {
            proposals: [
              { symbol: "wrld.xetra", reason: "known" },
              { symbol: "not a symbol", reason: "bad" },
              { symbol: "smlc.xetra", reason: "Small caps add breadth." },
            ],
          },
        },
        {
          tier: "aggressive",
          answer: {
            proposals: [
              { symbol: "SMLC.XETRA", reason: "again" },
              { symbol: "A.AS" },
              { symbol: "B.AS" },
              { symbol: "C.AS" },
            ],
          },
        },
        { tier: "conservative", answer: "not json" },
      ],
      known,
    );
    expect(got).toEqual([
      { symbol: "SMLC.XETRA", tier: "moderate", reason: "Small caps add breadth." },
      { symbol: "A.AS", tier: "aggressive", reason: "" },
      { symbol: "B.AS", tier: "aggressive", reason: "" },
    ]);
  });

  it("stores checked symbols as unconfirmed candidates and lists them for the user", async () => {
    const now = Date.parse("2026-11-20T10:00:00Z");
    const checked = await checkProposals(
      [
        { symbol: "SMLC.XETRA", tier: "aggressive", reason: "Small caps add breadth." },
        { symbol: "ACME.AS", tier: "aggressive", reason: "A quality compounder." },
        { symbol: "LEV3.XETRA", tier: "aggressive", reason: "never" },
        { symbol: "NOPE.AS", tier: "aggressive", reason: "the provider doesn't know it" },
      ],
      provider,
    );
    expect(checked.map((p) => p.symbol)).toEqual(["SMLC.XETRA", "ACME.AS"]);
    // Checking stores nothing.
    expect(await listProposals(1)).toEqual([]);
    expect(await fixture.db.select().from(schema.investListings)).toEqual([]);
    expect(await storeProposals(1, checked, now)).toBe(2);
    const listed = await listProposals(1);
    expect(listed.map((p) => [p.symbol, p.needsUcits])).toEqual([
      ["SMLC.XETRA", true],
      ["ACME.AS", false],
    ]);
    const [listing] = await fixture.db
      .select()
      .from(schema.investListings)
      .where(eq(schema.investListings.symbol, "SMLC.XETRA"));
    expect(listing).toMatchObject({ status: "candidate", statusReason: "needs_confirmation" });
    // Another user sees none of them.
    expect(await listProposals(2)).toEqual([]);
    // Without a provider nothing can be checked, so nothing is stored.
    expect(await checkProposals([{ symbol: "X.AS", tier: "moderate", reason: "" }], null)).toEqual(
      [],
    );
  });

  it("confirms with a valid ISIN and the UCITS check, or rejects for good", async () => {
    const [fund, stock] = await listProposals(1);
    await expect(
      confirmProposal(1, { listingId: fund!.listingId, isin: "XX0000000000", ucits: true }),
    ).rejects.toMatchObject({ code: "invalid_isin" });
    await expect(
      confirmProposal(1, { listingId: fund!.listingId, isin: VALID_ISIN, ucits: false }),
    ).rejects.toMatchObject({ code: "ucits_required" });
    await expect(
      confirmProposal(2, { listingId: fund!.listingId, isin: VALID_ISIN, ucits: true }),
    ).rejects.toMatchObject({ code: "proposal_not_found" });

    await confirmProposal(1, { listingId: fund!.listingId, isin: VALID_ISIN, ucits: true });
    const [row] = await fixture.db
      .select({
        status: schema.investListings.status,
        isin: schema.investSecurities.isin,
        isUcits: schema.investSecurities.isUcits,
        confirmedAt: schema.investSecurities.confirmedAt,
      })
      .from(schema.investListings)
      .innerJoin(
        schema.investSecurities,
        eq(schema.investListings.securityId, schema.investSecurities.id),
      )
      .where(eq(schema.investListings.id, fund!.listingId));
    expect(row).toMatchObject({ status: "active", isin: VALID_ISIN, isUcits: true });
    expect(row?.confirmedAt).not.toBeNull();

    await rejectProposal(1, stock!.listingId);
    expect(await listProposals(1)).toEqual([]);
    const types = (
      await fixture.db
        .select({ type: schema.investJournal.type })
        .from(schema.investJournal)
        .where(eq(schema.investJournal.userId, 1))
    ).map((r) => r.type);
    expect(types).toEqual(
      expect.arrayContaining(["security_proposed", "security_confirmed", "security_rejected"]),
    );
  });
});
