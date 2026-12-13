import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

/**
 * Removing a person (`deletePerson`) has to take every row that is theirs.
 * Each table with a `user_id` must either cascade from `users(id)` or be one
 * that `deletePerson` empties explicitly (`UNCASCADED_PERSON_TABLES`), so a
 * new table can't keep a removed person's data. The check runs on the
 * schema the migrations really build, not on `schema.ts`, which declares
 * foreign keys that `ALTER TABLE` never added.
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
  it("each cascade from users or are emptied by deletePerson", async () => {
    const cols = await userColumns();
    expect(cols.length).toBeGreaterThan(20);
    const explicit = new Set<string>(UNCASCADED_PERSON_TABLES);
    const uncovered = cols.filter((c) => !c.cascades && !explicit.has(c.table)).map((c) => c.table);
    expect(uncovered).toEqual([]);
  });

  it("list only tables that really lack the cascade", async () => {
    const byTable = new Map((await userColumns()).map((c) => [c.table, c.cascades]));
    // A table that gained a proper foreign key no longer needs the explicit delete.
    expect(UNCASCADED_PERSON_TABLES.filter((t) => byTable.get(t) !== false)).toEqual([]);
  });
});
