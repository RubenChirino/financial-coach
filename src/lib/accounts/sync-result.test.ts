import { describe, expect, it } from "vitest";
import { syncOutcome } from "./sync-result";

const ok = (inserted: number, failed = 0, accounts = 1) => ({
  ok: true as const,
  data: { inserted, failed, accounts },
});
const nothingLinked = ok(0, 0, 0);
const error = (code?: string) => ({ ok: false as const, error: code });

describe("syncOutcome", () => {
  it("adds up both providers when everything synced", () => {
    expect(syncOutcome([ok(2), ok(3)])).toEqual({ kind: "done", inserted: 5 });
  });

  it("doesn't count a provider with nothing linked as a failure", () => {
    expect(syncOutcome([nothingLinked, ok(0)])).toEqual({ kind: "done", inserted: 0 });
    expect(syncOutcome([ok(1), nothingLinked])).toEqual({ kind: "done", inserted: 1 });
  });

  it("counts missing keys as a failure when that provider has linked accounts", () => {
    expect(syncOutcome([ok(0), error("noTrueLayerCredentials")])).toEqual({
      kind: "partial",
      inserted: 0,
    });
  });

  it("is partial when one provider fails and the other has nothing new", () => {
    expect(syncOutcome([error(), ok(0)])).toEqual({ kind: "partial", inserted: 0 });
    expect(syncOutcome([error("GoCardless 500"), ok(4)])).toEqual({ kind: "partial", inserted: 4 });
  });

  it("is partial when one account inside a provider fails", () => {
    expect(syncOutcome([ok(0, 1, 2)])).toEqual({ kind: "partial", inserted: 0 });
  });

  it("fails when the only linked account failed", () => {
    expect(syncOutcome([ok(0, 1, 1), nothingLinked])).toEqual({ kind: "failed" });
  });

  it("fails when nothing synced", () => {
    expect(syncOutcome([error(), error("x")])).toEqual({ kind: "failed" });
  });

  it("tells having nothing to sync from a failure", () => {
    expect(syncOutcome([nothingLinked, nothingLinked])).toEqual({ kind: "nothing" });
    expect(syncOutcome([nothingLinked, error()])).toEqual({ kind: "failed" });
  });
});
