import "server-only";

import { CryptoError, decryptField, FIELD } from "@/lib/crypto";

/**
 * A stored provider key, or null when it doesn't open with this data key: a
 * save that was running while the owner reset the person's PIN wrote it with
 * the old one. Nothing can read it any more, so it counts as not there and
 * they enter it again, which replaces it.
 */
export function readStoredCredentials(encrypted: string, dataKey: Buffer): string | null {
  try {
    return decryptField(encrypted, dataKey, FIELD.providerCredentials);
  } catch (err) {
    if (!(err instanceof CryptoError)) throw err;
    console.warn("stored provider credentials don't open with the current data key");
    return null;
  }
}
