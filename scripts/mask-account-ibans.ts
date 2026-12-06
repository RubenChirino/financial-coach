import "./load-env";
import path from "node:path";
import { createClient } from "@libsql/client";
import { resolveDbUrl } from "../src/db/url";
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
 * finds the masked account by name (with an empty digest) and fills it in.
 *
 * Usage
 * -----
 *   # dry run: prints how many names would change (never the IBANs), writes nothing
 *   docker compose run --rm dev pnpm tsx scripts/mask-account-ibans.ts
 *
 *   # apply
 *   docker compose run --rm dev pnpm tsx scripts/mask-account-ibans.ts --apply
 *
 * Idempotent: a masked name no longer looks like an IBAN, so a second run
 * finds nothing. Each UPDATE is guarded on the old name.
 */

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const dataDir = path.resolve(process.cwd(), "data");
  const url = resolveDbUrl(process.env.DATABASE_URL ?? path.join(dataDir, "financial-coach.db"));
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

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
