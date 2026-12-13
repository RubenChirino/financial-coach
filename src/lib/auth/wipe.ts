import "server-only";

import { and, eq, isNotNull, ne, type SQL, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { memberExists, ownerExists, peopleCount } from "./people";

/**
 * "Wipe this install" for a local installation (the owner's action): every row
 * of user data, every person, and every session — in ONE atomic batch, so a
 * failure leaves the installation as it was rather than half-wiped and locked
 * out. Afterwards onboarding runs again.
 *
 * Kept: what the app ships with and onboarding does not re-create — the
 * system category taxonomy and the built-in categorization rules (`user_id
 * IS NULL`) — and the shared caches that hold no user data: city → country,
 * and the Investments market data for the seeded instruments (listings,
 * prices, corporate actions, FX rates, news). Instruments the person or the
 * AI added go, with their listings and prices: they say what was looked at.
 *
 * Unscoped on purpose: it takes every person on the install with it, and rows
 * written before the per-user columns existed go too. Children are deleted
 * before parents. One person leaving deletes only their own user row instead
 * (the cascades take their data); see `deleteMyProfileAction`.
 *
 * Every statement also requires that `ownerId` is still the owner (and, with
 * `onlyPerson`, still alone), so the batch applies whole or not at all: it can
 * never take an install set up again after another wipe, or a member added
 * since the caller checked. The owner's row goes last, so the condition holds
 * throughout. Returns whether it applied.
 */
export async function wipeLocalInstallation(
  ownerId: number,
  { onlyPerson = false }: { onlyPerson?: boolean } = {},
): Promise<boolean> {
  const allowed = onlyPerson
    ? sql`${ownerExists(ownerId)} and ${peopleCount} = 1`
    : ownerExists(ownerId);
  const wipe = (table: SQLiteTable, rows?: SQL) => db.delete(table).where(and(allowed, rows));
  const results = await db.batch([
    wipe(s.advisorMessages),
    wipe(s.advisorConversations),
    wipe(s.insightDismissals),
    wipe(s.insights),
    wipe(s.goals),
    wipe(s.investJournal),
    wipe(s.investTransactions),
    wipe(s.investAlerts),
    wipe(s.investRecommendations),
    wipe(s.investAnalyses),
    wipe(s.investBrokers),
    wipe(s.investSettings),
    wipe(s.investJobs),
    // Cascades to their listings, price bars, corporate actions and news.
    wipe(s.investSecurities, ne(s.investSecurities.metadataSource, "seed")),
    wipe(s.budgets),
    wipe(s.recurringSubscriptions),
    wipe(s.travelCityLabels),
    wipe(s.balanceHistory),
    wipe(s.accountInterestRates),
    wipe(s.transactions),
    wipe(s.importBatches),
    wipe(s.accountLinkChoices),
    wipe(s.accounts),
    wipe(s.requisitions),
    wipe(s.institutions),
    wipe(s.providerCredentials),
    wipe(s.investorProfiles),
    wipe(s.categoryRules, isNotNull(s.categoryRules.userId)),
    wipe(s.categories, eq(s.categories.isSystem, false)),
    wipe(s.auditLog),
    wipe(s.sessions),
    wipe(s.users).returning({ id: s.users.id }),
  ]);
  // The last statement deletes the owner's own row whenever the wipe applied.
  return (results.at(-1) as { id: number }[]).length > 0;
}

/**
 * Tables whose `user_id` has no `ON DELETE CASCADE` to `users` in the real
 * database: migration 0013 added those columns with `ALTER TABLE`, which
 * can't add a foreign key in SQLite (and `category_rules` got `NO ACTION`).
 * The triggers of migration 0043 stand in for it: deleting a user empties
 * them for that user, and an insert for a user who doesn't exist is refused
 * (see `isRemovedPerson`). Every other table with a `user_id` cascades.
 * `user-cascade.test.ts` holds the schema to this.
 */
export const UNCASCADED_PERSON_TABLES = [
  "category_rules",
  "transactions",
  "import_batches",
  "recurring_subscriptions",
  "goals",
  "insights",
  "advisor_conversations",
  "travel_city_labels",
  "accounts",
  "requisitions",
] as const;

/**
 * Remove one person from a local install: everything that is theirs and their
 * user row, in ONE atomic batch. Other people's rows are untouched. Children
 * go before parents (`transactions` before `import_batches`, which it points
 * to with `NO ACTION`; rules before the user, likewise); deleting the user
 * row then cascades through the rest, sessions included. Shared caches stay,
 * as in the install wipe.
 *
 * Every statement also requires that they are still a member (and, with
 * `removedBy`, that person still the owner), so the batch applies whole or
 * not at all: ownership handed to them since the caller checked can't leave
 * the install without its owner. Their row goes last, so the condition holds
 * throughout. Returns whether it applied.
 *
 * The trigger on `users` would empty the first ten tables too. They are still
 * named here because nothing makes an install apply migration 0043 before it
 * runs this code, and without it their rows would outlive the person.
 */
export async function deletePerson(
  userId: number,
  { removedBy }: { removedBy?: number } = {},
): Promise<boolean> {
  const allowed = and(
    memberExists(userId),
    removedBy === undefined ? undefined : ownerExists(removedBy),
  );
  const results = await db.batch([
    db.delete(s.categoryRules).where(and(eq(s.categoryRules.userId, userId), allowed)),
    db.delete(s.transactions).where(and(eq(s.transactions.userId, userId), allowed)),
    db.delete(s.importBatches).where(and(eq(s.importBatches.userId, userId), allowed)),
    db
      .delete(s.recurringSubscriptions)
      .where(and(eq(s.recurringSubscriptions.userId, userId), allowed)),
    db.delete(s.goals).where(and(eq(s.goals.userId, userId), allowed)),
    db.delete(s.insights).where(and(eq(s.insights.userId, userId), allowed)),
    db
      .delete(s.advisorConversations)
      .where(and(eq(s.advisorConversations.userId, userId), allowed)),
    db.delete(s.travelCityLabels).where(and(eq(s.travelCityLabels.userId, userId), allowed)),
    db.delete(s.accounts).where(and(eq(s.accounts.userId, userId), allowed)),
    db.delete(s.requisitions).where(and(eq(s.requisitions.userId, userId), allowed)),
    db
      .delete(s.users)
      .where(and(eq(s.users.id, userId), allowed))
      .returning({ id: s.users.id }),
  ]);
  return results[10].length > 0;
}
