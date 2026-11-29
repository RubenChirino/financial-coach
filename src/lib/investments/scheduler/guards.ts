/**
 * Where the Investments scheduler may run. Pure: callers pass the process
 * environment and whether the feature is on.
 *
 * Only a long-lived Node.js server qualifies: not the Edge runtime, not
 * `next build` (which loads the server code to prerender), not Vercel (each
 * request is a short-lived function, so timers die with it), not tests, and
 * not when the feature or the scheduler is switched off.
 */

export type SchedulerBlock = "edge" | "build" | "vercel" | "test" | "disabled" | "off";

export interface GuardEnv {
  NEXT_RUNTIME?: string;
  NEXT_PHASE?: string;
  VERCEL?: string;
  NODE_ENV?: string;
  VITEST?: string;
  INVEST_SCHEDULER?: string;
}

export function schedulerBlock(e: GuardEnv, featureEnabled: boolean): SchedulerBlock | null {
  if (e.NEXT_RUNTIME && e.NEXT_RUNTIME !== "nodejs") return "edge";
  if (e.NEXT_PHASE === "phase-production-build") return "build";
  if (e.VERCEL) return "vercel";
  if (e.NODE_ENV === "test" || e.VITEST) return "test";
  if (!featureEnabled) return "disabled";
  if (e.INVEST_SCHEDULER === "off") return "off";
  return null;
}
