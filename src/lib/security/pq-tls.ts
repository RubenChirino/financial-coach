import tls from "node:tls";

/**
 * Post-quantum key exchange for outbound TLS.
 *
 * Node.js 24.5+ (OpenSSL 3.5) offers the hybrid X25519MLKEM768 group (RFC
 * 10024: X25519 + ML-KEM-768, FIPS 203) by default, next to the classical
 * groups. A server that supports it negotiates it; one that doesn't falls back
 * to X25519, which a future quantum computer could break ("harvest now,
 * decrypt later"). Which servers do is checked with `scripts/pq-tls-check.ts`,
 * not assumed. We don't force PQ-only: that would cut off every provider that
 * hasn't deployed it yet.
 */

export const PQ_TLS_GROUP = "X25519MLKEM768";

/** Parse "3.5.1" / "3.0.15+quic" into [major, minor]. */
export function opensslVersion(version: string | undefined): [number, number] | null {
  const m = /^(\d+)\.(\d+)/.exec(version ?? "");
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** True when this runtime can negotiate X25519MLKEM768 at all. */
export function runtimeSupportsPqTls(): boolean {
  const v = opensslVersion(process.versions.openssl);
  if (!v || v[0] < 3 || (v[0] === 3 && v[1] < 5)) return false;
  try {
    tls.createSecureContext({ ecdhCurve: PQ_TLS_GROUP });
    return true;
  } catch {
    return false;
  }
}

/** Startup check: warn (never fail) when outbound TLS can't be post-quantum. */
export function warnIfNoPqTls(): void {
  if (runtimeSupportsPqTls()) return;
  console.warn(
    `[security] This Node.js runtime (OpenSSL ${process.versions.openssl ?? "unknown"}) can't ` +
      `negotiate ${PQ_TLS_GROUP}: outbound TLS uses classical key exchange only. ` +
      "Use Node.js 24.5 or later.",
  );
}
