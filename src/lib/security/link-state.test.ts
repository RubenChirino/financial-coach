import { describe, expect, it } from "vitest";
import { bindLinkState, LINK_STATE_COOKIE, linkStateMatches, newLinkState } from "./link-state";
import { callbackOrigin, isLoopbackHost } from "./origin";

function jar() {
  const m = new Map<string, { value: string; options: Record<string, unknown> }>();
  return {
    m,
    set: (name: string, value: string, options: Record<string, unknown>) =>
      void m.set(name, { value, options }),
    get: (name: string) => m.get(name),
  };
}

describe("bank-link state", () => {
  it("has 256 random bits and a provider prefix", () => {
    const s = newLinkState("tl");
    expect(s).toMatch(/^tl-[A-Za-z0-9_-]{43}$/);
    expect(newLinkState("tl")).not.toBe(s);
  });

  it("matches only in the browser that started the flow", () => {
    const mine = jar();
    const state = newLinkState("fc");
    bindLinkState(mine, state);
    expect(linkStateMatches(mine, state)).toBe(true);

    // Another browser (no cookie), another state, or nothing at all.
    expect(linkStateMatches(jar(), state)).toBe(false);
    expect(linkStateMatches(mine, newLinkState("fc"))).toBe(false);
    expect(linkStateMatches(mine, "")).toBe(false);
    expect(linkStateMatches(mine, undefined)).toBe(false);
  });

  it("stores only a digest, in a short-lived httpOnly Lax cookie", () => {
    const store = jar();
    const state = newLinkState("fc");
    bindLinkState(store, state);
    const c = store.m.get(LINK_STATE_COOKIE);
    expect(c?.value).not.toContain(state.slice(3));
    expect(c?.options).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 600 });
  });

  it("keeps a flow under way valid when another one starts", () => {
    const store = jar();
    const now = Date.parse("2026-12-06T12:00:00Z");
    const first = newLinkState("fc");
    const second = newLinkState("tl");
    bindLinkState(store, first, now);
    bindLinkState(store, second, now + 60_000);
    expect(linkStateMatches(store, first, now + 120_000)).toBe(true);
    expect(linkStateMatches(store, second, now + 120_000)).toBe(true);
  });

  it("expires each flow on its own and keeps only the newest few", () => {
    const store = jar();
    const now = Date.parse("2026-12-06T12:00:00Z");
    const old = newLinkState("fc");
    bindLinkState(store, old, now);
    const fresh = newLinkState("fc");
    bindLinkState(store, fresh, now + 9 * 60_000);
    expect(linkStateMatches(store, old, now + 11 * 60_000)).toBe(false);
    expect(linkStateMatches(store, fresh, now + 11 * 60_000)).toBe(true);

    const states = Array.from({ length: 6 }, () => newLinkState("tl"));
    for (const s of states) bindLinkState(store, s, now + 12 * 60_000);
    expect(linkStateMatches(store, states[0], now + 12 * 60_000)).toBe(false);
    expect(linkStateMatches(store, states[5], now + 12 * 60_000)).toBe(true);
    expect(store.m.get(LINK_STATE_COOKIE)?.value.split("~")).toHaveLength(5);
  });

  it("rejects a tampered cookie", () => {
    const store = jar();
    const state = newLinkState("fc");
    bindLinkState(store, state);
    store.m.set(LINK_STATE_COOKIE, { value: "AAAA", options: {} });
    expect(linkStateMatches(store, state)).toBe(false);
  });
});

describe("callback origin", () => {
  it("prefers the configured site URL and requires https for it", () => {
    expect(callbackOrigin({ siteUrl: "https://coach.example.com/x?y", host: "evil.test" })).toBe(
      "https://coach.example.com",
    );
    expect(() => callbackOrigin({ siteUrl: "http://coach.example.com" })).toThrow(/https/);
    expect(callbackOrigin({ siteUrl: "http://127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
  });

  it("uses http only for loopback hosts, https for anything else", () => {
    expect(callbackOrigin({ host: "127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
    expect(callbackOrigin({ host: "localhost:3000" })).toBe("http://localhost:3000");
    expect(callbackOrigin({ host: "[::1]:3000" })).toBe("http://[::1]:3000");
    expect(callbackOrigin({ host: "coach.example.com" })).toBe("https://coach.example.com");
    expect(isLoopbackHost("127.0.0.1.evil.test")).toBe(false);
  });

  it("rejects a missing or malformed host", () => {
    expect(() => callbackOrigin({ host: "" })).toThrow();
    expect(() => callbackOrigin({ host: "a b" })).toThrow();
    expect(() => callbackOrigin({ host: "evil.test/path" })).toThrow();
    expect(() => callbackOrigin({ host: "user@evil.test" })).toThrow();
  });
});
