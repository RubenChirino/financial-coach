import { describe, expect, it, vi } from "vitest";
import {
  describeKeyExchange,
  opensslVersion,
  PQ_TLS_GROUP,
  pqVerdict,
  runtimeSupportsPqTls,
  warnIfNoPqTls,
} from "./pq-tls";

describe("post-quantum TLS runtime check", () => {
  it("parses OpenSSL versions", () => {
    expect(opensslVersion("3.5.1")).toEqual([3, 5]);
    expect(opensslVersion("3.0.15+quic")).toEqual([3, 0]);
    expect(opensslVersion(undefined)).toBeNull();
    expect(opensslVersion("garbage")).toBeNull();
  });

  // The project pins Node 24.15 (.nvmrc, the dev image), which bundles
  // OpenSSL 3.5: this asserts the runtime really can offer the hybrid group.
  it(`this runtime can negotiate ${PQ_TLS_GROUP}`, () => {
    expect(runtimeSupportsPqTls()).toBe(true);
  });

  it("does not warn on a capable runtime", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfNoPqTls();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("pqVerdict", () => {
  // The shape Node 24.15 returns for X25519MLKEM768: every field present, all undefined.
  const nodeHybrid = { type: undefined, name: undefined, size: undefined };
  const hybrid = { ok: true as const, detail: "TLSv1.3", kx: describeKeyExchange(nodeHybrid) };
  const x25519 = {
    ok: true as const,
    detail: "TLSv1.3",
    kx: describeKeyExchange({ type: "ECDH", name: "X25519", size: 253 }),
  };
  const ffdhe = {
    ok: true as const,
    detail: "TLSv1.3",
    kx: describeKeyExchange({ type: "DH", size: 2048 }),
  };
  const timeout = { ok: false as const, detail: "timeout" };
  const alert = { ok: false as const, detail: "ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE" };

  it("names classical groups and recognises the hybrid by Node's empty answer", () => {
    expect(describeKeyExchange({ type: "ECDH", name: "secp384r1", size: 384 })).toEqual({
      kind: "classical",
      name: "secp384r1",
    });
    expect(describeKeyExchange({ type: "DH", size: 2048 })).toEqual({
      kind: "classical",
      name: "DH 2048-bit",
    });
    expect(describeKeyExchange(nodeHybrid)).toEqual({ kind: "hybrid" });
    expect(describeKeyExchange({})).toEqual({ kind: "hybrid" });
    expect(describeKeyExchange(null)).toEqual({ kind: "unknown" });
    expect(describeKeyExchange({ type: "ECDH" })).toEqual({ kind: "unknown" });
  });

  it("is PQ only when the default handshake picked the hybrid and the hybrid alone works", () => {
    expect(
      pqVerdict({ ok: true, detail: "TLSv1.3", kx: { kind: "unknown" } }, hybrid).verdict,
    ).toBe("PQ");
  });

  it("is NO when the default handshake picked a classical group, finite-field DH included", () => {
    expect(pqVerdict(alert, x25519).verdict).toBe("NO");
    expect(pqVerdict(timeout, ffdhe).verdict).toBe("NO");
    expect(pqVerdict(timeout, ffdhe).detail).toContain("DH 2048-bit");
  });

  it("is unknown, not NO, when the hybrid-only handshake times out and the default is not classical", () => {
    expect(pqVerdict(timeout, hybrid).verdict).toBe("??");
    expect(
      pqVerdict(timeout, { ok: true, detail: "TLSv1.3", kx: { kind: "unknown" } }).verdict,
    ).toBe("??");
  });

  it("is unknown when only the default handshake fails, even if the hybrid alone works", () => {
    const ok = { ok: true as const, detail: "TLSv1.3", kx: { kind: "unknown" as const } };
    expect(pqVerdict(ok, timeout).verdict).toBe("??");
  });

  it("is unknown when both handshakes fail", () => {
    expect(pqVerdict(timeout, timeout).verdict).toBe("??");
  });
});
