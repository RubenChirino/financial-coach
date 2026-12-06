import fs from "node:fs";

/**
 * The data directory and the database file hold everything: keep them
 * private to the owner (0700 / 0600), also when they already existed with
 * looser modes. A database file that doesn't exist yet is created empty with
 * 0600 here, before the driver opens it: SQLite would otherwise create it
 * 0644 (less the umask), readable by other local users, which matters when
 * DATABASE_URL points outside the private data directory. SQLite gives its
 * -wal and -shm files the database file's mode.
 *
 * Best effort: a filesystem that doesn't support modes (or a file owned by
 * someone else) is left as it is, and the driver reports a missing parent
 * directory itself.
 */
export function ensurePrivateFiles(dataDir: string, dbFile: string): void {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
  try {
    // "wx": create only when missing, never truncate an existing database.
    fs.closeSync(fs.openSync(dbFile, "wx", 0o600));
  } catch {
    // Already there, or its directory isn't: the chmod below or the driver handles it.
  }
  for (const [target, mode] of [
    [dataDir, 0o700],
    [dbFile, 0o600],
  ] as const) {
    try {
      if (fs.existsSync(target)) fs.chmodSync(target, mode);
    } catch {
      // Not ours to change; nothing else depends on it.
    }
  }
}
