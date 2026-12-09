import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps a Tides size next to a Tides colour", () => {
    expect(cn("text-hero text-ink-1")).toBe("text-hero text-ink-1");
    expect(cn("text-callout", "text-gain")).toBe("text-callout text-gain");
  });

  it("still lets a later size replace an earlier one", () => {
    expect(cn("text-callout", "text-headline")).toBe("text-headline");
    expect(cn("text-sm", "text-caption")).toBe("text-caption");
  });

  it("still lets a later colour replace an earlier one", () => {
    expect(cn("text-ink-1", "text-ink-3")).toBe("text-ink-3");
  });
});
