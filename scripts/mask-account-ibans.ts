import "./load-env";
import path from "node:path";
import { createClient } from "@libsql/client";
import { localFilePath, resolveDbUrl } from "../src/db/url";
import { isLikelyIban, maskAccountNumber } from "../src/lib/format/iban";

/**
 * One-off: remove full IBANs from `accounts.name`.
 *
 * Accounts created by a CSV import before the masking change were named with
 * the full formatted IBAN ("ES 91 2100 0418 4502 0005 1332"), in plaintext,
 * while the same IBAN was also stored encrypted. New imports store a masked
 * name ("ES91 •••• 1332") and a keyed digest instead, and an old account is
 * masked by itself the next time its IBAN is imported. This script masks the
 * rest now, for accounts that may never be imported again.
 *
 * It needs no keys and reads nothing encrypted. The digest (`iban_hash`) needs
 * the user's data key, so it stays empty here; the next import of that IBAN
 * finds the masked account (same masked name, empty digest, and an encrypted
 * account number that decrypts to that IBAN) and fills it in.
 *
 * Usage
 * -----
 * The app's database is the one `DATABASE_URL` in `.env.local` names (or
 * data/financial-coach.db without it). Compose never passes `.env.local`
 * into one-off commands and this script reads only `.env`, so point it at
 * the app's file explicitly; it prints which database it opened first:
 *
 *   # dry run: prints how many names would change (never the IBANs), writes nothing
 *   docker compose run --rm -e DOTENV_CONFIG_PATH=.env.local dev pnpm tsx scripts/mask-account-ibans.ts
 *
 *   # apply
 *   docker compose run --rm -e DOTENV_CONFIG_PATH=.env.local dev pnpm tsx scripts/mask-account-ibans.ts --apply
 *
 * Idempotent: a masked name no longer looks like an IBAN, so a second run
 * finds nothing. Each UPDATE is guarded on the old name.
 *
 * Rollback: `--apply` is one-way, and rolling back the app code alone is not
 * safe after it. An older importer finds an account only by its full IBAN
 * name, so the next CSV import of a masked account would create a second
 * account with the plaintext name, splitting its history and storing the
 * IBAN in clear again. After applying, roll back only to a version that
 * matches imported accounts by digest (this change or later), or keep CSV
 * imports paused until such a version is running again.
 */

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const dataDir = path.resolve(process.cwd(), "data");
  const url = resolveDbUrl(process.env.DATABASE_URL ?? path.join(dataDir, "financial-coach.db"));
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  const remote = /^(libsql|https?|wss?):/.test(url);
  console.info(
    `Database: ${remote ? `remote (${new URL(url).host})` : (localFilePath(url) ?? url)}`,
  );

  const { rows } = await client.execute("SELECT id, name FROM accounts");
  const targets = rows
    .map((r) => ({ id: Number(r.id), name: String(r.name ?? "") }))
    .filter((r) => isLikelyIban(r.name));

  console.info(`${targets.length} account name(s) hold a full IBAN.`);
  for (const t of targets) console.info(`  account ${t.id} → ${maskAccountNumber(t.name)}`);
  if (!apply) {
    console.info("Dry run: nothing written. Re-run with --apply to mask them.");
    return;
  }

  let changed = 0;
  for (const t of targets) {
    const res = await client.execute({
      sql: "UPDATE accounts SET name = ? WHERE id = ? AND name = ?",
      args: [maskAccountNumber(t.name), t.id, t.name],
    });
    changed += res.rowsAffected;
  }
  console.info(`Masked ${changed} account name(s).`);
}

main().catch((err) => {
  console.error("mask-account-ibans failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
