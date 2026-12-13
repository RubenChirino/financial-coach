import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { providerCredentials } from "@/db/schema";
import { encryptWhileCurrent, type KeyHolder } from "@/lib/auth/key-guard";
import { decryptField, FIELD } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { TrueLayerCredentials } from "./client";

const PROVIDER = "truelayer";

interface StoredCreds {
  clientId: string;
  clientSecret: string;
  environment?: "sandbox" | "live";
}

/**
 * Load TrueLayer credentials for this user. Mirrors the GoCardless loader:
 * prefers the encrypted DB row, falls back to env vars for BYOK via `.env.local`.
 */
export async function loadTrueLayerCredentials(
  userId: number,
  encryptionKey: Buffer,
): Promise<TrueLayerCredentials | null> {
  const row = await db
    .select()
    .from(providerCredentials)
    .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, PROVIDER)))
    .limit(1);

  const stored = row[0];
  if (stored) {
    const raw = decryptField(stored.encryptedKey, encryptionKey, FIELD.providerCredentials);
    const parsed = JSON.parse(raw) as StoredCreds;
    if (parsed.clientId && parsed.clientSecret) {
      return {
        clientId: parsed.clientId,
        clientSecret: parsed.clientSecret,
        environment: parsed.environment ?? "sandbox",
      };
    }
  }

  const { TRUELAYER_CLIENT_ID, TRUELAYER_CLIENT_SECRET, TRUELAYER_ENVIRONMENT } = env();
  if (TRUELAYER_CLIENT_ID && TRUELAYER_CLIENT_SECRET) {
    return {
      clientId: TRUELAYER_CLIENT_ID,
      clientSecret: TRUELAYER_CLIENT_SECRET,
      environment: TRUELAYER_ENVIRONMENT,
    };
  }
  return null;
}

/** Refused (see `encryptWhileCurrent`) if a PIN reset replaced the key meanwhile. */
export async function saveTrueLayerCredentials(
  holder: KeyHolder,
  creds: TrueLayerCredentials,
): Promise<void> {
  const payload = JSON.stringify({
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    environment: creds.environment,
  } satisfies StoredCreds);
  const encryptedKey = encryptWhileCurrent(payload, holder, FIELD.providerCredentials);
  await db
    .insert(providerCredentials)
    .values({ userId: holder.userId, provider: PROVIDER, encryptedKey })
    .onConflictDoUpdate({
      target: [providerCredentials.userId, providerCredentials.provider],
      set: { encryptedKey, updatedAt: new Date() },
    });
}

export async function deleteTrueLayerCredentials(userId: number): Promise<void> {
  await db
    .delete(providerCredentials)
    .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, PROVIDER)));
}
