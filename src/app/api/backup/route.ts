import fs from "node:fs/promises";
import { type NextRequest, NextResponse } from "next/server";
import { localDbPath } from "@/db/client";
import { currentAppSubkey } from "@/lib/auth/app-keys";
import { isOwner } from "@/lib/auth/people";
import { getCurrentSession } from "@/lib/auth/session";
import { ENCRYPTED_BACKUP_EXT, encryptBackupFile } from "@/lib/backup/envelope";
import { tempSnapshotPath, vacuumInto } from "@/lib/backup/snapshot";
import { env } from "@/lib/env";
import { guardCsrf } from "@/lib/security/csrf";

/**
 * GET /api/backup — downloads a snapshot of the local SQLite database file.
 *
 * Only works when DATABASE_URL points to a local `file:` URL (the default
 * self-hosted setup). For remote Turso/libSQL deployments the file lives on
 * Turso's infrastructure and must be exported via the Turso CLI — this
 * endpoint returns 501 in that case.
 *
 * Auth: requires a valid unlocked session — the backup contains AES-encrypted
 * columns that still need the user's encryption key to decrypt, but we gate
 * the download anyway.
 *
 * Consistency: the snapshot is a `VACUUM INTO` copy (see
 * `@/lib/backup/snapshot`), written next to the database (the private data
 * directory) and removed after reading.
 *
 * The download is an encrypted `.fcbk` file (`@/lib/backup/envelope`): the
 * plain SQLite copy holds the PIN verifier and every non-secret column, so it
 * never leaves the server unencrypted. Restoring needs the same APP_SECRET.
 */
export async function GET(req: NextRequest) {
  // Same-origin gate: prevents a malicious site from triggering a cross-origin
  // download of the user's encrypted DB.
  const csrf = guardCsrf(req);
  if (csrf) return csrf;

  const session = await getCurrentSession();
  if (!session) return new NextResponse("unauthorized", { status: 401 });

  // This endpoint downloads the ENTIRE database file — every user's rows, not
  // just the caller's. It is a self-hosted operator tool (local mode, owner only). In
  // multi-user (oauth) mode it would be a cross-user data breach, and a guest
  // must never be able to exfiltrate the database. Disable it for both.
  if (env().AUTH_MODE === "oauth" || session.isGuest) {
    return new NextResponse(
      JSON.stringify({
        error: "not_available",
        message: "Whole-database backup is only available in local mode, to the owner.",
      }),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  }
  // It holds (or replaces) every person's data on the install, so only the
  // owner may use it; members manage just their own profile.
  if (!(await isOwner(session.userId))) {
    return NextResponse.json({ error: "owner_only" }, { status: 403 });
  }

  if (!localDbPath) {
    return NextResponse.json(
      {
        error: "remote_database",
        message:
          "Backups via this endpoint are only available for local file databases. " +
          "For Turso, use `turso db shell <db> .dump` from the Turso CLI.",
      },
      { status: 501 },
    );
  }

  const snapshot = tempSnapshotPath(localDbPath);
  const sealed = `${snapshot}${ENCRYPTED_BACKUP_EXT}`;
  try {
    await vacuumInto(snapshot);
    await encryptBackupFile(snapshot, sealed, currentAppSubkey("backup"));
    const buf = await fs.readFile(sealed);
    const filename = `financial-coach-${new Date().toISOString().slice(0, 10)}${ENCRYPTED_BACKUP_EXT}`;
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    console.error("backup failed", err instanceof Error ? err.name : "unknown error");
    return NextResponse.json({ error: "backup_failed" }, { status: 500 });
  } finally {
    await fs.rm(snapshot, { force: true });
    await fs.rm(sealed, { force: true });
  }
}
