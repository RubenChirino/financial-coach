import { REPLACE_REASONS, type ReplaceReason } from "./analysis/stability";
import { REGIMES, type Regime } from "./analysis/stage-prompts";
import { isStatKey, type StatValue } from "./analysis/stat-keys";
import { isRecord } from "./analysis/stored-json";
import type { FactFormat, FactValue } from "./macro/lines";
import { safeHttpsUrl } from "./providers/rss";
import { SLEEVES, type Sleeve } from "./types";

/**
 * What the last finished run says about the market and about each tier's plan,
 * read back from its stored JSON for the Recommendations tab. Pure, and
 * defensive: a run from an older version has less in it.
 */

/** What a statement of the brief rests on, in a shape the page can label in any language. */
export type BriefSource =
  | {
      kind: "headline";
      id: string;
      title: string;
      url: string;
      publisher: string | null;
      publishedAt: number;
    }
  | { kind: "market"; id: string; key: string; value: FactValue | null }
  | { kind: "stat"; id: string; symbol: string; stat: StatValue }
  | { kind: "score"; id: string; symbol: string }
  | { kind: "assumption"; id: string; sleeve: Sleeve };

export interface BriefView {
  regime: Regime;
  drivers: { text: string; sources: BriefSource[] }[];
}

/** What the last run did with a tier's plan. */
export interface PlanChange {
  decision: "replace" | "keep";
  reason: ReplaceReason | null;
  /** The change was large enough to make but not worth its fees and tax. */
  worth: { gainBps: number; costBps: number } | null;
  /**
   * Weights that moved, largest first: what changed when the plan was
   * replaced, what the run would have changed when it was kept. Null when the
   * run didn't record them.
   */
  lines: { symbol: string; beforeBps: number; afterBps: number }[] | null;
}

const MAX_DRIVERS = 5;
const MAX_LINES = 8;
const FORMATS: ReadonlySet<string> = new Set<FactFormat>(["number", "percent", "change", "points"]);

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const number = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bps = (v: unknown): number | null => {
  const n = number(v);
  return n !== null && n >= 0 && n <= 10_000 ? n : null;
};

function factValue(raw: unknown): FactValue | null {
  if (!isRecord(raw)) return null;
  const value = number(raw.value);
  return value !== null && typeof raw.format === "string" && FORMATS.has(raw.format)
    ? { value, format: raw.format as FactFormat }
    : null;
}

function headline(id: string, raw: unknown): BriefSource | null {
  if (!isRecord(raw)) return null;
  const title = text(raw.title);
  // It becomes a link: https only.
  const url = safeHttpsUrl(text(raw.url) ?? "");
  if (!title || !url) return null;
  const publishedAt = number(raw.publishedAt) ?? 0;
  return { kind: "headline", id, title, url, publisher: text(raw.publisher), publishedAt };
}

function briefSource(raw: unknown): BriefSource | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  if (/^N\d+$/.test(id)) return headline(id, raw.source);
  const about = id.slice(2);
  const symbol = text(raw.symbol);
  switch (id.slice(0, 2)) {
    case "M:":
      return { kind: "market", id, key: about, value: factValue(raw.value) };
    case "A:": {
      const sleeve = SLEEVES.find((s) => s === about);
      return sleeve ? { kind: "assumption", id, sleeve } : null;
    }
    case "Q:":
      return symbol ? { kind: "score", id, symbol } : null;
    case "S:":
    case "F:": {
      if (!symbol || !isRecord(raw.stat)) return null;
      const { key, value } = raw.stat;
      if (typeof key !== "string" || !isStatKey(key) || number(value) === null) return null;
      return { kind: "stat", id, symbol, stat: { key, value: value as number } };
    }
    default:
      return null;
  }
}

/** `output_json.brief`; null without one, or with nothing in it that can be shown. */
export function parseBrief(raw: unknown): BriefView | null {
  if (!isRecord(raw)) return null;
  const regime = REGIMES.find((r) => r === raw.regime);
  if (!regime) return null;
  const sources = new Map(
    (Array.isArray(raw.sources) ? raw.sources : []).flatMap((s) => {
      const source = briefSource(s);
      return source ? [[source.id.toUpperCase(), source] as const] : [];
    }),
  );
  const drivers = (Array.isArray(raw.drivers) ? raw.drivers : []).flatMap((d) => {
    const words = isRecord(d) ? text(d.text) : null;
    if (!isRecord(d) || !words) return [];
    const cites = Array.isArray(d.cites) ? d.cites : [];
    const own = cites.flatMap((c) =>
      typeof c === "string" ? (sources.get(c.toUpperCase()) ?? []) : [],
    );
    // A statement whose sources can't be shown isn't shown either.
    return own.length > 0 ? [{ text: words, sources: own }] : [];
  });
  // The model can repeat itself: once is enough.
  const unique = [...new Map(drivers.map((d) => [d.text, d])).values()];
  return unique.length > 0 ? { regime, drivers: unique.slice(0, MAX_DRIVERS) } : null;
}

/** One tier's entry of `validation_json`; null when the run didn't reach a decision. */
export function parseChange(raw: unknown): PlanChange | null {
  if (!isRecord(raw) || (raw.decision !== "replace" && raw.decision !== "keep")) return null;
  const gain = isRecord(raw.worth) ? number(raw.worth.gainBps) : null;
  const cost = isRecord(raw.worth) ? number(raw.worth.costBps) : null;
  const lines = Array.isArray(raw.changes)
    ? raw.changes.flatMap((c) => {
        const [symbol, before, after] = Array.isArray(c) ? c : [];
        const [beforeBps, afterBps] = [bps(before), bps(after)];
        return typeof symbol === "string" && beforeBps !== null && afterBps !== null
          ? [{ symbol, beforeBps, afterBps }]
          : [];
      })
    : null;
  return {
    decision: raw.decision,
    reason: REPLACE_REASONS.find((r) => r === raw.reason) ?? null,
    worth: gain !== null && cost !== null ? { gainBps: gain, costBps: cost } : null,
    lines:
      lines
        ?.filter((l) => l.beforeBps !== l.afterBps)
        .sort(
          (a, b) =>
            Math.abs(b.afterBps - b.beforeBps) - Math.abs(a.afterBps - a.beforeBps) ||
            a.symbol.localeCompare(b.symbol),
        )
        .slice(0, MAX_LINES) ?? null,
  };
}
