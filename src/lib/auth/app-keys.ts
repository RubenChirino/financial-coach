import "server-only";

import { deriveAppSubkey } from "@/lib/crypto";
import { env } from "@/lib/env";

/**
 * Keys derived from APP_SECRET, one per purpose (see `deriveAppSubkey`).
 *
 * Rotation: set the new value as APP_SECRET and the old one as
 * APP_SECRET_PREVIOUS. Readers try the current secret first and then the
 * previous one; whatever they could only open with the previous secret is
 * re-wrapped or re-hashed under the current one. The runbook is in
 * docs/pqc-readiness.md.
 */

export type AppKeyPurpose = "pin-pepper" | "backup";

/** APP_SECRET, then APP_SECRET_PREVIOUS when set. */
export function appSecrets(): string[] {
  const { APP_SECRET, APP_SECRET_PREVIOUS } = env();
  return APP_SECRET_PREVIOUS ? [APP_SECRET, APP_SECRET_PREVIOUS] : [APP_SECRET];
}

const cache = new Map<string, Buffer>();

function subkey(secret: string, purpose: AppKeyPurpose): Buffer {
  const id = `${purpose}\u0000${secret}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const key = deriveAppSubkey(secret, purpose);
  cache.set(id, key);
  return key;
}

/** The subkey for `purpose` under each secret: current first, then previous. */
export function appSubkeys(purpose: AppKeyPurpose): Buffer[] {
  return appSecrets().map((secret) => subkey(secret, purpose));
}

/** The subkey for `purpose` under the current APP_SECRET. */
export function currentAppSubkey(purpose: AppKeyPurpose): Buffer {
  return appSubkeys(purpose)[0] as Buffer;
}
