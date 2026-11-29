import "server-only";

import { randomUUID } from "node:crypto";
import { db } from "@/db/client";
import { investJobs } from "@/db/schema";
import { investEnabled, marketData } from "../config";
import { redact } from "../providers/http";
import { type SchedulerBlock, schedulerBlock } from "./guards";
import { type JobContext, type JobDef, plannedJobs } from "./jobs";
import { acquireLease, jobRows, releaseLease } from "./lock";

/**
 * The Investments scheduler: a timer inside the server process that wakes
 * once a minute and runs the jobs that are due (see `jobs.ts`).
 *
 * - One per process: the state lives on `globalThis`, so a hot reload that
 *   re-evaluates this module finds the running instance instead of starting
 *   a second one.
 * - One per database: every job runs under a lease in `invest_jobs`, so two
 *   servers on the same database file never run the same job.
 * - Never overlapping: a tick that finds the previous one still running
 *   (a slow local model) does nothing.
 * - Never keeping the process alive: the timer is unref'd.
 * - Gentle after a long pause: a tick runs at most `JOBS_PER_TICK` jobs, so
 *   the catch-up after days offline is spread over several minutes.
 * - Harmless on an old database: a boot check that finds no invest tables
 *   logs "run pnpm db:migrate" once and stays off.
 */

const TICK_MS = 60_000;
/** The first tick waits for the server to finish starting. */
const FIRST_TICK_MS = 15_000;
const JOBS_PER_TICK = 4;

interface SchedulerState {
  owner: string;
  timer: NodeJS.Timeout | null;
  running: boolean;
  stopped: boolean;
  /** Users whose review a severe signal asked for (see `jobs.ts`). */
  requested: Set<number>;
}

const STATE = Symbol.for("financial-coach.invest-scheduler");
type WithState = typeof globalThis & { [STATE]?: SchedulerState };

function log(message: string): void {
  console.info(`[investments] ${message}`);
}

function errorText(err: unknown): string {
  return redact(err instanceof Error ? err.message : String(err));
}

/** The invest tables are missing: the database predates migration 0034. */
export function isMissingTable(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (/no such table/i.test(e.message)) return true;
  }
  return false;
}

async function tablesReady(): Promise<boolean> {
  try {
    await db.select({ id: investJobs.id }).from(investJobs).limit(1);
    return true;
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

async function runJob(job: JobDef, state: SchedulerState): Promise<boolean> {
  const now = Date.now();
  const [row] = [...(await jobRows([job.key])).values()];
  if (!job.due(row ?? null, now)) return false;
  if (!(await acquireLease(job.key, state.owner, { now, userId: job.userId }))) return false;
  const ctx: JobContext = { now, provider: marketData(), requested: state.requested };
  try {
    const outcome = await job.run(ctx);
    await releaseLease(job.key, state.owner, outcome, Date.now());
  } catch (err) {
    console.error(`[investments] job ${job.key} failed:`, errorText(err));
    await releaseLease(job.key, state.owner, { status: "error", error: err }, Date.now());
  }
  return true;
}

/** One pass over the jobs. Exported for tests; the timer calls it. */
export async function tick(state: SchedulerState): Promise<number> {
  if (state.running || state.stopped) return 0;
  state.running = true;
  let ran = 0;
  try {
    const jobs = await plannedJobs(marketData());
    for (const job of jobs) {
      if (ran >= JOBS_PER_TICK || state.stopped) break;
      // Rows are read per job: a refresh earlier in this tick may have made a review due.
      if (await runJob(job, state)) ran++;
    }
  } catch (err) {
    console.error("[investments] scheduler tick failed:", errorText(err));
  } finally {
    state.running = false;
  }
  return ran;
}

function arm(state: SchedulerState, delayMs: number): void {
  if (state.stopped) return;
  state.timer = setTimeout(() => {
    void tick(state).finally(() => arm(state, TICK_MS));
  }, delayMs);
  state.timer.unref();
}

export function newSchedulerState(): SchedulerState {
  return {
    owner: `${process.pid}-${randomUUID()}`,
    timer: null,
    running: false,
    stopped: false,
    requested: new Set(),
  };
}

export type StartResult =
  | { started: true }
  | { started: false; reason: SchedulerBlock | "already_running" | "not_migrated" | "error" };

/**
 * Starts the scheduler unless the guards say this process mustn't run it.
 * Returns once the timer is armed; the jobs run in the background.
 */
export async function startInvestScheduler(): Promise<StartResult> {
  const g = globalThis as WithState;
  if (g[STATE] && !g[STATE].stopped) return { started: false, reason: "already_running" };
  const block = schedulerBlock(process.env, investEnabled());
  if (block) return { started: false, reason: block };
  try {
    if (!(await tablesReady())) {
      log("scheduler off: the investment tables are missing. Run `pnpm db:migrate`.");
      return { started: false, reason: "not_migrated" };
    }
  } catch (err) {
    console.error("[investments] scheduler off:", errorText(err));
    return { started: false, reason: "error" };
  }
  // Checked again: another caller may have started it while the check above ran.
  if (g[STATE] && !g[STATE].stopped) return { started: false, reason: "already_running" };
  const state = newSchedulerState();
  g[STATE] = state;
  arm(state, FIRST_TICK_MS);
  log(
    marketData()
      ? "scheduler on (prices, history, news, reviews, analyses, weekly backup)"
      : "scheduler on without EODHD_API_KEY (manual prices; reviews, analyses and backup still run)",
  );
  return { started: true };
}

/** Stops the timer. A job already running finishes; no new one starts. */
export function stopInvestScheduler(): void {
  const g = globalThis as WithState;
  const state = g[STATE];
  if (!state) return;
  state.stopped = true;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}
