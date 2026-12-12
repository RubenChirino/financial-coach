import { describe, expect, it } from "vitest";
import { computeSizing, NO_DEBTS, type SizingInputs } from "./sizing";

const inputs = (over: Partial<SizingInputs> = {}): SizingInputs => ({
  liquidCents: 3_000_000,
  byPurpose: { spending: 1_000_000, emergency: 500_000, savings: 1_500_000 },
  unconvertedAccounts: 0,
  monthsOfData: 6,
  monthsUnconverted: 0,
  avgMonthlyExpenseCents: 200_000,
  avgMonthlyIncomeCents: 300_000,
  incomeCv: 0.05,
  monthlySurplusCents: 100_000,
  goalsReserveCents: 0,
  goalsReserved: 0,
  goalsUnconverted: 0,
  debts: NO_DEBTS,
  profile: { dependents: "none", riskTolerance: "hold", horizon: "7_15y" },
  emergencyMonthsOverride: null,
  maxDeployBps: null,
  monthlyContributionBps: null,
  monthlyExpenseOverrideCents: null,
  monthlyIncomeOverrideCents: null,
  deployFixedCents: null,
  contributionFixedCents: null,
  ...over,
});

describe("computeSizing", () => {
  it("says which estimate rests on an incomplete history until all three are typed", () => {
    const spending = { monthsUnconverted: 1 };
    const income = { ...spending, monthlyExpenseOverrideCents: 200_000 };
    const emergency = { ...income, monthlyIncomeOverrideCents: 300_000 };
    const estimate = (over: Partial<SizingInputs>) => computeSizing(inputs(over));
    expect(estimate(spending).incompleteEstimate).toBe("spending");
    expect(estimate(income).incompleteEstimate).toBe("income");
    expect(estimate(emergency).incompleteEstimate).toBe("emergency_months");
    // The history does move the target then.
    expect(estimate({ ...emergency, incomeCv: 0.9 }).emergencyTargetCents).toBeGreaterThan(
      estimate(emergency).emergencyTargetCents,
    );
    expect(estimate({ ...emergency, emergencyMonthsOverride: 4 }).incompleteEstimate).toBeNull();
    expect(estimate({}).incompleteEstimate).toBeNull();
    // Already at the most months: no income history could move the target.
    const capped = { dependents: "1_2", riskTolerance: "sell_all", horizon: "7_15y" } as const;
    expect(estimate({ ...emergency, profile: capped }).incompleteEstimate).toBeNull();
  });

  it("doesn't blame the income estimate while there is too little history to use one", () => {
    const short = computeSizing(
      inputs({ monthsOfData: 2, monthsUnconverted: 1, monthlyExpenseOverrideCents: 200_000 }),
    );
    expect(short.incompleteEstimate).toBe("emergency_months");
    const typed = computeSizing(
      inputs({
        monthsOfData: 2,
        monthsUnconverted: 1,
        monthlyExpenseOverrideCents: 200_000,
        emergencyMonthsOverride: 4,
      }),
    );
    expect(typed.incompleteEstimate).toBeNull();
  });

  it("invests fixed amounts instead of shares when they're set", () => {
    const s = computeSizing(
      inputs({ deployFixedCents: 500_000, contributionFixedCents: 30_000, maxDeployBps: 1_000 }),
    );
    expect(s).toMatchObject({
      deployFixedCents: 500_000,
      deployCapped: false,
      deployableCents: 500_000,
      contributionFixedCents: 30_000,
      contributionCapped: false,
      monthlyContributionCents: 30_000,
    });
  });

  it("caps fixed amounts at the money available and the surplus after debts", () => {
    const s = computeSizing(
      inputs({
        deployFixedCents: 9_000_000,
        contributionFixedCents: 90_000,
        debts: { ...NO_DEBTS, count: 1, totalCents: 500_000, monthlyPaymentCents: 40_000 },
      }),
    );
    expect(s).toMatchObject({
      deployableCents: 2_200_000,
      deployCapped: true,
      // Surplus 100,000 − 40,000 for debts leaves 60,000.
      monthlyContributionCents: 60_000,
      contributionCapped: true,
    });
  });

  it("fixed amounts still wait for the guards", () => {
    const s = computeSizing(
      inputs({ monthsOfData: 1, deployFixedCents: 100_000, contributionFixedCents: 10_000 }),
    );
    expect(s).toMatchObject({
      guard: "insufficient_data",
      deployableCents: 0,
      deployCapped: false,
      monthlyContributionCents: 0,
      contributionCapped: false,
    });
  });

  it("uses typed spending and income instead of the estimates", () => {
    const s = computeSizing(
      inputs({ monthlyExpenseOverrideCents: 100_000, monthlyIncomeOverrideCents: 250_000 }),
    );
    expect(s).toMatchObject({
      guard: null,
      expenseOverridden: true,
      incomeOverridden: true,
      avgMonthlyExpenseCents: 100_000,
      emergencyTargetCents: 300_000,
      bufferCents: 100_000,
      monthlySurplusCents: 150_000,
      surplusKnown: true,
      monthlyContributionCents: 75_000,
    });
  });

  it("lets typed spending stand in for missing history, with no monthly amount without income", () => {
    const s = computeSizing(
      inputs({
        monthsOfData: 0,
        avgMonthlyExpenseCents: 0,
        avgMonthlyIncomeCents: 0,
        monthlySurplusCents: 0,
        incomeCv: null,
        monthlyExpenseOverrideCents: 200_000,
      }),
    );
    expect(s).toMatchObject({
      guard: null,
      emergencyTargetCents: 600_000,
      deployableCents: 3_000_000 - 600_000 - 200_000,
      surplusKnown: false,
      monthlyContributionCents: 0,
    });
    const withIncome = computeSizing(
      inputs({
        monthsOfData: 0,
        monthlySurplusCents: 0,
        monthlyExpenseOverrideCents: 200_000,
        monthlyIncomeOverrideCents: 260_000,
      }),
    );
    expect(withIncome).toMatchObject({ surplusKnown: true, monthlyContributionCents: 30_000 });
  });

  it("with history, typed spending is taken from the estimated income", () => {
    const s = computeSizing(inputs({ monthlyExpenseOverrideCents: 250_000 }));
    expect(s).toMatchObject({ monthlySurplusCents: 50_000, monthlyContributionCents: 25_000 });
  });

  it("typed income alone doesn't lift the missing-history guard", () => {
    const s = computeSizing(inputs({ monthsOfData: 1, monthlyIncomeOverrideCents: 300_000 }));
    expect(s.guard).toBe("insufficient_data");
  });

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

  it("never deploys a negative amount", () => {
    const s = computeSizing(inputs({ goalsReserveCents: 5_000_000 }));
    expect(s.guard).toBeNull();
    expect(s.deployableCents).toBe(0);
    expect(computeSizing(inputs({ monthlySurplusCents: -5_000 })).monthlyContributionCents).toBe(0);
  });

  it("keeps everything marked as the emergency fund, even past the target", () => {
    const s = computeSizing(
      inputs({ byPurpose: { spending: 1_000_000, emergency: 1_000_000, savings: 1_000_000 } }),
    );
    expect(s.emergencyTargetCents).toBe(600_000);
    expect(s.emergencyReserveCents).toBe(1_000_000);
    expect(s.availableCents).toBe(3_000_000 - 1_000_000 - 200_000);
    // Below the target the target still applies.
    expect(computeSizing(inputs()).emergencyReserveCents).toBe(600_000);
  });

  it("puts expensive debt before everything, even without history", () => {
    const debts = {
      count: 1,
      totalCents: 400_000,
      expensiveCents: 400_000,
      monthlyPaymentCents: 50_000,
    };
    for (const s of [
      computeSizing(inputs({ debts })),
      computeSizing(inputs({ debts, monthsOfData: 0 })),
    ]) {
      expect(s).toMatchObject({
        guard: "pay_debt_first",
        debtNotice: false,
        deployableCents: 0,
        monthlyContributionCents: 0,
      });
    }
  });

  it("invests around cheap debt, after its monthly payment", () => {
    const debts = {
      count: 1,
      totalCents: 9_000_000,
      expensiveCents: 0,
      monthlyPaymentCents: 40_000,
    };
    const s = computeSizing(inputs({ debts }));
    expect(s).toMatchObject({ guard: null, debtNotice: true, investableSurplusCents: 60_000 });
    expect(s.monthlyContributionCents).toBe(30_000);
    expect(s.deployableCents).toBe(2_200_000);
    const all = { ...debts, monthlyPaymentCents: 150_000 };
    expect(computeSizing(inputs({ debts: all })).monthlyContributionCents).toBe(0);
  });
});
