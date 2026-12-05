import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client, localDbPath: null }));

const { backupName, backupsToPrune, KEEP_BACKUPS, writeBackup } = await import("./snapshot");
const { decryptBackup } = await import("./envelope");
const { deriveAppSubkey } = await import("@/lib/crypto");

const backupKey = deriveAppSubkey("test-app-secret-0123456789abcdef0123456789abcdef", "backup");
const key = () => backupKey;

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fc-backup-"));
const dbPath = path.join(dir, "financial-coach.db");

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("backups", () => {
  it("names backups by day and keeps the newest eight", () => {
    expect(backupName(new Date("2026-06-10T23:59:00Z"))).toBe("financial-coach-2026-06-10.fcbk");
    const names = Array.from(
      { length: 10 },
      (_, i) => `financial-coach-2026-0${(i % 9) + 1}-0${(i % 2) + 1}.db`,
    );
    const prune = backupsToPrune([...names, "notes.txt", ".tmp.db"]);
    expect(prune).toHaveLength(names.length - KEEP_BACKUPS);
    expect(prune).toEqual([...names].sort().slice(0, 2));
  });

  it("writes a private, consistent copy once a day and prunes old ones", async () => {
    const backups = path.join(dir, "backups");
    await fs.mkdir(backups, { recursive: true });
    for (let d = 1; d <= KEEP_BACKUPS; d++) {
      await fs.writeFile(path.join(backups, `financial-coach-2026-01-0${d}.db`), "old");
    }
    const now = new Date("2026-06-10T03:00:00Z");
    const first = await writeBackup(now, dbPath, key);
    expect(first).toEqual({
      file: path.join(backups, "financial-coach-2026-06-10.fcbk"),
      pruned: 1,
    });
    // One handle for the mode and the header, so both describe the same file.
    const handle = await fs.open(first.file as string, "r");
    try {
      expect((await handle.stat()).mode & 0o777).toBe(0o600);
      // Encrypted on disk, and a real SQLite file once decrypted.
      const head = Buffer.alloc(4);
      await handle.read(head, 0, head.length, 0);
      expect(head.toString()).toBe("FCBK");
    } finally {
      await handle.close();
    }
    const plain = decryptBackup(await fs.readFile(first.file as string), [backupKey]);
    expect(plain.subarray(0, 15).toString()).toBe("SQLite format 3");
    // Old plaintext backups and new encrypted ones share the retention.
    const left = (await fs.readdir(backups)).filter((n) => /\.(db|fcbk)$/.test(n));
    expect(left).toHaveLength(KEEP_BACKUPS);
    expect(left).not.toContain("financial-coach-2026-01-01.db");
    // No temporary plaintext copy is left behind.
    expect((await fs.readdir(backups)).filter((n) => n.startsWith("."))).toEqual([]);

    expect(await writeBackup(now, dbPath, key)).toMatchObject({ pruned: 0, skipped: "exists" });
  });

  it("skips a remote database, which has no local file", async () => {
    expect(await writeBackup(new Date(), null)).toEqual({
      file: null,
      pruned: 0,
      skipped: "remote_database",
    });
  });
});
