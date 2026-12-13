import { describe, expect, it } from "vitest";
import { applyMigration, createDbAt, indexNames } from "@/test/migrations";

/**
 * Migration 0041 adds people to local installs: the person who set the
 * install up becomes its owner, everyone else stays a member, and the new
 * indexes allow one owner and one person per name key.
 */
describe("0041_people", () => {
  it("makes the oldest PIN user the owner and nobody else", async () => {
    const client = await createDbAt("0040_balance_read_at");
    await client.execute(
      "INSERT INTO users (id, encryption_salt, email, is_guest) VALUES (1, 's', 'a@x', 0)",
    );
    await client.execute(
      "INSERT INTO users (id, encryption_salt, pin_hash, pin_salt, name) VALUES (2, 's', 'h', 'p', NULL)",
    );
    await client.execute(
      "INSERT INTO users (id, encryption_salt, is_guest, name) VALUES (3, 's', 1, 'Guest')",
    );
    await applyMigration(client, "0041_people");

    const rows = await client.execute("SELECT id, role, must_change_pin FROM users ORDER BY id");
    expect(rows.rows.map((r) => [Number(r.id), String(r.role), Number(r.must_change_pin)])).toEqual(
      [
        [1, "member", 0],
        [2, "owner", 0],
        [3, "member", 0],
      ],
    );
    expect(await indexNames(client, "users")).toEqual(
      expect.arrayContaining(["users_one_owner_idx", "users_person_name_idx"]),
    );
  });

  it("allows one owner and one person per name key, but repeated OAuth names", async () => {
    const client = await createDbAt("0041_people");
    await client.execute(
      "INSERT INTO users (encryption_salt, pin_hash, name, name_key, role) VALUES ('s', 'h', 'Ana', 'ana', 'owner')",
    );
    await expect(
      client.execute(
        "INSERT INTO users (encryption_salt, pin_hash, name, role) VALUES ('s', 'h', 'Luis', 'owner')",
      ),
    ).rejects.toThrow(/UNIQUE/);
    await expect(
      client.execute(
        "INSERT INTO users (encryption_salt, pin_hash, name, name_key) VALUES ('s', 'h', 'ANA', 'ana')",
      ),
    ).rejects.toThrow(/UNIQUE/);
    await client.execute("INSERT INTO users (encryption_salt, name) VALUES ('s', 'John Smith')");
    await client.execute("INSERT INTO users (encryption_salt, name) VALUES ('s', 'John Smith')");
  });
});
