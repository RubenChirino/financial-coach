import { addDays } from "../exchanges";
import type { MacroPoint } from "./fetch";
import { MACRO_SERIES, MAX_AGE_DAYS } from "./series";

/**
 * The macro picture for the analysis prompt, in English, plus the latest
 * values for code (projections, later the expected returns). Pure.
 *
 * A series whose latest value is older than its frequency allows is left out
 * rather than shown as today's. Changes are over about a month, and spreads
 * get their one-year range, so a level reads in context.
 */

export interface MacroValue {
  value: number;
  day: string;
  /** The value about a month earlier; null without one. */
  monthAgo: number | null;
  /** Lowest and highest value over the last year. */
  low1y: number;
  high1y: number;
}

/** A named line of context: the key is how the model cites it. */
export interface Fact {
  key: string;
  text: string;
  /** Its main number, for the page: the text is English and for the model. */
  value?: FactValue;
}

/**
 * "number": as it is; "percent": a level (0.031 = 3.1%); "change": a signed
 * move (0.05 = +5%); "points": percentage points (3.1).
 */
export type FactFormat = "number" | "percent" | "change" | "points";

export interface FactValue {
  value: number;
  format: FactFormat;
}

export type MacroSnapshot = Partial<Record<string, MacroValue>>;

function valueOnOrBefore(points: readonly MacroPoint[], day: string): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i] as MacroPoint;
    if (p.day <= day) return p.value;
  }
  return null;
}

export function macroSnapshot(
  series: ReadonlyMap<string, readonly MacroPoint[]>,
  today: string,
): MacroSnapshot {
  const out: MacroSnapshot = {};
  for (const def of MACRO_SERIES) {
    const points = series.get(def.id);
    const last = points?.[points.length - 1];
    if (!points || !last) continue;
    if (last.day < addDays(today, -MAX_AGE_DAYS[def.frequency])) continue;
    const yearAgo = addDays(last.day, -365);
    const year = points.filter((p) => p.day >= yearAgo).map((p) => p.value);
    out[def.id] = {
      value: last.value,
      day: last.day,
      monthAgo: valueOnOrBefore(points, addDays(last.day, -30)),
      low1y: Math.min(...year),
      high1y: Math.max(...year),
    };
  }
  return out;
}

const pct = (v: number) => `${v.toFixed(2)}%`;
const pp = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}pp`;

function change(v: MacroValue): string {
  return v.monthAgo === null ? "" : `, 1m ${pp(v.value - v.monthAgo)}`;
}

function curve(
  short: MacroValue | undefined,
  long: MacroValue | undefined,
  label: string,
): string | null {
  if (!long) return null;
  const parts = [`10y ${pct(long.value)}${change(long)}`];
  if (short) parts.unshift(`2y ${pct(short.value)}`);
  const slope = short ? ` (10y−2y ${pp(long.value - short.value)})` : "";
  return `${label}: ${parts.join(", ")}${slope}`;
}

function spread(v: MacroValue | undefined, label: string): string | null {
  if (!v) return null;
  return `${label} ${v.value.toFixed(2)}pp (1y range ${v.low1y.toFixed(2)}–${v.high1y.toFixed(2)})`;
}

export function macroFacts(s: MacroSnapshot): Fact[] {
  /** Yields and rates are stored in percent. */
  const rate = (v: MacroValue | undefined): FactValue | undefined =>
    v && { value: v.value / 100, format: "percent" };
  const points = (v: MacroValue | undefined): FactValue | undefined =>
    v && { value: v.value, format: "points" };
  const values: Record<string, FactValue | undefined> = {
    eur_yields: rate(s.ea_aaa_10y),
    estr: rate(s.estr),
    us_yields: rate(s.us_10y),
    us_breakeven: rate(s.us_breakeven_10y),
    us_hy_spread: points(s.us_hy_oas),
    us_ig_spread: points(s.us_ig_oas),
  };
  const lines: Record<string, string | null> = {
    eur_yields: curve(s.ea_aaa_2y, s.ea_aaa_10y, "euro AAA government yields"),
    estr: s.estr ? `€STR (euro overnight rate) ${pct(s.estr.value)}${change(s.estr)}` : null,
    us_yields: curve(s.us_2y, s.us_10y, "US Treasury yields"),
    us_breakeven: s.us_breakeven_10y
      ? `US 10y breakeven inflation ${pct(s.us_breakeven_10y.value)}${
          s.us_10y ? ` (10y real yield ≈ ${pct(s.us_10y.value - s.us_breakeven_10y.value)})` : ""
        }`
      : null,
    us_hy_spread: spread(s.us_hy_oas, "US high-yield credit spread"),
    us_ig_spread: spread(s.us_ig_oas, "US investment-grade credit spread"),
  };
  return Object.entries(lines).flatMap(([key, text]): Fact[] => {
    const value = values[key];
    return text === null ? [] : [{ key, text, ...(value && { value }) }];
  });
}
