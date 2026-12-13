import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERSON_COOKIE, PERSON_HEADER } from "./constants";
import {
  guardPersonRequests,
  isSameOrigin,
  isStale,
  PERSON_ATTRIBUTE,
  signedInPerson,
  withPerson,
} from "./person-guard";

/**
 * The client half of "a page acts only for the person it was rendered for":
 * its requests name that person, and it reloads instead of acting once
 * someone else is signed in.
 */

const ORIGIN = "http://127.0.0.1:3000";

describe("who the page is for, and who is signed in", () => {
  it("reads the person cookie among others", () => {
    expect(signedInPerson(`a=1; ${PERSON_COOKIE}=7; b=2`)).toBe("7");
    expect(signedInPerson(`${PERSON_COOKIE}=12`)).toBe("12");
    expect(signedInPerson("a=1; fc_person_x=3")).toBeNull();
    expect(signedInPerson("")).toBeNull();
  });

  it("calls a page stale only when both are known and differ", () => {
    expect(isStale("3", "4")).toBe(true);
    expect(isStale("3", "3")).toBe(false);
    // A page about no one, or a browser that doesn't say: the server decides.
    expect(isStale(null, "4")).toBe(false);
    expect(isStale("3", null)).toBe(false);
  });

  it("names the person on this origin's requests only", () => {
    expect(isSameOrigin("/api/advisor/chat", ORIGIN)).toBe(true);
    expect(isSameOrigin(new URL("/settings", ORIGIN), ORIGIN)).toBe(true);
    expect(isSameOrigin("http://127.0.0.1:11434/api/chat", ORIGIN)).toBe(false);
    expect(isSameOrigin(new Request("https://example.com/x"), ORIGIN)).toBe(false);
  });

  it("adds the header and keeps the request's own", () => {
    const init = withPerson("/x", { method: "POST", headers: { "next-action": "a" } }, "3");
    const headers = new Headers(init.headers);
    expect(init.method).toBe("POST");
    expect(headers.get("next-action")).toBe("a");
    expect(headers.get(PERSON_HEADER)).toBe("3");

    const req = new Request(`${ORIGIN}/x`, { headers: { accept: "text/x-component" } });
    const fromRequest = new Headers(withPerson(req, undefined, "3").headers);
    expect(fromRequest.get("accept")).toBe("text/x-component");
    expect(fromRequest.get(PERSON_HEADER)).toBe("3");
  });
});

describe("the page's requests", () => {
  const sent: { url: string; person: string | null }[] = [];
  const browser = { cookie: "", rendered: "3" as string | null, assigned: [] as string[] };
  const realFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), person: new Headers(init?.headers).get(PERSON_HEADER) });
    return new Response("ok");
  });

  // One window for all: the wrapper is installed once per page.
  const win = {
    fetch: realFetch as typeof fetch,
    location: { origin: ORIGIN, assign: (url: string) => void browser.assigned.push(url) },
  };

  beforeEach(() => {
    sent.length = 0;
    browser.cookie = `${PERSON_COOKIE}=3`;
    browser.rendered = "3";
    browser.assigned = [];
    realFetch.mockClear();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", {
      get cookie() {
        return browser.cookie;
      },
      querySelector: (selector: string) =>
        selector === `[${PERSON_ATTRIBUTE}]` && browser.rendered !== null
          ? { getAttribute: () => browser.rendered }
          : null,
    });
    guardPersonRequests();
  });
  afterEach(() => vi.unstubAllGlobals());

  const pageFetch = (url: string) => (window.fetch as typeof fetch)(url, { method: "POST" });
  const settled = async (p: Promise<unknown>) =>
    Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 20))]);

  it("name the person the page was rendered for", async () => {
    await pageFetch("/settings");
    await pageFetch("http://127.0.0.1:11434/api/chat");
    expect(sent).toEqual([
      { url: "/settings", person: "3" },
      { url: "http://127.0.0.1:11434/api/chat", person: null },
    ]);
  });

  it("aren't sent once someone else signed in: the tab reloads", async () => {
    browser.cookie = `${PERSON_COOKIE}=4`;
    expect(await settled(pageFetch("/settings"))).toBe(false);
    expect(sent).toEqual([]);
    expect(browser.assigned).toEqual(["/lock"]);
  });

  it("don't hand the page an answer that arrives after someone else signed in", async () => {
    realFetch.mockImplementationOnce(async () => {
      browser.cookie = `${PERSON_COOKIE}=4`;
      return new Response("ok");
    });
    expect(await settled(pageFetch("/settings"))).toBe(false);
    expect(browser.assigned).toEqual(["/lock"]);
  });

  it("go out as they are on a page about no one", async () => {
    browser.rendered = null;
    browser.cookie = `${PERSON_COOKIE}=4`;
    await pageFetch("/lock");
    expect(sent).toEqual([{ url: "/lock", person: null }]);
    expect(browser.assigned).toEqual([]);
  });
});
