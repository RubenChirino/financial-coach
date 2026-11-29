import { ProviderError } from "./http";

type Sleep = (ms: number) => Promise<void>;

const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces calls to one provider at least `minIntervalMs` apart, honours a
 * provider's Retry-After, and caps how many calls one run may make (so a
 * catch-up after days offline cannot turn into a burst).
 */
export class Throttle {
  private nextAt = 0;
  private used = 0;

  constructor(
    private readonly minIntervalMs: number,
    private readonly budget: number = Number.POSITIVE_INFINITY,
    private readonly now: () => number = Date.now,
    private readonly sleep: Sleep = realSleep,
  ) {}

  /** Waits for the next slot, or throws `rate_limited` once the budget is spent. */
  async take(): Promise<void> {
    if (this.used >= this.budget) {
      throw new ProviderError("rate_limited", "request budget for this run is used up");
    }
    this.used += 1;
    const now = this.now();
    const wait = Math.max(0, this.nextAt - now);
    this.nextAt = Math.max(now, this.nextAt) + this.minIntervalMs;
    if (wait > 0) await this.sleep(wait);
  }

  /** Pushes the next slot back, e.g. after a 429 with Retry-After. */
  backoff(ms: number): void {
    this.nextAt = Math.max(this.nextAt, this.now() + ms);
  }

  get remaining(): number {
    return Math.max(0, this.budget - this.used);
  }
}

/**
 * Runs `fn`, retrying once after a transient failure (`unavailable`, or a
 * `rate_limited` that says how long to wait, up to `maxWaitMs`).
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxWaitMs?: number; sleep?: Sleep } = {},
): Promise<T> {
  const maxWaitMs = options.maxWaitMs ?? 30_000;
  const sleep = options.sleep ?? realSleep;
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    if (err.code === "unavailable") {
      await sleep(1_000);
      return fn();
    }
    if (err.code === "rate_limited" && err.retryAfterMs !== null && err.retryAfterMs <= maxWaitMs) {
      await sleep(err.retryAfterMs);
      return fn();
    }
    throw err;
  }
}
