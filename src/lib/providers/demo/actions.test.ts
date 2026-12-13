import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {} }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({
    userId: 1,
    isGuest: false,
    encryptionKey: Buffer.alloc(32),
  }),
}));
const seed = vi.hoisted(() => vi.fn());
vi.mock("./seed", () => ({
  DEMO_BANK_KEYS: ["bank"],
  seedDemoBank: seed,
  wipeAllDemoData: vi.fn(),
}));

const { seedDemoBankAction } = await import("./actions");
const bank = "bank" as Parameters<typeof seedDemoBankAction>[0];

describe("seedDemoBankAction", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  beforeEach(() => warn.mockClear());

  it("answers as signed out, without a warning, when the person was removed meanwhile", async () => {
    seed.mockRejectedValueOnce(
      new Error("Failed query", {
        cause: new Error("SQLITE_CONSTRAINT: no such user: requisitions.user_id"),
      }),
    );
    expect(await seedDemoBankAction(bank)).toEqual({ ok: false, error: "unauthenticated" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns and names any other failure", async () => {
    seed.mockRejectedValueOnce(new Error("disk full"));
    expect(await seedDemoBankAction(bank)).toEqual({ ok: false, error: "disk full" });
    expect(warn).toHaveBeenCalledOnce();
  });
});
