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
    // @libsql/client reads every `tls` parameter and keeps the last one, and
    // only "1" means TLS: `?tls=1&tls=0` or `?tls=false` is plaintext too.
    const tls = parsed.searchParams.getAll("tls").at(-1);
    if (tls !== undefined && tls !== "1" && !isLoopback(parsed)) {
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
 * The filesystem path the libSQL driver opens for a resolved `file:` URL, or
 * null for anything that isn't a local file (remote URLs, `:memory:`,
 * `file::memory:`). Parsed as @libsql/core does: an optional `//authority`
 * (the driver accepts only an empty one or `localhost`), the path up to `?`
 * or `#`, then percent-decoded, so `file:/srv/bank%20data.db` is
 * `/srv/bank data.db`. Throws on malformed percent encoding, as the driver
 * would.
 */
export function localFilePath(dbUrl: string): string | null {
  if (!dbUrl.startsWith("file:")) return null;
  let rest = dbUrl.slice("file:".length);
  if (rest.startsWith("//")) {
    const end = rest.slice(2).search(/[/?#]/);
    rest = end < 0 ? "" : rest.slice(2 + end);
  }
  const filePath = decodeURIComponent(rest.replace(/[?#].*$/, ""));
  if (filePath === "" || filePath === ":memory:") return null;
  return filePath;
}
