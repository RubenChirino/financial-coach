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

/**
 * What a TLS handshake used for key exchange, from Node's
 * `getEphemeralKeyInfo()` on the client socket. Node describes classical
 * groups only: ECDH with a name (X25519, secp384r1), finite-field DH with a
 * size and no name (ffdhe2048). A hybrid group gets no description at all
 * (`type`, `name` and `size` all undefined),
 * and X25519MLKEM768 is the only hybrid in Node's default list, so an empty
 * result after a default handshake means that hybrid.
 */
export type KeyExchange =
  | { kind: "classical"; name: string }
  | { kind: "hybrid" }
  | { kind: "unknown" };

export function describeKeyExchange(
  info: { type?: string; name?: string; size?: number } | null | undefined,
): KeyExchange {
  if (info?.type === "ECDH" && info.name) return { kind: "classical", name: info.name };
  if (info?.type === "DH") return { kind: "classical", name: `DH ${info.size ?? "?"}-bit` };
  // Node 24 returns { type, name, size } all undefined for the hybrid.
  if (info && info.type == null && info.name == null) return { kind: "hybrid" };
  return { kind: "unknown" };
}

export type Handshake =
  | { ok: true; detail: string; kx: KeyExchange }
  | { ok: false; detail: string };
export type PqVerdict = "PQ" | "NO" | "??";

/**
 * The verdict for one host, from a handshake offering only X25519MLKEM768
 * (`hybridOnly`) and one with Node's default groups (`usual`, as the app
 * connects). What the default handshake picked decides: it offers the hybrid
 * first, so a classical pick means the host's default connections are
 * classical. A failed hybrid-only handshake proves nothing by itself (it
 * could be a timeout), so without a usable default result the verdict is
 * unknown.
 */
export function pqVerdict(
  hybridOnly: Handshake,
  usual: Handshake,
): { verdict: PqVerdict; detail: string } {
  const offered = hybridOnly.ok
    ? "accepts the hybrid when it is the only group"
    : `hybrid-only handshake failed (${hybridOnly.detail})`;
  if (!usual.ok) {
    return hybridOnly.ok
      ? { verdict: "PQ", detail: `${offered}; default handshake failed (${usual.detail})` }
      : { verdict: "??", detail: `unreachable: ${hybridOnly.detail} / ${usual.detail}` };
  }
  if (usual.kx.kind === "classical") {
    return { verdict: "NO", detail: `default picks ${usual.kx.name}; ${offered}` };
  }
  if (usual.kx.kind === "hybrid" && hybridOnly.ok) {
    return { verdict: "PQ", detail: `default picks ${PQ_TLS_GROUP}; ${usual.detail}` };
  }
  return { verdict: "??", detail: `default key exchange not identified; ${offered}` };
}
