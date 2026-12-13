/**
 * The database target as it is safe to print: no user name, password, query
 * string or fragment (a libSQL URL can carry `?authToken=`). Scheme, host and
 * path stay, so the database can still be recognised. A `file:` target is
 * printed as given (a relative path must not turn into an absolute one).
 */
export function printableTarget(url: string): string {
  const bare = url.replace(/[?#].*$/, "");
  if (bare.startsWith("file:")) return bare;
  try {
    const u = new URL(bare);
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return bare.replace(/\/\/[^/@]*@/, "//");
  }
}
