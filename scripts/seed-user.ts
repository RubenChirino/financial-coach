import { asc, desc, eq, type SQL } from "drizzle-orm";
import { users } from "../src/db/schema";

/**
 * Whose data a seed script writes. `SEED_USER_ID` picks a person (Settings
 * → People lists them in id order); unset, it is the owner, the one person
 * every install has (or, on a database from before roles, the oldest user).
 *
 * Returns the `where` and `orderBy` for selecting that user, or an error
 * message for an `SEED_USER_ID` that is not a whole number.
 */
export function seedUserQuery(
  raw = process.env.SEED_USER_ID,
): { where?: SQL; orderBy: SQL[] } | { error: string } {
  if (raw === undefined || raw === "") {
    // Owner first ("owner" > "member"), then the oldest.
    return { orderBy: [desc(users.role), asc(users.id)] };
  }
  if (!/^\d{1,9}$/.test(raw) || Number(raw) === 0) {
    return { error: "SEED_USER_ID must be a person's id: a positive whole number." };
  }
  return { where: eq(users.id, Number(raw)), orderBy: [asc(users.id)] };
}
