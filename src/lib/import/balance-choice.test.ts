import { describe, expect, it } from "vitest";
import { movesBalanceByDefault } from "./balance-choice";

describe("movesBalanceByDefault", () => {
  it("moves an empty account's balance", () => {
    expect(movesBalanceByDefault({ balanceCents: 0, hasTransactions: false })).toBe(true);
    expect(movesBalanceByDefault({ balanceCents: 0, hasTransactions: true })).toBe(true);
  });

  it("leaves a typed-in balance alone on the first import", () => {
    expect(movesBalanceByDefault({ balanceCents: 50_000, hasTransactions: false })).toBe(false);
    expect(movesBalanceByDefault({ balanceCents: -1_200, hasTransactions: false })).toBe(false);
  });

  it("moves it once the account already has transactions", () => {
    expect(movesBalanceByDefault({ balanceCents: 50_000, hasTransactions: true })).toBe(true);
  });
});
