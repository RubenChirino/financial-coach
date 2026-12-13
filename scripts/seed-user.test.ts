import { describe, expect, it } from "vitest";
import { seedUserQuery } from "./seed-user";

describe("seedUserQuery", () => {
  it("picks the owner when SEED_USER_ID is unset", () => {
    const q = seedUserQuery(undefined);
    expect("error" in q).toBe(false);
    expect("where" in q && q.where).toBeFalsy();
    expect(seedUserQuery("")).toEqual(q);
  });

  it("picks the person it names", () => {
    const q = seedUserQuery("7");
    expect("error" in q).toBe(false);
    expect("where" in q && q.where).toBeTruthy();
  });

  it("refuses anything but a positive whole number", () => {
    for (const raw of ["0", "-1", "1.5", "abc", "1; drop table users"]) {
      expect(seedUserQuery(raw)).toHaveProperty("error");
    }
  });
});
