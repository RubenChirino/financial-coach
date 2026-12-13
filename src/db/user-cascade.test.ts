import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Removing a person (`deletePerson`) has to take every row that is theirs,
 * and nothing may be written for them afterwards. Each table with a `user_id`
 * must either cascade from `users(id)` or be one that the triggers of
 * migration 0042 cover (`UNCASCADED_PERSON_TABLES`), so a new or rebuilt table
 * can't keep a removed person's data. The check runs on the schema the
 * migrations really build, not on `schema.ts`, which declares foreign keys
 * that `ALTER TABLE` never added.
 */
const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const { UNCASCADED_PERSON_TABLES } = await import("@/lib/auth/wipe");

interface UserColumn {
  table: string;
  cascades: boolean;
}

async function userColumns(): Promise<UserColumn[]> {
  const tables = await fixture.client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'",
  );
  const out: UserColumn[] = [];
  for (const row of tables.rows) {
    const table = String(row.name);
    const cols = await fixture.client.execute(`PRAGMA table_info(\`${table}\`)`);
    if (!cols.rows.some((c) => c.name === "user_id")) continue;
    const fks = await fixture.client.execute(`PRAGMA foreign_key_list(\`${table}\`)`);
    const fk = fks.rows.find((f) => f.from === "user_id");
    out.push({ table, cascades: fk?.table === "users" && fk.on_delete === "CASCADE" });
  }
  return out;
}

describe("user-owned tables", () => {
  it("each cascade from users or are covered by triggers", async () => {
    const cols = await userColumns();
    expect(cols.length).toBeGreaterThan(20);
    const explicit = new Set<string>(UNCASCADED_PERSON_TABLES);
    const uncovered = cols.filter((c) => !c.cascades && !explicit.has(c.table)).map((c) => c.table);
    expect(uncovered).toEqual([]);
  });

  it("list only tables that really lack the cascade", async () => {
    const byTable = new Map((await userColumns()).map((c) => [c.table, c.cascades]));
    // A table that gained a proper foreign key no longer needs the triggers.
    expect(UNCASCADED_PERSON_TABLES.filter((t) => byTable.get(t) !== false)).toEqual([]);
  });

  it.each(UNCASCADED_PERSON_TABLES)("%s refuses a row for a user who doesn't exist", async (t) => {
    // `category_rules` has a foreign key, only without the cascade.
    const [insert, refusal] =
      t === "category_rules"
        ? [
            "INSERT INTO category_rules (user_id, match_pattern, match_type, category_id) VALUES (999, 'p', 'contains', 900)",
            /FOREIGN KEY constraint failed/,
          ]
        : [`INSERT INTO ${t} (user_id) VALUES (999)`, new RegExp(`no such user: ${t}\\.user_id`)];
    await fixture.client.execute(
      "INSERT OR IGNORE INTO categories (id, slug, name_es, name_en, icon, color) VALUES (900, 'c', 'c', 'c', 'x', '#000')",
    );
    await expect(fixture.client.execute(insert)).rejects.toThrow(refusal);
  });

  it("without a cascade are all emptied by the trigger on users", async () => {
    const trigger = await fixture.client.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'users_delete_rows'",
    );
    const body = String(trigger.rows[0]?.sql);
    expect(UNCASCADED_PERSON_TABLES.filter((t) => !body.includes(`DELETE FROM \`${t}\``))).toEqual(
      [],
    );
  });
});
