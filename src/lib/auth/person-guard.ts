import { PERSON_COOKIE, PERSON_HEADER } from "./constants";

/**
 * Keeps a tab from acting for someone it wasn't rendered for, on a local
 * install with several people. All tabs share one session cookie, so after
 * person B unlocks in one tab, a tab still showing person A would send B's
 * session with everything it asks.
 *
 *   - The page marks whom it was rendered for: `data-fc-person` on the app
 *     shell (and the choose-PIN form).
 *   - `guardPersonRequests` makes every same-origin request of the page say so
 *     (`PERSON_HEADER`): server actions, router fetches and API calls all go
 *     through `window.fetch`. The server refuses a request naming someone
 *     other than the session's person (`getUnlockedSession`), and the proxy a
 *     write that names no one.
 *   - Before and after each request it compares that person with who is
 *     signed in now (`PERSON_COOKIE`). When they differ, the tab loads the
 *     lock screen afresh, leaving all client state behind, instead of
 *     sending the request or handing its answer to the page.
 */

export const PERSON_ATTRIBUTE = "data-fc-person";

/** The person this page was rendered for; null on a page about no one. */
export function renderedPerson(root: ParentNode = document): string | null {
  return root.querySelector(`[${PERSON_ATTRIBUTE}]`)?.getAttribute(PERSON_ATTRIBUTE) ?? null;
}

/** Who this browser is signed in as (`PERSON_COOKIE`); null when it doesn't say. */
export function signedInPerson(cookie: string = document.cookie): string | null {
  for (const part of cookie.split(";")) {
    const at = part.indexOf("=");
    if (at > -1 && part.slice(0, at).trim() === PERSON_COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * True when the page was rendered for someone other than whoever is signed in
 * now. A browser that doesn't say (a session from before the person cookie,
 * or none at all) is not a reason to leave: the server still checks.
 */
export function isStale(rendered: string | null, current: string | null): boolean {
  return rendered !== null && current !== null && rendered !== current;
}

/** Whether `input` is a request to this origin; nothing is added to others. */
export function isSameOrigin(input: RequestInfo | URL, origin: string): boolean {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    return new URL(url, origin).origin === origin;
  } catch {
    return false;
  }
}

/** `init` with the header naming `person`, keeping a `Request`'s own headers. */
export function withPerson(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  person: string,
): RequestInit {
  const base = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const headers = new Headers(base);
  headers.set(PERSON_HEADER, person);
  return { ...init, headers };
}

/** Load the lock screen afresh; it sends whoever is signed in on to the app. */
export function leaveForLock(): void {
  window.location.assign("/lock");
}

/** True when this page belongs to someone else by now; then it is leaving. */
export function leaveIfStale(): boolean {
  if (!isStale(renderedPerson(), signedInPerson())) return false;
  leaveForLock();
  return true;
}

let guarded = false;

/**
 * Wrap `window.fetch` once for this page, as described above. Runs when the
 * shell's module loads, before hydration, so no request of the page goes
 * out without it.
 */
export function guardPersonRequests(): void {
  if (guarded || typeof window === "undefined") return;
  guarded = true;
  const send = window.fetch.bind(window);
  // Never settles: the page is being replaced, and its callers must not act
  // on an answer meant for someone else, or show an error for it.
  const leaving = () => new Promise<Response>(() => {});
  window.fetch = async (input, init) => {
    const person = renderedPerson();
    if (person === null || !isSameOrigin(input, window.location.origin)) return send(input, init);
    if (leaveIfStale()) return leaving();
    const response = await send(input, withPerson(input, init, person));
    if (leaveIfStale()) return leaving();
    return response;
  };
}
