import "./load-env";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { applyMigrations } from "../src/db/migrator";
import { seedDefaultCategories } from "../src/db/seed-categories";
import { seedDefaultRules } from "../src/db/seed-rules";
import { printableTarget } from "./db-target";

/**
 * Apply pending migrations, then the default categories and rules. Each
 * migration is one atomic batch — see `src/db/migrator.ts`.
 *
 * The database it will update is printed before anything is opened.
 * `--print-target` prints only that and exits, so the target can be checked
 * (after a restore, say) before any write.
 */

function resolveUrl(url: string): string {
  if (
    url.startsWith("libsql:") ||
    url.startsWith("file:") ||
    url.startsWith("http:") ||
    url.startsWith("https:")
  ) {
    return url;
  }
  return `file:${url}`;
}

async function main() {
  const dataDir = path.resolve(process.cwd(), "data");
  const rawUrl = process.env.DATABASE_URL ?? path.join(dataDir, "financial-coach.db");
  const url = resolveUrl(rawUrl);
  console.info(`database: ${printableTarget(url)}`);
  if (process.argv.includes("--print-target")) return;

  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const client = createClient({
    url,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  if (url.startsWith("file:")) {
    await client.executeMultiple("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }

  const applied = await applyMigrations(client, path.resolve(process.cwd(), "src/db/migrations"));
  for (const tag of applied) console.info(`  → applied ${tag}`);

  const db = drizzle(client);
  await seedDefaultCategories(db as unknown as Parameters<typeof seedDefaultCategories>[0]);
  await seedDefaultRules(db as unknown as Parameters<typeof seedDefaultRules>[0]);

  console.info(`✓ migrations applied; database at ${printableTarget(url)}`);
  client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
