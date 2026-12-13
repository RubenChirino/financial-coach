import "server-only";

import { errorForStatus, fetchText, ProviderError } from "../providers/http";
import type { MacroSeries } from "./series";

/**
 * Fetches macro observations. ECB: the keyless SDMX API (`csvdata`). FRED:
 * the observations endpoint with the user's free key, which never reaches a
 * log line (`secrets`). Both return `{ day, value }` in percent, oldest first.
 */

export interface MacroPoint {
  day: string;
  value: number;
}

const ECB_BASE = "https://data-api.ecb.europa.eu/service/data";
const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";

/** "2026-12" → "2026-12-01"; days pass through; anything else is null. */
export function normalizePeriod(period: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return period;
  if (/^\d{4}-\d{2}$/.test(period)) return `${period}-01`;
  return null;
}

function splitCsvLine(line: string): string[] {
  // SDMX `detail=dataonly` columns are codes, numbers and days: no quoting.
  return line.split(",").map((f) => f.replace(/^"|"$/g, ""));
}

/** Parses an SDMX `csvdata` answer by its TIME_PERIOD and OBS_VALUE columns. */
export function parseSdmxCsv(csv: string): MacroPoint[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = lines.shift();
  if (!header) return [];
  const cols = splitCsvLine(header);
  const iDay = cols.indexOf("TIME_PERIOD");
  const iVal = cols.indexOf("OBS_VALUE");
  if (iDay < 0 || iVal < 0) {
    throw new ProviderError("bad_response", "ECB answer is missing expected columns");
  }
  const out: MacroPoint[] = [];
  for (const line of lines) {
    const f = splitCsvLine(line);
    const day = normalizePeriod(f[iDay] ?? "");
    const value = Number(f[iVal]);
    if (day && f[iVal] !== "" && Number.isFinite(value)) out.push({ day, value });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** Parses FRED's JSON observations; "." marks a missing value. */
export function parseFredJson(text: string): MacroPoint[] {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ProviderError("bad_response", "FRED answered with something other than JSON");
  }
  const rows =
    typeof body === "object" &&
    body !== null &&
    Array.isArray((body as { observations?: unknown }).observations)
      ? (body as { observations: unknown[] }).observations
      : null;
  if (!rows) throw new ProviderError("bad_response", "FRED answer has no observations");
  const out: MacroPoint[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || r === null) continue;
    const { date, value } = r as { date?: unknown; value?: unknown };
    const day = typeof date === "string" ? normalizePeriod(date) : null;
    const n = typeof value === "string" && value !== "." ? Number(value) : Number.NaN;
    if (day && Number.isFinite(n)) out.push({ day, value: n });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

export interface FetchMacroOptions {
  fredKey: string | null;
  fetchImpl?: typeof fetch;
}

/** Observations of `series` from `startDay` on. A FRED series without a key is skipped (empty). */
export async function fetchMacro(
  series: MacroSeries,
  startDay: string,
  opts: FetchMacroOptions,
): Promise<MacroPoint[]> {
  if (series.source === "ecb") {
    const url = `${ECB_BASE}/${series.key}?format=csvdata&detail=dataonly&startPeriod=${startDay}`;
    const res = await fetchText(url, { fetchImpl: opts.fetchImpl, accept: "text/csv" });
    // SDMX answers 404 when the window has no observations.
    if (res.status === 404) return [];
    const err = errorForStatus("ECB", res.status, res.headers.get("retry-after"));
    if (err) throw err;
    return parseSdmxCsv(res.text);
  }
  const key = opts.fredKey;
  if (!key) return [];
  const url = new URL(FRED_BASE);
  url.searchParams.set("series_id", series.key);
  url.searchParams.set("file_type", "json");
  url.searchParams.set("observation_start", startDay);
  url.searchParams.set("api_key", key);
  const res = await fetchText(url.toString(), {
    fetchImpl: opts.fetchImpl,
    accept: "application/json",
    secrets: [key],
  });
  const err = errorForStatus("FRED", res.status, res.headers.get("retry-after"));
  if (err) throw err;
  return parseFredJson(res.text);
}
