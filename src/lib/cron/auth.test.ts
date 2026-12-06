import { afterEach, describe, expect, it, vi } from "vitest";

const testEnv = vi.hoisted(() => ({ CRON_SECRET: undefined as string | undefined }));
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

const { cronSecret, isCronAuthorized } = await import("./auth");

const GOOD = "0123456789abcdef0123456789abcdef0123456789abcdef";
const req = (auth?: string) =>
  new Request("https://example.test/api/cron/sync", {
    headers: auth === undefined ? {} : { authorization: auth },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("cron authorization", () => {
  it("is disabled without a secret", () => {
    testEnv.CRON_SECRET = undefined;
    expect(cronSecret()).toBeNull();
    expect(isCronAuthorized(req(`Bearer ${GOOD}`))).toBe(false);
  });

  it("treats a short secret as unset, with a warning that doesn't reveal it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    testEnv.CRON_SECRET = "short-secret";
    expect(cronSecret()).toBeNull();
    expect(isCronAuthorized(req("Bearer short-secret"))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("short-secret");
  });

  it("accepts only the exact bearer token", () => {
    testEnv.CRON_SECRET = GOOD;
    expect(cronSecret()).toBe(GOOD);
    expect(isCronAuthorized(req(`Bearer ${GOOD}`))).toBe(true);
    expect(isCronAuthorized(req(GOOD))).toBe(false);
    expect(isCronAuthorized(req(`Bearer ${GOOD}x`))).toBe(false);
    expect(isCronAuthorized(req(`bearer ${GOOD}`))).toBe(false);
    expect(isCronAuthorized(req(""))).toBe(false);
    expect(isCronAuthorized(req())).toBe(false);
  });
});
