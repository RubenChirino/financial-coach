import "server-only";

import { and, eq, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { db } from "@/db/client";
import { accountLinkChoices, accounts, providerCredentials, requisitions } from "@/db/schema";
import { CryptoError, decryptField, encryptField, FIELD } from "@/lib/crypto";

/**
 * Lazy re-encryption of one user's legacy (untagged) column values into the
 * current versioned, context-bound format.
 *
 * It can only run while the user's data key is at hand: in PIN mode that key
 * needs the PIN, so there is no offline bulk migration. It runs after a PIN
 * unlock and on an OAuth user's first request in this process. Each value is
 * rewritten with a guarded UPDATE (`WHERE col = old`), so a concurrent write
 * always wins. A value that does not decrypt is left exactly as it is.
 */

interface Target {
  table: SQLiteTable;
  id: SQLiteColumn;
  userId: SQLiteColumn;
  column: SQLiteColumn;
  /** The property name of `column` in the table's insert/update type. */
  key: string;
  context: string;
}

const TARGETS: Target[] = [
  {
    table: providerCredentials,
    id: providerCredentials.id,
    userId: providerCredentials.userId,
    column: providerCredentials.encryptedKey,
    key: "encryptedKey",
    context: FIELD.providerCredentials,
  },
  {
    table: requisitions,
    id: requisitions.id,
    userId: requisitions.userId,
    column: requisitions.providerRequisitionId,
    key: "providerRequisitionId",
    context: FIELD.requisitionRef,
  },
  {
    table: accounts,
    id: accounts.id,
    userId: accounts.userId,
    column: accounts.providerAccountId,
    key: "providerAccountId",
    context: FIELD.accountRef,
  },
  {
    table: accountLinkChoices,
    id: accountLinkChoices.id,
    userId: accountLinkChoices.userId,
    column: accountLinkChoices.payload,
    key: "payload",
    context: FIELD.linkChoicePayload,
  },
];

/** Legacy values have no version tag: base64 never contains ":". */
function isUntagged(column: SQLiteColumn): SQL {
  return sql`instr(${column}, ':') = 0`;
}

export interface UpgradeResult {
  upgraded: number;
  /** Legacy values that did not decrypt under this key (left untouched). */
  unreadable: number;
}

export async function upgradeLegacyCiphertexts(
  userId: number,
  dataKey: Buffer,
): Promise<UpgradeResult> {
  const result: UpgradeResult = { upgraded: 0, unreadable: 0 };
  for (const t of TARGETS) {
    const rows = (await db
      .select({ id: t.id, value: t.column })
      .from(t.table)
      .where(and(eq(t.userId, userId), isUntagged(t.column)))) as { id: number; value: string }[];
    for (const row of rows) {
      let plain: string;
      try {
        plain = decryptField(row.value, dataKey, t.context);
      } catch (err) {
        if (!(err instanceof CryptoError)) throw err;
        result.unreadable++;
        continue;
      }
      const next = encryptField(plain, dataKey, t.context);
      const updated = await db
        .update(t.table)
        .set({ [t.key]: next })
        .where(and(eq(t.id, row.id), eq(t.userId, userId), eq(t.column, row.value)))
        .returning({ id: t.id });
      result.upgraded += updated.length;
    }
  }
  return result;
}

const done = new Set<number>();

/**
 * Best effort, once per user per process: failures are logged (no values,
 * no keys) and never block the sign-in that triggered it.
 */
export async function upgradeLegacyCiphertextsOnce(userId: number, dataKey: Buffer): Promise<void> {
  if (done.has(userId)) return;
  done.add(userId);
  try {
    await upgradeLegacyCiphertexts(userId, dataKey);
  } catch (err) {
    done.delete(userId);
    console.warn("legacy ciphertext upgrade failed for user", userId, (err as Error).name);
  }
}
