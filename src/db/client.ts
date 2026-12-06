import "server-only";

import path from "node:path";
import { type Client, createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { ensurePrivateFiles } from "./private-files";
import * as schema from "./schema";
import { localFilePath, resolveDbUrl } from "./url";

const DATA_DIR = path.resolve(process.cwd(), "data");
const RAW_URL = process.env.DATABASE_URL ?? path.join(DATA_DIR, "financial-coach.db");

const DB_URL = resolveDbUrl(RAW_URL);
const DB_FILE = localFilePath(DB_URL);
const IS_LOCAL_FILE = DB_FILE !== null;

declare global {
  var __libsqlClient: Client | undefined;
}

/** How long a local write waits for another connection's lock before SQLITE_BUSY. */
const BUSY_TIMEOUT_MS = 5000;

/**
 * Connection settings, and why they are set where they are. The local client
 * keeps a pool of connections (a transaction borrows its own), so a per-
 * connection PRAGMA run once reaches only one of them:
 *  - busy timeout: libSQL's `timeout` option, which it applies to every
 *    pooled connection (a `PRAGMA busy_timeout` left the others at 0);
 *  - foreign keys: on by default on every libSQL connection;
 *  - WAL: a property of the database file, so setting it once is enough. It
 *    is the first request on the client, and the pool serves requests in
 *    order, so nothing runs before it.
 */
function createConnection(): Client {
  if (DB_FILE !== null) ensurePrivateFiles(DATA_DIR, DB_FILE);
  const client = createClient({
    url: DB_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
    timeout: BUSY_TIMEOUT_MS,
  });
  if (IS_LOCAL_FILE) {
    client.execute("PRAGMA journal_mode = WAL").catch((err) => {
      console.error("could not enable WAL", err);
    });
  }
  return client;
}

const libsqlClient = globalThis.__libsqlClient ?? createConnection();
if (process.env.NODE_ENV !== "production") globalThis.__libsqlClient = libsqlClient;

export const db = drizzle(libsqlClient, { schema });
export type DB = typeof db;
export { libsqlClient as client };
/** Local-file path when DATABASE_URL points at a file, otherwise null. */
export const localDbPath: string | null = DB_FILE;
