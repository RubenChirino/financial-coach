import { describe, expect, it } from "vitest";
import { localFilePath, resolveDbUrl } from "./url";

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

  it("refuses libsql:// with tls=0 and plain ws:// to a remote host", () => {
    expect(() => resolveDbUrl("libsql://db.example.test:8080?tls=0")).toThrow(/plain http/);
    expect(() => resolveDbUrl("ws://db.example.test:8080")).toThrow(/plain http/);
    expect(resolveDbUrl("libsql://127.0.0.1:8080?tls=0")).toBe("libsql://127.0.0.1:8080?tls=0");
    expect(resolveDbUrl("ws://localhost:8080")).toBe("ws://localhost:8080");
    expect(resolveDbUrl("libsql://db-org.turso.io?tls=1")).toBe("libsql://db-org.turso.io?tls=1");
  });
});

describe("localFilePath", () => {
  it("drops the scheme and any query, and has no path for memory or remote URLs", () => {
    expect(localFilePath("file:/srv/coach/x.db")).toBe("/srv/coach/x.db");
    expect(localFilePath("file:data/x.db?mode=rwc")).toBe("data/x.db");
    expect(localFilePath("file::memory:")).toBeNull();
    expect(localFilePath(":memory:")).toBeNull();
    expect(localFilePath("libsql://db-org.turso.io")).toBeNull();
  });
});
