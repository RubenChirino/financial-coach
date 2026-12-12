import "server-only";

/**
 * Tiny in-process rate limiter for PIN-unlock attempts.
 *
 * Why a Map instead of a DB column:
 *  - The app runs on `127.0.0.1` (or the user's own machine) as one process,
 *    so distributed coordination isn't needed.
 *  - Keeping the counter in memory means a process restart resets it. That's
 *    fine: an attacker capable of restarting the Node process to clear their
 *    own backoff has already won (they're root on the box). The lockout is a
 *    timing barrier against remote brute force, not a forensic trail.
 *
 * Algorithm: exponential-backoff lockout. After N consecutive failures the
 * caller MUST wait `BACKOFF_MS[failures]` milliseconds before the next attempt
 * is even checked. The PBKDF2 hash takes ~100ms by itself; the lockout adds a
 * deliberate wall-clock barrier on top so an attacker can't parallelize.
 *
 * 10000 PIN combos × 30s/attempt at the 5th-fail tier = ~83h of grind, with
 * each failure additionally pushing the next try further out. In practice
 * the lockout becomes minutes-long after a dozen tries, which is the desired
 * UX — humans typoing get one or two retries, anything beyond that is a bot.
 */

interface AttemptState {
  failures: number;
  /** ms epoch — next time an attempt is allowed. */
  nextAllowedAt: number;
  /** ms epoch of the latest failure, for policies whose failures expire. */
  lastFailureAt: number;
}

/** How a bucket escalates: its backoff schedule, and when old failures stop counting. */
export interface BackoffPolicy {
  schedule: readonly number[];
  /**
   * Failures older than this (since the latest one) are forgotten. Unset: they
   * count until a success clears the bucket.
   */
  forgetAfterMs?: number;
}

// Backoff schedule indexed by consecutive failure count.
// Index 0..3 → free retries, 4 → 5s, 5 → 15s, 6 → 30s, 7 → 60s, 8+ → 5min.
const BACKOFF_MS = [0, 0, 0, 0, 5_000, 15_000, 30_000, 60_000, 300_000];

const DEFAULT_POLICY: BackoffPolicy = { schedule: BACKOFF_MS };

/**
 * Looser policy for a bucket shared by several people's attempts (the
 * install-wide PIN bucket): more free failures, then the same escalation.
 * It stops someone from multiplying their guesses by trying every person.
 * One person's success never clears it (that would let anyone who knows
 * their own PIN wipe the pressure from guesses at everyone else's), so its
 * failures expire on their own after a quiet quarter of an hour instead.
 */
export const SHARED_POLICY: BackoffPolicy = {
  schedule: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5_000, 15_000, 30_000, 60_000, 300_000],
  forgetAfterMs: 15 * 60_000,
};

const state = new Map<string, AttemptState>();

export interface RateLimitResult {
  /** True when the attempt may proceed. */
  allowed: true;
}
export interface RateLimitedResult {
  allowed: false;
  /** Milliseconds until the next attempt is allowed. */
  retryAfterMs: number;
}

export type RateLimitDecision = RateLimitResult | RateLimitedResult;

function now(): number {
  return Date.now();
}

function backoffFor(failures: number, schedule: readonly number[]): number {
  return schedule[Math.min(failures, schedule.length - 1)] ?? 300_000;
}

/**
 * Check whether the named bucket is allowed to make an attempt right now.
 *
 *   const decision = checkAttempt("pin-unlock");
 *   if (!decision.allowed) return { ok: false, error: "lockedOut" };
 *
 * The bucket key is just a string: PIN unlock uses one per person
 * (`pin-unlock:<id>`) plus one for the whole install (`pin-unlock:*`).
 */
export function checkAttempt(bucket: string): RateLimitDecision {
  const s = state.get(bucket);
  if (!s) return { allowed: true };
  const wait = s.nextAllowedAt - now();
  if (wait > 0) return { allowed: false, retryAfterMs: wait };
  return { allowed: true };
}

/**
 * Record a failed attempt. Increments the failure counter and pushes the
 * `nextAllowedAt` timestamp out by the schedule above.
 */
export function recordFailure(bucket: string, policy: BackoffPolicy = DEFAULT_POLICY): void {
  const t = now();
  const prev = state.get(bucket);
  const expired =
    prev !== undefined &&
    policy.forgetAfterMs !== undefined &&
    t - prev.lastFailureAt > policy.forgetAfterMs;
  const failures = (prev && !expired ? prev.failures : 0) + 1;
  state.set(bucket, {
    failures,
    nextAllowedAt: t + backoffFor(failures, policy.schedule),
    lastFailureAt: t,
  });
}

/**
 * Clear all state for a bucket on a successful attempt — we don't want a
 * legitimate user who typoed twice to be punished after they finally get in.
 * Only for a bucket that belongs to the person who succeeded, never a shared
 * one (see `SHARED_POLICY`).
 */
export function recordSuccess(bucket: string): void {
  state.delete(bucket);
}

/** Test-only: clear everything. */
export function _resetAll(): void {
  state.clear();
  windows.clear();
  calls = 0;
}

// ────────────────────────────────────────────────────────────────────────
//  Token-bucket: fixed-window quota for hot endpoints.
//
//  Different shape from the lockout above — we don't want exponential
//  backoff on chat or import (a user will retry repeatedly and learn the
//  product is broken). We want a flat "you've made N calls in the last
//  T seconds; come back later" gate.
//
//  Per-process Map again — fine for a single Vercel function instance.
//  For multi-instance correctness (when traffic grows) this needs a
//  shared store (Upstash, Turso row, etc.), but at our scale (<= ~20
//  friends/family) one instance covers the load.
// ────────────────────────────────────────────────────────────────────────

interface Window {
  /** Window start (ms epoch). */
  start: number;
  /** Calls counted inside this window. */
  count: number;
  /** Length of this bucket's window, so pruning knows when it expired. */
  windowMs: number;
}

const windows = new Map<string, Window>();
/** Expired windows are swept every this many calls, so the Map stays bounded. */
const PRUNE_EVERY = 256;
let calls = 0;

function pruneExpired(t: number): void {
  for (const [k, w] of windows) {
    if (t - w.start >= w.windowMs) windows.delete(k);
  }
}

export interface QuotaResult {
  allowed: boolean;
  /** How many more requests fit in the current window. */
  remaining: number;
  /** ms until the window rolls over. */
  resetInMs: number;
}

/**
 * Fixed-window quota check. Each call counts against the bucket regardless
 * of whether it's allowed — i.e. callers should branch on `allowed` and
 * short-circuit when false. There is no "check without consuming" mode
 * because we want abuse-style hammering to extend the lockout, not get
 * cheap "is it ready yet" peeks.
 *
 * @param bucket  Unique key. Combine endpoint + user id, e.g. `chat:42`.
 * @param limit   Max calls per window.
 * @param windowMs  Window length in ms.
 */
export function consumeQuota(bucket: string, limit: number, windowMs: number): QuotaResult {
  const t = now();
  calls = (calls + 1) % PRUNE_EVERY;
  if (calls === 0) pruneExpired(t);
  const w = windows.get(bucket);
  if (!w || t - w.start >= windowMs) {
    windows.set(bucket, { start: t, count: 1, windowMs });
    return { allowed: true, remaining: limit - 1, resetInMs: windowMs };
  }
  w.count += 1;
  const remaining = Math.max(0, limit - w.count);
  const resetInMs = Math.max(0, windowMs - (t - w.start));
  return { allowed: w.count <= limit, remaining, resetInMs };
}
