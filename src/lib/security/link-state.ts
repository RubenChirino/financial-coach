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
 * - Each binding expires after 10 minutes, and several flows can be under way
 *   at once (see `bindLinkState`). A binding isn't removed on success: the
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

/** Flows one browser can have under way at once (GoCardless and TrueLayer, retries). */
const MAX_BINDINGS = 5;

interface Binding {
  digest: Buffer;
  /** Epoch seconds after which this flow's callback is refused. */
  expiresAt: number;
}

/** The cookie lists `<sha256 base64url>.<expiry epoch s>` entries, joined by "~". */
function readBindings(store: CookieReader, nowMs: number): Binding[] {
  const raw = store.get(LINK_STATE_COOKIE)?.value;
  if (!raw) return [];
  const nowS = Math.floor(nowMs / 1000);
  const out: Binding[] = [];
  for (const entry of raw.split("~")) {
    const m = /^([A-Za-z0-9_-]{43})\.(\d{1,12})$/.exec(entry);
    if (!m) continue;
    const expiresAt = Number(m[2]);
    if (expiresAt > nowS) out.push({ digest: Buffer.from(m[1] as string, "base64url"), expiresAt });
  }
  return out;
}

/**
 * Remember `state` in this browser. Each flow keeps its own binding until it
 * expires, so starting a second link (or a failed retry, or the other
 * provider) doesn't invalidate one already at the bank. At most
 * `MAX_BINDINGS` unexpired ones are kept, the newest. SameSite=Lax, because
 * the provider redirects back with a top-level GET from another site.
 */
export function bindLinkState(
  store: CookieWriter & CookieReader,
  state: string,
  nowMs: number = Date.now(),
): void {
  const bindings = [
    ...readBindings(store, nowMs),
    { digest: digest(state), expiresAt: Math.floor(nowMs / 1000) + LINK_STATE_TTL_S },
  ].slice(-MAX_BINDINGS);
  const value = bindings.map((b) => `${b.digest.toString("base64url")}.${b.expiresAt}`).join("~");
  store.set(LINK_STATE_COOKIE, value, {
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
  let found = false;
  // Compare against every entry, so the time taken doesn't say which one matched.
  for (const b of readBindings(store, nowMs)) {
    if (b.digest.length === expected.length && timingSafeEqual(b.digest, expected)) found = true;
  }
  return found;
}
