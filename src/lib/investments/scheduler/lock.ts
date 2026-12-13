import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { investJobs } from "@/db/schema";
import { redact } from "../providers/http";

/**
 * Job leases in `invest_jobs`. Taking a lease is one conditional upsert: it
 * succeeds only when nobody holds the job or the holder's lease ran out, so
 * two processes on one database file never run the same job. Releasing
 * records the outcome and when the job is next due, with exponential backoff
 * (capped at six hours) after failures.
 */

export type JobRow = typeof investJobs.$inferSelect;

/** Longer than any job takes (an analysis with a slow local model included). */
export const LEASE_MS = 30 * 60_000;
export const MAX_BACKOFF_MS = 6 * 3_600_000;
const BASE_BACKOFF_MS = 60_000;
const MAX_ERROR_CHARS = 300;

/** Takes the lease on `key` for `owner`. False when someone else holds it. */
export async function acquireLease(
  key: string,
  owner: string,
  opts: { now: number; userId?: number | null; ttlMs?: number },
): Promise<boolean> {
  const at = new Date(opts.now);
  const until = new Date(opts.now + (opts.ttlMs ?? LEASE_MS));
  const rows = await db
    .insert(investJobs)
    .values({
      key,
      userId: opts.userId ?? null,
      leaseOwner: owner,
      leaseUntil: until,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: investJobs.key,
      set: { leaseOwner: owner, leaseUntil: until, updatedAt: at },
      setWhere: sql`${investJobs.leaseUntil} is null or ${investJobs.leaseUntil} < ${opts.now} or ${investJobs.leaseOwner} = ${owner}`,
    })
    .returning({ id: investJobs.id });
  return rows.length > 0;
}

/** Backoff after `failures` consecutive failures: 1, 2, 4… minutes, at most six hours. */
export function backoffMs(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, failures - 1));
}

export type JobOutcome =
  | { status: "ok"; nextRunAt: number | null }
  | { status: "skipped"; nextRunAt: number | null; reason?: string }
  | { status: "error"; error: unknown };

/**
 * Records how the run went and frees the lease (only the holder can).
 * `dueWhenTaken`: when the job was due as the run started. Another due time by
 * now is a request (`requestRun`) that came meanwhile, for something the run
 * may not have seen: it stands.
 */
export async function releaseLease(
  key: string,
  owner: string,
  outcome: JobOutcome,
  now: number,
  dueWhenTaken?: Date | null,
): Promise<void> {
  const at = new Date(now);
  const next = outcome.status === "error" || outcome.nextRunAt === null ? null : outcome.nextRunAt;
  const [row] = await db
    .select({ failures: investJobs.failures })
    .from(investJobs)
    .where(eq(investJobs.key, key));
  const failures = outcome.status === "error" ? (row?.failures ?? 0) + 1 : 0;
  const message =
    outcome.status === "error"
      ? redact(outcome.error instanceof Error ? outcome.error.message : String(outcome.error))
      : outcome.status === "skipped"
        ? (outcome.reason ?? null)
        : null;
  await db
    .update(investJobs)
    .set({
      leaseOwner: null,
      leaseUntil: null,
      lastRunAt: at,
      ...(outcome.status === "ok" && { lastSuccessAt: at }),
      lastStatus: outcome.status,
      lastError: message ? message.slice(0, MAX_ERROR_CHARS) : null,
      failures,
      nextRunAt:
        outcome.status === "error"
          ? new Date(now + backoffMs(failures))
          : dueWhenTaken === undefined
            ? next === null
              ? null
              : new Date(next)
            : sql`case when ${investJobs.nextRunAt} is not ${dueWhenTaken?.getTime() ?? null} then ${investJobs.nextRunAt} else ${next} end`,
      updatedAt: at,
    })
    .where(and(eq(investJobs.key, key), eq(investJobs.leaseOwner, owner)));
}

/** Makes a job due now (a severe signal wants a review before its slot). */
export async function requestRun(key: string, now: number, userId?: number | null): Promise<void> {
  const at = new Date(now);
  await db
    .insert(investJobs)
    .values({ key, userId: userId ?? null, nextRunAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: investJobs.key, set: { nextRunAt: at, updatedAt: at } });
}

export async function jobRows(keys: readonly string[]): Promise<Map<string, JobRow>> {
  if (keys.length === 0) return new Map();
  const rows = await db
    .select()
    .from(investJobs)
    .where(inArray(investJobs.key, [...keys]));
  return new Map(rows.map((r) => [r.key, r]));
}
