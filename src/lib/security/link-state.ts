import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * OAuth `state` / redirect reference for the bank-link flows (GoCardless,
 * TrueLayer).
 *
 * - 256 random bits (base64url), so it can't be guessed.
 * - Bound to the browser that started the flow: an httpOnly cookie holds its
 *   SHA-256, and the callback is accepted only when the cookie matches. A link
 *   with someone else's state (login CSRF / account injection) fails, because
 *   the attacker can't set that cookie in the victim's browser.
 * - The cookie expires after 10 minutes. It isn't deleted on success: the
 *   callback runs while a page renders, where cookies can't be changed, and a
 *   reload of the callback page must keep working. TrueLayer finalization is
 *   single-use on its own (see `finalizeTrueLayerLinkAction`).
 */

export const LINK_STATE_COOKIE = "fc_link_state";
const LINK_STATE_TTL_S = 10 * 60;

export function newLinkState(prefix: "fc" | "tl"): string {
  return `${prefix}-${randomBytes(32).toString("base64url")}`;
}

function digest(state: string): Buffer {
  return createHash("sha256").update(state, "utf8").digest();
}

interface CookieWriter {
  set(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      sameSite: "lax";
      secure: boolean;
      maxAge: number;
      path: string;
    },
  ): unknown;
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/**
 * Remember `state` in this browser. SameSite=Lax, because the provider
 * redirects back with a top-level GET from another site.
 */
export function bindLinkState(store: CookieWriter, state: string): void {
  store.set(LINK_STATE_COOKIE, digest(state).toString("base64url"), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: LINK_STATE_TTL_S,
    path: "/",
  });
}

/** True only when this browser started the flow that produced `state`. */
export function linkStateMatches(store: CookieReader, state: string | undefined | null): boolean {
  if (!state) return false;
  const stored = store.get(LINK_STATE_COOKIE)?.value;
  if (!stored) return false;
  const expected = digest(state);
  const actual = Buffer.from(stored, "base64url");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
