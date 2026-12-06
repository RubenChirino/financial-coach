import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/** Shorter secrets are treated as not set: a cron secret must not be guessable. */
export const MIN_CRON_SECRET_LENGTH = 32;

let warned = false;

/**
 * The configured `CRON_SECRET`, or null when the cron surface is disabled:
 * unset, or shorter than 32 characters (then with a one-time warning; it
 * doesn't stop the server). Generate one with `openssl rand -hex 32`.
 */
export function cronSecret(): string | null {
  const secret = env().CRON_SECRET;
  if (!secret) return null;
  if (secret.length < MIN_CRON_SECRET_LENGTH) {
    if (!warned) {
      warned = true;
      console.warn(
        `[security] CRON_SECRET is shorter than ${MIN_CRON_SECRET_LENGTH} characters; ` +
          "the /api/cron endpoints stay disabled until it is replaced (openssl rand -hex 32).",
      );
    }
    return null;
  }
  return secret;
}

/**
 * Authorize a scheduled request. Vercel Cron sends the project's `CRON_SECRET`
 * as `Authorization: Bearer <secret>`. We accept only an exact match. When no
 * usable secret is configured the cron surface is disabled (the caller
 * returns 503 before reaching here).
 *
 * The comparison is constant-time: `===` on strings bails at the first
 * differing byte, which leaks the secret's prefix to an attacker who can time
 * enough requests against these unauthenticated endpoints. Hashing both sides
 * first keeps the compared buffers the same length regardless of what the
 * caller sent, so `timingSafeEqual` can't throw on a length mismatch either.
 */
export function isCronAuthorized(req: Request): boolean {
  const secret = cronSecret();
  if (!secret) return false;
  const presented = req.headers.get("authorization") ?? "";
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(presented), digest(`Bearer ${secret}`));
}
