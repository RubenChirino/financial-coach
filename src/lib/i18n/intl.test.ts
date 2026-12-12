import { describe, expect, it } from "vitest";
import { intlLocaleFor } from "./intl";

describe("intlLocaleFor", () => {
  it("maps app locales to one Intl locale each", () => {
    expect(intlLocaleFor("es")).toBe("es-ES");
    expect(intlLocaleFor("en")).toBe("en-GB");
  });

  it("falls back to Spanish, the app's default", () => {
    expect(intlLocaleFor("fr")).toBe("es-ES");
  });
});
