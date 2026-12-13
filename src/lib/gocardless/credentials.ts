import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { providerCredentials } from "@/db/schema";
import { encryptWhileCurrent, type KeyHolder } from "@/lib/auth/key-guard";
import { decryptField, FIELD } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { GoCardlessCredentials } from "./client";

const PROVIDER = "gocardless";

interface StoredCreds {
  secretId: string;
  secretKey: string;
}

/**
 * Loads GoCardless credentials for this user. Prefers the encrypted DB row
 * (set interactively via Settings). Falls back to env vars for the "bring
 * your own key via .env.local" flow documented in docs/bank-setup.md.
 */
export async function loadGoCardlessCredentials(
  userId: number,
  encryptionKey: Buffer,
): Promise<GoCardlessCredentials | null> {
  const row = await db
    .select()
    .from(providerCredentials)
    .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, PROVIDER)))
    .limit(1);

  const stored = row[0];
  if (stored) {
    const raw = decryptField(stored.encryptedKey, encryptionKey, FIELD.providerCredentials);
    const parsed = JSON.parse(raw) as StoredCreds;
    if (parsed.secretId && parsed.secretKey) {
      return { secretId: parsed.secretId, secretKey: parsed.secretKey };
    }
  }

  const { GOCARDLESS_SECRET_ID, GOCARDLESS_SECRET_KEY } = env();
  if (GOCARDLESS_SECRET_ID && GOCARDLESS_SECRET_KEY) {
    return { secretId: GOCARDLESS_SECRET_ID, secretKey: GOCARDLESS_SECRET_KEY };
  }
  return null;
}

/** Refused (see `encryptWhileCurrent`) if a PIN reset replaced the key meanwhile. */
export async function saveGoCardlessCredentials(
  holder: KeyHolder,
  creds: GoCardlessCredentials,
): Promise<void> {
  const payload = JSON.stringify({ secretId: creds.secretId, secretKey: creds.secretKey });
  const encryptedKey = encryptWhileCurrent(payload, holder, FIELD.providerCredentials);
  await db
    .insert(providerCredentials)
    .values({ userId: holder.userId, provider: PROVIDER, encryptedKey })
    .onConflictDoUpdate({
      target: [providerCredentials.userId, providerCredentials.provider],
      set: { encryptedKey, updatedAt: new Date() },
    });
}

export async function deleteGoCardlessCredentials(userId: number): Promise<void> {
  await db
    .delete(providerCredentials)
    .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, PROVIDER)));
}
