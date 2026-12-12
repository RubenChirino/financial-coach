import "server-only";

import { env } from "@/lib/env";
import { isMissingTable } from "../db-errors";
import { addDays } from "../exchanges";
import { redact } from "../providers/http";
import { fetchMacro } from "./fetch";
import { MACRO_SERIES, type MacroSeries } from "./series";
import { macroState, upsertMacro } from "./store";

/**
 * Brings the macro series up to date: each at most every few hours, from a
 * few days before its last stored point (sources revise recent values), or
 * five years back the first time. A failing series is logged and skipped:
 * the analysis reads whatever is stored.
 */

const FRESH_MS = 6 * 3_600_000;
const HISTORY_YEARS = 5;
const OVERLAP_DAYS = 10;

export interface MacroRefreshResult {
  fetched: string[];
  failed: string[];
  /** FRED series skipped because FRED_API_KEY isn't set. */
  noKey: boolean;
}

type State = Awaited<ReturnType<typeof macroState>>;

/** One series, when due. Throws only for a missing table. */
async function refreshSeries(
  series: MacroSeries,
  state: State,
  ctx: { now: number; today: string; fredKey: string | null; fetchImpl?: typeof fetch },
  result: MacroRefreshResult,
): Promise<void> {
  if (series.source === "fred" && !ctx.fredKey) return;
  const known = state.get(series.id);
  if (known && ctx.now - known.fetchedAt < FRESH_MS) return;
  const start = known
    ? addDays(known.lastDay, -OVERLAP_DAYS)
    : addDays(ctx.today, -365 * HISTORY_YEARS);
  try {
    const points = await fetchMacro(series, start, {
      fredKey: ctx.fredKey,
      fetchImpl: ctx.fetchImpl,
    });
    await upsertMacro(series.id, points, ctx.now);
    result.fetched.push(series.id);
  } catch (err) {
    if (isMissingTable(err)) throw err;
    result.failed.push(series.id);
    const secrets = ctx.fredKey ? [ctx.fredKey] : [];
    console.warn(`[investments] macro ${series.id} failed:`, redact(String(err), secrets));
  }
}

export async function refreshMacro(
  now: number,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<MacroRefreshResult> {
  const fredKey = env().FRED_API_KEY?.trim() || null;
  const result: MacroRefreshResult = { fetched: [], failed: [], noKey: fredKey === null };
  const ctx = {
    now,
    today: new Date(now).toISOString().slice(0, 10),
    fredKey,
    fetchImpl: opts.fetchImpl,
  };
  try {
    const state = await macroState();
    for (const series of MACRO_SERIES) await refreshSeries(series, state, ctx, result);
  } catch (err) {
    // Before migration 0041 there's nowhere to store the series.
    if (!isMissingTable(err)) throw err;
  }
  return result;
}
