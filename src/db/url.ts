/**
 * Normalize the configured DATABASE_URL into a libSQL-acceptable URL.
 * - `libsql://...` / `https://...`  → remote Turso over TLS, used as-is
 * - `http://...`                     → only for a loopback server (a local
 *   `sqld`): anywhere else the auth token and all data would cross the
 *   network unencrypted, so it is refused
 * - `file:...` / `:memory:`          → local, used as-is
 * - any other value                  → assumed to be a filesystem path
 */
export function resolveDbUrl(url: string): string {
  if (url.startsWith("http:")) {
    const host = new URL(url).hostname;
    if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host)) {
      throw new Error(
        "DATABASE_URL uses plain http to a remote host; use libsql:// or https:// (TLS).",
      );
    }
    return url;
  }
  if (
    url.startsWith("libsql:") ||
    url.startsWith("file:") ||
    url.startsWith("https:") ||
    url === ":memory:"
  ) {
    return url;
  }
  return `file:${url}`;
}
