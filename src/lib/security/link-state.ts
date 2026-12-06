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
 * - Each flow has its own cookie, which expires after 10 minutes, so several
 *   flows can be under way at once, even when they start at the same moment
 *   (see `bindLinkState`). A binding isn't removed on success: the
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
  /** Present on Next's cookie store; used only to cap how many flows are kept. */
  getAll?(): { name: string; value: string }[];
  delete?(name: string): unknown;
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/** Flows one browser can have under way at once (GoCardless and TrueLayer, retries). */
const MAX_BINDINGS = 5;

/**
 * One cookie per flow, named after the start of its state's digest, holding
 * `<sha256 base64url>.<expiry epoch s>`. Separate cookies, not one list:
 * two flows started at the same moment both read the cookies as they were,
 * and with a single list the later response would overwrite the other's
 * binding.
 */
function cookieName(d: Buffer): string {
  return `${LINK_STATE_COOKIE}_${d.subarray(0, 9).toString("base64url")}`;
}

/** The expiry of a cookie value, or null when it isn't one of ours. */
function parseBinding(value: string): { digest: Buffer; expiresAt: number } | null {
  const m = /^([A-Za-z0-9_-]{43})\.(\d{1,12})$/.exec(value);
  return m ? { digest: Buffer.from(m[1] as string, "base64url"), expiresAt: Number(m[2]) } : null;
}

/**
 * Remember `state` in this browser, in a cookie of its own, so starting a
 * second link (or a failed retry, or the other provider) never invalidates
 * one already at the bank. Older flows beyond `MAX_BINDINGS` are dropped
 * when the store can list its cookies. SameSite=Lax, because the provider
 * redirects back with a top-level GET from another site.
 */
export function bindLinkState(
  store: CookieWriter & CookieReader,
  state: string,
  nowMs: number = Date.now(),
): void {
  const d = digest(state);
  const expiresAt = Math.floor(nowMs / 1000) + LINK_STATE_TTL_S;
  if (store.getAll && store.delete) {
    const older = store
      .getAll()
      .filter((c) => c.name.startsWith(`${LINK_STATE_COOKIE}_`))
      .map((c) => ({ name: c.name, expiresAt: parseBinding(c.value)?.expiresAt ?? 0 }))
      .sort((x, y) => x.expiresAt - y.expiresAt);
    for (const c of older.slice(0, Math.max(0, older.length - (MAX_BINDINGS - 1)))) {
      store.delete(c.name);
    }
  }
  store.set(cookieName(d), `${d.toString("base64url")}.${expiresAt}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: LINK_STATE_TTL_S,
    path: "/",
  });
}

/** True only when this browser started the flow that produced `state`, and it hasn't expired. */
export function linkStateMatches(
  store: CookieReader,
  state: string | undefined | null,
  nowMs: number = Date.now(),
): boolean {
  if (!state) return false;
  const expected = digest(state);
  const raw = store.get(cookieName(expected))?.value;
  const binding = raw ? parseBinding(raw) : null;
  if (!binding || binding.expiresAt <= Math.floor(nowMs / 1000)) return false;
  return timingSafeEqual(binding.digest, expected);
}
