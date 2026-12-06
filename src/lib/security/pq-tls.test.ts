import { describe, expect, it, vi } from "vitest";
import { opensslVersion, PQ_TLS_GROUP, runtimeSupportsPqTls, warnIfNoPqTls } from "./pq-tls";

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
