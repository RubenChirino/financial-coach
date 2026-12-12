import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { loadMacro, macroState, upsertMacro } = await import("./store");
const { addDays } = await import("../exchanges");

const NOW = Date.parse("2026-12-12T10:00:00Z");
const points = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ day: addDays("2024-01-01", i), value: i }));

describe("upsertMacro", () => {
  it("stores a long series and updates revised values", async () => {
    await upsertMacro("long", points(700), NOW);
    await upsertMacro("long", [{ day: "2024-01-01", value: 9 }], NOW + 1);
    const stored = (await loadMacro("2024-01-01")).get("long");
    expect(stored).toHaveLength(700);
    expect(stored?.[0]).toEqual({ day: "2024-01-01", value: 9 });
    expect(await upsertMacro("none", [], NOW)).toBe(0);
  });

  it("stores nothing when a later part fails, so the series doesn't count as fresh", async () => {
    const bad = points(700).map((p, i) =>
      i === 650 ? { ...p, value: null as unknown as number } : p,
    );
    await expect(upsertMacro("broken", bad, NOW)).rejects.toThrow();
    expect((await macroState()).has("broken")).toBe(false);
  });
});
