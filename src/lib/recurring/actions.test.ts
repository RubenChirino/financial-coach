import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: async () => ({ userId: 1, isGuest: false }),
}));
const detect = vi.hoisted(() => vi.fn(async () => []));
vi.mock("./detect", () => ({ detectRecurringSubscriptions: detect }));

const { runRecurringDetectionAction } = await import("./actions");

describe("runRecurringDetectionAction", () => {
  it("rebuilds the series it is given", async () => {
    expect(await runRecurringDetectionAction({ rebuild: ["-cloudbox", "-teabox"] })).toEqual({
      ok: true,
      detected: 0,
    });
    expect(detect).toHaveBeenLastCalledWith({
      userId: 1,
      rebuild: new Set(["-cloudbox", "-teabox"]),
    });
  });

  it("rebuilds every kept series rather than drop keys past the limit", async () => {
    const many = Array.from({ length: 10_001 }, (_, i) => `-m${i}`);
    expect((await runRecurringDetectionAction({ rebuild: many })).ok).toBe(true);
    expect(detect).toHaveBeenLastCalledWith({ userId: 1, rebuild: "kept" });
  });

  it("answers as signed out when the person was removed meanwhile, and throws anything else", async () => {
    detect.mockRejectedValueOnce(
      new Error("Failed query", {
        cause: new Error("SQLITE_CONSTRAINT: no such user: recurring_subscriptions.user_id"),
      }),
    );
    expect(await runRecurringDetectionAction()).toEqual({ ok: false, error: "unauthenticated" });
    detect.mockRejectedValueOnce(new Error("disk full"));
    await expect(runRecurringDetectionAction()).rejects.toThrow("disk full");
  });
});
