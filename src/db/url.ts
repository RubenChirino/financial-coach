const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const PLAINTEXT_ERROR =
  "DATABASE_URL uses plain http to a remote host; use libsql:// or https:// (TLS).";

function isLoopback(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Normalize the configured DATABASE_URL into a libSQL-acceptable URL.
 * - `libsql://...` / `https://...`  → remote Turso over TLS, used as-is
 * - `http://...` / `ws://...`, or `libsql://...?tls=0` (which @libsql/client
 *   turns into plain http or ws) → only for a loopback server (a local
 *   `sqld`): anywhere else the auth token and all data would cross the
 *   network unencrypted, so it is refused
 * - `file:...` / `:memory:`          → local, used as-is
 * - any other value                  → assumed to be a filesystem path
 */
export function resolveDbUrl(url: string): string {
  if (url.startsWith("http:") || url.startsWith("ws:")) {
    if (!isLoopback(new URL(url))) throw new Error(PLAINTEXT_ERROR);
    return url;
  }
  if (url.startsWith("libsql:")) {
    const parsed = new URL(url);
    if (parsed.searchParams.get("tls") === "0" && !isLoopback(parsed)) {
      throw new Error(PLAINTEXT_ERROR);
    }
    return url;
  }
  if (url.startsWith("file:") || url.startsWith("https:") || url === ":memory:") {
    return url;
  }
  return `file:${url}`;
}

/**
 * The filesystem path of a resolved `file:` URL, without the query string or
 * fragment libSQL accepts after it; null for anything that isn't a local file
 * (remote URLs, `:memory:`, `file::memory:`).
 */
export function localFilePath(dbUrl: string): string | null {
  if (!dbUrl.startsWith("file:")) return null;
  const filePath = dbUrl.slice("file:".length).replace(/[?#].*$/, "");
  if (filePath === "" || filePath === ":memory:") return null;
  return filePath;
}
