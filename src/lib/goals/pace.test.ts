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

it("goalTotals adds up the goals and what their deadlines need", () => {
  const goals = [goal(1_000, 1_000), goal(2_000, 500, "2026-12-31"), goal(5_000, 0)];
  expect(goalTotals(goals, NOW)).toEqual({
    savedCents: 1_500,
    targetCents: 8_000,
    reached: 1,
    monthlyCents: 1_500,
  });
  expect(goalTotals([goal(5_000, 0)], NOW).monthlyCents).toBeNull();
});
