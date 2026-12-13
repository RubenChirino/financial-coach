import "server-only";

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { client, localDbPath } from "@/db/client";
import { currentAppSubkey } from "@/lib/auth/app-keys";
import { ENCRYPTED_BACKUP_EXT, encryptBackupFile } from "./envelope";

/**
 * Snapshots of the local SQLite database.
 *
 * The database runs in WAL mode, so the main file alone can miss recent
 * commits that still live in the `-wal` file. `VACUUM INTO` writes a
 * complete, consistent copy as of one read transaction. Copies go next to
 * the database, in its private data directory: a temporary one for the
 * download endpoint, and the weekly ones the Investments scheduler keeps in
 * `backups/` (the newest eight). Nothing here leaves the machine.
 *
 * Every copy that is kept or handed out is encrypted (`./envelope.ts`, key
 * from APP_SECRET): the plaintext copy exists only as a temporary file next
 * to the database, owner-only, and is removed right after.
 */

/**
 * Writes a consistent copy of the database to `target`, which must not exist
 * yet. The copy holds no sessions (`dropSessions`).
 */
export async function vacuumInto(target: string): Promise<void> {
  await client.execute({ sql: "VACUUM INTO ?", args: [target] });
  await dropSessions(target);
}

/**
 * Removes every session from the SQLite file at `file`. A snapshot holds the
 * sessions open when it was taken; restoring it would bring back one that was
 * ended since (a lock, "switch person": they delete the session's row and
 * leave the browser's cookie), and that cookie would open it again without a
 * PIN. Restored, a database opens nothing until someone unlocks.
 * `secure_delete` overwrites the rows too, wrapped data keys included.
 */
export async function dropSessions(file: string): Promise<void> {
  const copy = createClient({ url: pathToFileURL(file).href });
  try {
    const found = await copy.execute(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'",
    );
    if (found.rows.length === 0) return;
    await copy.execute("PRAGMA secure_delete = ON");
    await copy.execute("DELETE FROM sessions");
  } finally {
    copy.close();
  }
}

/** A unique temporary path next to the database, for a one-off snapshot. */
export function tempSnapshotPath(dbPath: string): string {
  return path.join(path.dirname(dbPath), `.backup-${randomBytes(8).toString("hex")}.db`);
}

export const BACKUP_DIR = "backups";
export const KEEP_BACKUPS = 8;
/** Current encrypted backups, and plaintext `.db` ones from before encryption (pruned alike). */
const BACKUP_NAME = /^financial-coach-\d{4}-\d{2}-\d{2}\.(db|fcbk)$/;

export function backupName(now: Date): string {
  return `financial-coach-${now.toISOString().slice(0, 10)}${ENCRYPTED_BACKUP_EXT}`;
}

/** The backups to delete: all but the newest `keep`, by the date in the name. Pure. */
export function backupsToPrune(names: readonly string[], keep = KEEP_BACKUPS): string[] {
  const dated = names.filter((n) => BACKUP_NAME.test(n)).sort();
  return dated.slice(0, Math.max(0, dated.length - keep));
}

export interface BackupResult {
  file: string | null;
  pruned: number;
  skipped?: "remote_database" | "exists";
}

/**
 * Writes today's backup into `backups/` beside the database (a private
 * directory, files readable by the owner only) and prunes old ones. A remote
 * database (Turso) has no local file to copy.
 */
export async function writeBackup(
  now: Date = new Date(),
  dbPath: string | null = localDbPath,
  backupKey: () => Buffer = () => currentAppSubkey("backup"),
): Promise<BackupResult> {
  if (!dbPath) return { file: null, pruned: 0, skipped: "remote_database" };
  const dir = path.join(path.dirname(dbPath), BACKUP_DIR);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, backupName(now));
  const exists = await fs.access(file).then(
    () => true,
    () => false,
  );
  if (exists) return { file, pruned: 0, skipped: "exists" };
  const tag = randomBytes(6).toString("hex");
  const tmp = path.join(dir, `.${tag}.tmp`);
  const sealed = path.join(dir, `.${tag}.sealed`);
  try {
    await vacuumInto(tmp);
    await fs.chmod(tmp, 0o600);
    await encryptBackupFile(tmp, sealed, backupKey());
    await fs.rename(sealed, file);
  } finally {
    await fs.rm(tmp, { force: true });
    await fs.rm(sealed, { force: true });
  }
  const prune = backupsToPrune(await fs.readdir(dir));
  for (const name of prune) await fs.rm(path.join(dir, name), { force: true });
  return { file, pruned: prune.length };
}
