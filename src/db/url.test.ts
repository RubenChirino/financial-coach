import { describe, expect, it } from "vitest";
import { resolveDbUrl } from "./url";

describe("DATABASE_URL", () => {
  it("keeps TLS and local URLs, and treats bare paths as files", () => {
    expect(resolveDbUrl("libsql://db-org.turso.io")).toBe("libsql://db-org.turso.io");
    expect(resolveDbUrl("https://db-org.turso.io")).toBe("https://db-org.turso.io");
    expect(resolveDbUrl("file:data/x.db")).toBe("file:data/x.db");
    expect(resolveDbUrl(":memory:")).toBe(":memory:");
    expect(resolveDbUrl("/app/data/financial-coach.db")).toBe("file:/app/data/financial-coach.db");
  });

  it("allows plain http only to a loopback server", () => {
    expect(resolveDbUrl("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
    expect(resolveDbUrl("http://localhost:8080")).toBe("http://localhost:8080");
    expect(() => resolveDbUrl("http://db-org.turso.io")).toThrow(/plain http/);
    expect(() => resolveDbUrl("http://127.0.0.1.evil.test")).toThrow(/plain http/);
  });
});
