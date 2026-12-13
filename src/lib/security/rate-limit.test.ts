import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetAll, checkAttempt, recordFailure, SHARED_POLICY } from "./rate-limit";

const BUCKET = "test";
const MINUTE = 60_000;

function fail(times: number, policy?: typeof SHARED_POLICY) {
  for (let i = 0; i < times; i++) recordFailure(BUCKET, policy);
}

beforeEach(() => {
  _resetAll();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the shared policy", () => {
  it("backs off at the tenth failure", () => {
    fail(9, SHARED_POLICY);
    expect(checkAttempt(BUCKET).allowed).toBe(true);
    fail(1, SHARED_POLICY);
    expect(checkAttempt(BUCKET).allowed).toBe(false);
  });

  it("forgets old failures after a quiet spell, so they don't add up for ever", () => {
    fail(9, SHARED_POLICY);
    vi.advanceTimersByTime(SHARED_POLICY.forgetAfterMs! + 1);
    fail(9, SHARED_POLICY);
    expect(checkAttempt(BUCKET).allowed).toBe(true);
  });

  it("keeps counting while failures keep coming", () => {
    for (let i = 0; i < 10; i++) {
      fail(1, SHARED_POLICY);
      if (i < 9) vi.advanceTimersByTime(10 * MINUTE);
    }
    expect(checkAttempt(BUCKET).allowed).toBe(false);
  });
});

describe("the default policy", () => {
  it("keeps failures until a success clears them", () => {
    fail(3);
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    fail(1);
    expect(checkAttempt(BUCKET).allowed).toBe(false);
  });
});
