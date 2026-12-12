import { describe, expect, it } from "vitest";
import { countdown, goalPace, goalTotals } from "./pace";

const NOW = new Date("2026-12-11T18:00:00Z");
const goal = (targetCents: number, savedCents: number, deadline?: string) => ({
  targetCents,
  savedCents,
  deadline: deadline ? new Date(`${deadline}T00:00:00Z`) : null,
});

describe("goalPace", () => {
  it("spreads what's left over the months to the deadline", () => {
    const p = goalPace(goal(120_000, 0, "2027-12-11"), NOW);
    expect(p).toMatchObject({ ratio: 0, done: false, leftCents: 120_000, daysLeft: 365 });
    expect(p.monthlyCents).toBeGreaterThanOrEqual(10_000);
    expect(p.monthlyCents).toBeLessThan(10_010);
  });

  it("asks for all of it in the last month, also on the day itself", () => {
    expect(goalPace(goal(1_000, 400, "2026-12-20"), NOW).monthlyCents).toBe(600);
    expect(goalPace(goal(1_000, 400, "2026-12-11"), NOW)).toMatchObject({
      daysLeft: 0,
      monthlyCents: 600,
    });
  });

  it("asks for nothing without a deadline, after it, or when done", () => {
    expect(goalPace(goal(1_000, 400), NOW)).toMatchObject({ daysLeft: null, monthlyCents: null });
    expect(goalPace(goal(1_000, 400, "2026-12-10"), NOW)).toMatchObject({
      daysLeft: -1,
      monthlyCents: null,
    });
    expect(goalPace(goal(1_000, 1_200, "2027-12-10"), NOW)).toMatchObject({
      ratio: 1,
      done: true,
      leftCents: 0,
      monthlyCents: null,
    });
  });
});

it("countdown switches from days to months", () => {
  expect(countdown(1)).toEqual({ unit: "days", count: 1 });
  expect(countdown(59)).toEqual({ unit: "days", count: 59 });
  expect(countdown(60)).toEqual({ unit: "months", count: 2 });
  expect(countdown(365)).toEqual({ unit: "months", count: 12 });
});

describe("goalTotals", () => {
  const eur = (...args: Parameters<typeof goal>) => ({ ...goal(...args), currency: "EUR" });

  it("adds up the goals and what their deadlines need", () => {
    const goals = [eur(1_000, 1_000), eur(2_000, 500, "2026-12-31"), eur(5_000, 0)];
    expect(goalTotals(goals, NOW, "EUR", {})).toEqual({
      savedCents: 1_500,
      targetCents: 8_000,
      counted: 3,
      unconverted: [],
      reached: 1,
      monthlyCents: 1_500,
      monthlyUnconverted: [],
    });
    expect(goalTotals([eur(5_000, 0)], NOW, "EUR", {}).monthlyCents).toBeNull();
  });

  it("converts each goal from its own currency", () => {
    const usd = { ...goal(10_000, 2_500, "2026-12-31"), currency: "usd" };
    expect(goalTotals([eur(1_000, 0, "2026-12-31"), usd], NOW, "EUR", { USD: 0.8 })).toMatchObject({
      savedCents: 2_000,
      targetCents: 9_000,
      // €10 and the $75 left, €60: as raw cents it would ask for 8,500.
      monthlyCents: 7_000,
    });
  });

  it("leaves out a goal without a rate, and says when its deadline is missing", () => {
    const gbp = { ...goal(10_000, 2_500), currency: "GBP" };
    const open = goalTotals([eur(1_000, 400, "2026-12-31"), gbp], NOW, "EUR", {});
    expect(open).toMatchObject({ savedCents: 400, targetCents: 1_000, counted: 1 });
    expect([open.unconverted, open.monthlyCents, open.monthlyUnconverted]).toEqual([
      ["GBP"],
      600,
      [],
    ]);
    const due = goalTotals([{ ...gbp, ...goal(10_000, 2_500, "2026-12-31") }], NOW, "EUR", {});
    expect([due.counted, due.monthlyCents, due.monthlyUnconverted]).toEqual([0, null, ["GBP"]]);
    // Reached is reached in any currency.
    const done = { ...goal(1_000, 1_000), currency: "GBP" };
    expect(goalTotals([done], NOW, "EUR", {}).reached).toBe(1);
  });
});
