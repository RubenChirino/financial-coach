import { describe, expect, it } from "vitest";
import { syncOutcome } from "./sync-result";

const ok = (inserted: number, failed = 0) => ({ ok: true as const, data: { inserted, failed } });
const error = (code?: string) => ({ ok: false as const, error: code });

describe("syncOutcome", () => {
  it("adds up both providers when everything synced", () => {
    expect(syncOutcome([ok(2), ok(3)])).toEqual({ kind: "done", inserted: 5 });
  });

  it("doesn't count a provider that isn't connected as a failure", () => {
    expect(syncOutcome([error("noCredentials"), ok(0)])).toEqual({ kind: "done", inserted: 0 });
    expect(syncOutcome([ok(1), error("noTrueLayerCredentials")])).toEqual({
      kind: "done",
      inserted: 1,
    });
  });

  it("is partial when one provider fails and the other has nothing new", () => {
    expect(syncOutcome([error(), ok(0)])).toEqual({ kind: "partial", inserted: 0 });
    expect(syncOutcome([error("GoCardless 500"), ok(4)])).toEqual({ kind: "partial", inserted: 4 });
  });

  it("is partial when an account inside a provider fails", () => {
    expect(syncOutcome([ok(0, 1)])).toEqual({ kind: "partial", inserted: 0 });
  });

  it("fails when nothing synced", () => {
    expect(syncOutcome([error(), error("x")])).toEqual({ kind: "failed" });
    expect(syncOutcome([error("noCredentials"), error("noTrueLayerCredentials")])).toEqual({
      kind: "failed",
    });
  });
});
