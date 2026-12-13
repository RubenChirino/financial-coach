import { describe, expect, it } from "vitest";
import { printableTarget } from "./db-target";

describe("printableTarget", () => {
  it("drops credentials and the query string, keeping scheme, host and path", () => {
    expect(printableTarget("libsql://db-org.turso.io?authToken=secret.token")).toBe(
      "libsql://db-org.turso.io",
    );
    expect(printableTarget("https://user:pass@db.example.com/main?authToken=x#frag")).toBe(
      "https://db.example.com/main",
    );
  });

  it("keeps a file target as given, relative or absolute", () => {
    expect(printableTarget("file:data/financial-coach.db")).toBe("file:data/financial-coach.db");
    expect(printableTarget("file:/srv/fc.db?mode=rwc")).toBe("file:/srv/fc.db");
  });
});
