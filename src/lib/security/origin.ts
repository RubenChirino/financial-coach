/**
 * The origin the bank providers redirect back to.
 *
 * It must not come from request headers an attacker or a misconfigured proxy
 * can set (`Host`, `X-Forwarded-Proto`), or the authorization code could be
 * sent elsewhere, or over plain http. Order:
 *  1. NEXT_PUBLIC_SITE_URL, when set (hosted deployments): its origin, which
 *     must be https unless it is a loopback address.
 *  2. A loopback Host (127.0.0.1, localhost, [::1], with any port): the local
 *     app, over http.
 *  3. Any other Host: https only, never http.
 */

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.test(host);
}

export function callbackOrigin(opts: { siteUrl?: string | null; host?: string | null }): string {
  if (opts.siteUrl) {
    const url = new URL(opts.siteUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopbackHost(url.host))) {
      throw new Error("NEXT_PUBLIC_SITE_URL must use https");
    }
    return url.origin;
  }
  const host = (opts.host ?? "").trim();
  if (!host || !/^[A-Za-z0-9.\-[\]:]+$/.test(host)) throw new Error("invalid host");
  return isLoopbackHost(host) ? `http://${host}` : `https://${host}`;
}
