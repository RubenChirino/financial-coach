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

  it("names the file a relative target opens from the working directory", () => {
    expect(printableTarget("file:data/financial-coach.db", "/srv/app")).toBe(
      "file:data/financial-coach.db (/srv/app/data/financial-coach.db)",
    );
    expect(printableTarget("file:./data/fc.db", "/elsewhere")).toBe(
      "file:./data/fc.db (/elsewhere/data/fc.db)",
    );
  });

  it("prints an absolute file target as given, without its query", () => {
    expect(printableTarget("file:/srv/fc.db?mode=rwc", "/srv/app")).toBe("file:/srv/fc.db");
  });
});
