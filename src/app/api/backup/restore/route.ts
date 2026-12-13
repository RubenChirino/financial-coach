import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type NextRequest, NextResponse } from "next/server";
import { appSubkeys } from "@/lib/auth/app-keys";
import { isOwner } from "@/lib/auth/people";
import { getCurrentSession } from "@/lib/auth/session";
import { BACKUP_OVERHEAD, decryptBackup, isEncryptedBackup } from "@/lib/backup/envelope";
import { CryptoError } from "@/lib/crypto";
import { env } from "@/lib/env";
import { guardCsrf } from "@/lib/security/csrf";

/**
 * POST /api/backup/restore — accepts a backup as multipart upload (field:
 * "file") and replaces `data/financial-coach.db` with it.
 *
 * Strategy:
 *   1. Validate auth. An encrypted `.fcbk` backup is decrypted in memory with
 *      the backup key of APP_SECRET (or APP_SECRET_PREVIOUS); nothing is
 *      written unless its authentication tag verifies. A plain SQLite file
 *      (backups from before encryption) is still accepted. Either way the
 *      result must carry the SQLite magic header (`SQLite format 3\0`).
 *   2. Write the upload to `data/financial-coach.db.restore` (staging), if the
 *      person is still the owner once it is all here.
 *   3. On success, write a marker file `.restore-pending` and rely on the
 *      server operator restarting the process — we do NOT hot-swap the open
 *      DB handle because the pragma options (WAL, foreign_keys) are bound to
 *      the connection.
 *
 * UI should tell the user to stop the dev server, move the staged file over,
 * and restart. This is the safe boundary for a local-first app.
 */
/** Largest database a restore accepts (500 MiB). */
const MAX_DB_BYTES = 500 * 1024 * 1024;

export async function POST(req: NextRequest) {
  // CRITICAL: this endpoint replaces the entire database. Without an Origin
  // check a malicious site could submit a hostile .db file via a crafted
  // form and the cookie-authenticated browser would dutifully send it.
  const csrf = guardCsrf(req);
  if (csrf) return csrf;

  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Restoring replaces the ENTIRE database — every user's data. It is a
  // self-hosted operator tool (local mode, owner only). In multi-user (oauth) mode any
  // signed-in user could overwrite everyone's data; a guest never may write.
  // Disable it for both.
  if (env().AUTH_MODE === "oauth" || session.isGuest) {
    return NextResponse.json(
      {
        error: "not_available",
        message: "Database restore is only available in local mode, to the owner.",
      },
      { status: 403 },
    );
  }
  // It holds (or replaces) every person's data on the install, so only the
  // owner may use it; members manage just their own profile.
  if (!(await isOwner(session.userId))) {
    return NextResponse.json({ error: "owner_only" }, { status: 403 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "missing_file" }, { status: 400 });
  }
  // The limit is on the SQLite database. An encrypted backup of a database at
  // the limit is BACKUP_OVERHEAD bytes larger, so the upload may be too.
  if (file.size === 0 || file.size > MAX_DB_BYTES + BACKUP_OVERHEAD) {
    return NextResponse.json({ error: "bad_size" }, { status: 400 });
  }

  let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
  if (isEncryptedBackup(bytes)) {
    try {
      bytes = decryptBackup(bytes, appSubkeys("backup"));
    } catch (err) {
      if (!(err instanceof CryptoError)) throw err;
      return NextResponse.json({ error: "backup_unreadable" }, { status: 400 });
    }
  }
  if (bytes.byteLength > MAX_DB_BYTES) {
    return NextResponse.json({ error: "bad_size" }, { status: 400 });
  }
  // SQLite format 3 magic header — 16 bytes starting with "SQLite format 3\0".
  const magic = "SQLite format 3\0";
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) {
      return NextResponse.json({ error: "not_sqlite" }, { status: 400 });
    }
  }

  const dataDir = path.resolve(process.cwd(), "data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const stagingPath = path.join(dataDir, "financial-coach.db.restore");
  // Written aside, then put in place only if they are still the owner: the
  // upload can take minutes, and after a handover it must not replace the file
  // the new owner staged. Nothing is awaited between the check and the rename.
  const uploadPath = `${stagingPath}.${randomUUID()}`;
  try {
    await fs.promises.writeFile(uploadPath, bytes, { mode: 0o600 });
    if (!(await isOwner(session.userId))) {
      return NextResponse.json({ error: "owner_only" }, { status: 403 });
    }
    fs.renameSync(uploadPath, stagingPath);
  } finally {
    await fs.promises.rm(uploadPath, { force: true });
  }
  await fs.promises.writeFile(path.join(dataDir, ".restore-pending"), new Date().toISOString(), {
    mode: 0o600,
  });

  // Relative path only: the absolute one would disclose the server's layout.
  return NextResponse.json({
    ok: true,
    staged: "data/financial-coach.db.restore",
    next: 'Stop the server. Run `pnpm db:migrate --print-target` first: it writes nothing and prints the database the migration will update (for a file, its full path, which a relative DATABASE_URL takes from the folder you run it in). If that is not the database your server uses, fix it and run it again until it is: a DATABASE_URL exported in your shell wins over every env file, so unset it or set it to that database; if DATABASE_URL is in .env.local, put `DOTENV_CONFIG_PATH=.env.local` before both commands (in PowerShell, run `$env:DOTENV_CONFIG_PATH = ".env.local"` once first). Only then move data/financial-coach.db.restore over that database file (or copy it and delete data/financial-coach.db.restore: a copy left there keeps everyone\'s data, even after a person is removed), run `pnpm db:migrate` the same way (an older backup lacks newer columns) and restart.',
  });
}
