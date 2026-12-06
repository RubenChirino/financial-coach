import { describe, expect, it } from "vitest";
import { bindLinkState, LINK_STATE_COOKIE, linkStateMatches, newLinkState } from "./link-state";
import { callbackOrigin, isLoopbackHost, siteHostMismatch } from "./origin";

function jar(initial?: Map<string, { value: string; options: Record<string, unknown> }>) {
  const m = new Map(initial);
  return {
    m,
    set: (name: string, value: string, options: Record<string, unknown>) =>
      void m.set(name, { value, options }),
    get: (name: string) => m.get(name),
    getAll: () => [...m].map(([name, c]) => ({ name, value: c.value })),
    delete: (name: string) => void m.delete(name),
  };
}

const flowCookies = (store: ReturnType<typeof jar>) =>
  [...store.m].filter(([name]) => name.startsWith(`${LINK_STATE_COOKIE}_`));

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
    const [[, c] = ["", undefined]] = flowCookies(store);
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
    expect(flowCookies(store)).toHaveLength(5);
  });

  it("keeps both flows when two start from the same cookies at the same time", () => {
    // Two tabs: each request sees the browser's cookies as they were before
    // either response, and the browser then applies both responses.
    const before = jar().m;
    const tabA = jar(before);
    const tabB = jar(before);
    const a = newLinkState("fc");
    const b = newLinkState("tl");
    bindLinkState(tabA, a);
    bindLinkState(tabB, b);
    const browser = jar(new Map([...tabA.m, ...tabB.m]));
    expect(linkStateMatches(browser, a)).toBe(true);
    expect(linkStateMatches(browser, b)).toBe(true);
  });

  it("rejects a tampered cookie", () => {
    const store = jar();
    const state = newLinkState("fc");
    bindLinkState(store, state);
    for (const [name] of flowCookies(store)) store.m.set(name, { value: "AAAA", options: {} });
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

describe("bank-link start host", () => {
  it("is fine on the site URL's host, a default port included, or without a site URL", () => {
    const siteUrl = "https://coach.example.com";
    expect(siteHostMismatch({ siteUrl, host: "coach.example.com" })).toBeNull();
    expect(siteHostMismatch({ siteUrl, host: "COACH.example.com:443" })).toBeNull();
    expect(siteHostMismatch({ siteUrl: undefined, host: "anything.example" })).toBeNull();
  });

  it("names the site URL when the link starts on another host", () => {
    const siteUrl = "https://coach.example.com";
    expect(siteHostMismatch({ siteUrl, host: "coach-git-main.vercel.app" })).toBe(siteUrl);
    expect(siteHostMismatch({ siteUrl, host: "coach.example.com:8443" })).toBe(siteUrl);
    expect(siteHostMismatch({ siteUrl: "http://localhost:3000", host: "127.0.0.1:3000" })).toBe(
      "http://localhost:3000",
    );
  });
});
