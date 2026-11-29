import { describe, expect, it } from "vitest";
import { computeSizing, type SizingInputs } from "./sizing";

const inputs = (over: Partial<SizingInputs> = {}): SizingInputs => ({
  liquidCents: 3_000_000,
  unconvertedAccounts: 0,
  monthsOfData: 6,
  avgMonthlyExpenseCents: 200_000,
  avgMonthlyIncomeCents: 300_000,
  incomeCv: 0.05,
  monthlySurplusCents: 100_000,
  goalsReserveCents: 0,
  goalsReserved: 0,
  loanCount: 0,
  profile: { dependents: "none", riskTolerance: "hold", horizon: "7_15y" },
  emergencyMonthsOverride: null,
  maxDeployBps: null,
  monthlyContributionBps: null,
  ...over,
});

describe("computeSizing", () => {
  it("keeps an emergency fund and a month's buffer, and invests the rest", () => {
    const s = computeSizing(inputs());
    expect(s).toMatchObject({
      guard: null,
      emergencyMonths: 3,
      emergencyTargetCents: 600_000,
      bufferCents: 200_000,
      availableCents: 3_000_000 - 600_000 - 200_000,
      deployableCents: 2_200_000,
      monthlyContributionCents: 50_000,
      debtNotice: false,
    });
  });

  it("adds months for dependents, a cautious answer and volatile income, up to six", () => {
    const s = computeSizing(
      inputs({
        incomeCv: 0.4,
        profile: { dependents: "1_2", riskTolerance: "sell_some", horizon: "7_15y" },
      }),
    );
    expect(s.emergencyMonths).toBe(6);
    expect(s.emergencyReasons).toEqual(["dependents", "cautious", "volatile_income"]);
    expect(s.incomeVolatile).toBe(true);
    const own = computeSizing(inputs({ emergencyMonthsOverride: 9 }));
    expect(own).toMatchObject({
      emergencyMonths: 9,
      emergencyOverridden: true,
      emergencyReasons: [],
    });
  });

  it("reserves goals due soon and applies the max-deploy and contribution shares", () => {
    const s = computeSizing(
      inputs({
        goalsReserveCents: 1_000_000,
        goalsReserved: 1,
        maxDeployBps: 5_000,
        monthlyContributionBps: 2_000,
      }),
    );
    expect(s.availableCents).toBe(1_200_000);
    expect(s.deployableCents).toBe(600_000);
    expect(s.monthlyContributionCents).toBe(20_000);
  });

  it("guards: too little history, a short horizon, no emergency fund yet", () => {
    expect(computeSizing(inputs({ monthsOfData: 2 }))).toMatchObject({
      guard: "insufficient_data",
      deployableCents: 0,
      monthlyContributionCents: 0,
    });
    expect(
      computeSizing(
        inputs({ profile: { dependents: "none", riskTolerance: "hold", horizon: "1_3y" } }),
      ).guard,
    ).toBe("horizon_too_short");
    const short = computeSizing(inputs({ liquidCents: 700_000 }));
    expect(short).toMatchObject({ guard: "build_emergency_fund_first", deployableCents: 0 });
    expect(short.availableCents).toBe(-100_000);
  });

  it("never deploys a negative amount, and flags loans", () => {
    const s = computeSizing(inputs({ goalsReserveCents: 5_000_000, loanCount: 1 }));
    expect(s.guard).toBeNull();
    expect(s.deployableCents).toBe(0);
    expect(s.debtNotice).toBe(true);
    expect(computeSizing(inputs({ monthlySurplusCents: -5_000 })).monthlyContributionCents).toBe(0);
  });
});
