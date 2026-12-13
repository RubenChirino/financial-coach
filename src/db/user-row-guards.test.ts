import type { Client } from "@libsql/client";
import { afterEach, describe, expect, it } from "vitest";
import { createDbAt, migrationStatements } from "@/test/migrations";

/**
 * Migration 0043 removes the rows whose user is gone and adds the triggers
 * that keep new ones out. It runs on people's real finances, so these tests
 * compare every row of every table before and after it.
 */
const TAG = "0043_user_row_guards";
const ANA = 1;
const LUIS = 2;
/** Removed: no `users` row. */
const GONE = 7;
/** Rows from before migration 0013, not yet claimed by the ownership backfill. */
const UNCLAIMED = 0;

let client: Client;
afterEach(() => client.close());

/** One batch, as the migration runner applies it. */
const migrate = () => client.batch(migrationStatements(TAG), "write");

async function insert(table: string, row: Record<string, string | number | null>) {
  const cols = Object.keys(row);
  await client.execute({
    sql: `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    args: Object.values(row),
  });
}

const requisition = (id: number, userId: number) =>
  insert("requisitions", {
    id,
    user_id: userId,
    institution_id: 1,
    gocardless_requisition_id: `r${id}`,
    reference: `r${id}`,
  });
const account = (id: number, userId: number, requisitionId: number) =>
  insert("accounts", {
    id,
    user_id: userId,
    requisition_id: requisitionId,
    gocardless_account_id: `a${id}`,
    name: `Account ${id}`,
    balance_cents: id * 1000,
  });
const batch = (id: number, userId: number) => insert("import_batches", { id, user_id: userId });
const transaction = (id: number, userId: number, accountId: number, batchId: number | null) =>
  insert("transactions", {
    id,
    user_id: userId,
    account_id: accountId,
    gocardless_transaction_id: `t${id}`,
    import_batch_id: batchId,
    booking_date: id,
    amount_cents: -id,
    raw_description: `Payment ${id}`,
  });
const snapshot = (id: number, userId: number, accountId: number) =>
  insert("balance_history", { id, user_id: userId, account_id: accountId, balance_cents: id });

/** A row of `userId` in each of the ten tables and their children, with ids from `base`. */
async function seed(userId: number, base: number) {
  await requisition(base, userId);
  await account(base, userId, base);
  await batch(base, userId);
  await transaction(base, userId, base, base);
  await transaction(base + 1, userId, base, null);
  await insert("recurring_subscriptions", {
    id: base,
    user_id: userId,
    merchant_name: "Cloudbox",
    average_amount_cents: 999,
    frequency_days: 30,
    last_seen_at: 1,
  });
  await insert("goals", { id: base, user_id: userId, title: "Trip", target_cents: 1000 });
  await insert("insights", {
    id: base,
    user_id: userId,
    kind: "on_track",
    title: "t",
    body: "b",
    action_label: "a",
    action_href: "/",
  });
  await insert("advisor_conversations", { id: base, user_id: userId, title: "Chat" });
  await insert("advisor_messages", {
    id: base,
    conversation_id: base,
    role: "user",
    content: "hi",
  });
  await insert("travel_city_labels", {
    id: base,
    user_id: userId,
    trip_key: "k",
    city: "Paris",
    source: "user",
  });
  await insert("category_rules", {
    id: base,
    user_id: userId,
    match_pattern: "p",
    match_type: "contains",
    category_id: 900,
  });
}

/** Every row of every table, as JSON, by table. */
async function contents(): Promise<Record<string, string[]>> {
  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const out: Record<string, string[]> = {};
  for (const { name } of tables.rows) {
    const rows = await client.execute(`SELECT * FROM "${String(name)}" ORDER BY rowid`);
    out[String(name)] = rows.rows.map((r) => JSON.stringify(r));
  }
  return out;
}

/** The database before 0043. Leftovers can only be written with foreign keys off. */
async function databaseBefore() {
  client = await createDbAt("0042_macro_fundamentals");
  await client.execute("PRAGMA foreign_keys = OFF");
  for (const id of [ANA, LUIS]) await insert("users", { id, encryption_salt: "s" });
  await insert("institutions", { id: 1, gocardless_id: "i", name: "Bank", country: "ES" });
  await insert("categories", {
    id: 900,
    slug: "mine",
    name_es: "x",
    name_en: "x",
    icon: "x",
    color: "#000",
  });
  await insert("category_rules", {
    id: 900,
    user_id: null,
    match_pattern: "built-in",
    match_type: "contains",
    category_id: 900,
  });
  await seed(ANA, 10);
  await snapshot(10, ANA, 10);
  await seed(LUIS, 20);
  await snapshot(20, LUIS, 20);
  await seed(UNCLAIMED, 30);
}

async function foreignKeysOn() {
  await client.execute("PRAGMA foreign_keys = ON");
}

describe("0043_user_row_guards on a populated database", () => {
  it("leaves every row alone when all of them have an owner or are unclaimed", async () => {
    await databaseBefore();
    await foreignKeysOn();
    const before = await contents();
    await migrate();
    expect(await contents()).toEqual(before);
  });

  it("removes exactly the rows of a user who is gone", async () => {
    await databaseBefore();
    await foreignKeysOn();
    const before = await contents();
    await client.execute("PRAGMA foreign_keys = OFF");
    await seed(GONE, 70);
    await foreignKeysOn();

    await migrate();
    expect(await contents()).toEqual(before);
    expect((await client.execute("PRAGMA foreign_key_check(transactions)")).rows).toEqual([]);
  });

  it("keeps a leftover parent that still holds someone's row, and that row", async () => {
    await databaseBefore();
    // Not a state the app writes, but a cascade from here would take real data,
    // and the NO ACTION of `import_batch_id` would stop the whole migration.
    await requisition(80, GONE);
    await account(80, GONE, 80);
    await batch(80, GONE);
    await transaction(80, ANA, 80, 80);
    await requisition(81, GONE);
    await account(81, GONE, 81);
    await snapshot(81, LUIS, 81);
    await requisition(82, GONE);
    await account(82, UNCLAIMED, 82);
    await requisition(83, GONE);
    await insert("account_link_choices", {
      id: 83,
      user_id: ANA,
      requisition_id: 83,
      payload: "p",
    });
    await foreignKeysOn();
    const before = await contents();
    await migrate();
    expect(await contents()).toEqual(before);
  });

  it("still lets the ownership backfill claim unclaimed rows", async () => {
    await databaseBefore();
    await foreignKeysOn();
    await migrate();
    await client.execute(`UPDATE accounts SET user_id = ${ANA} WHERE user_id = 0`);
    const rows = await client.execute(`SELECT count(*) AS n FROM accounts WHERE user_id = ${ANA}`);
    expect(Number(rows.rows[0]?.n)).toBe(2);
  });

  it("from then on refuses a removed user's rows, and deleting a user takes only theirs", async () => {
    await databaseBefore();
    await foreignKeysOn();
    await migrate();
    const before = await contents();

    await insert("users", { id: 3, encryption_salt: "s" });
    await seed(3, 90);
    await snapshot(90, 3, 90);
    await client.execute("DELETE FROM users WHERE id = 3");
    expect(await contents()).toEqual(before);

    await expect(requisition(91, 3)).rejects.toThrow(/no such user: requisitions\.user_id/);
    expect(await contents()).toEqual(before);
  });
});
