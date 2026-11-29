import { type JournalType, TIERS, type Tier } from "./types";

/**
 * The memory digest: the user's recent decisions as events, and the few
 * prompt lines the next analysis reads. Pure and client-safe.
 *
 * Only enums, days and public ticker symbols go into the prompt: never a
 * note, an amount, or the model's own earlier prose.
 */

export const MEMORY_KINDS = [
  "plan_changed",
  "plan_kept",
  "rec_accepted",
  "rec_dismissed",
  "bought",
  "sold",
  "alert_acted",
  "alert_dismissed",
  "review_hold",
  "security_proposed",
  "security_confirmed",
  "security_rejected",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface MemoryEvent {
  /** Unique per event: the journal row, and the tier for an analysis. */
  key: string;
  at: number;
  kind: MemoryKind;
  tier: Tier | null;
  symbol: string | null;
  /** An enum: the replace reason, the alert kind, or the review's signal codes. */
  detail: string | null;
}

export interface JournalEntry {
  id: number;
  type: JournalType;
  at: number;
  securityId: number | null;
  payload: Record<string, unknown>;
  recSymbol: string | null;
  recTier: Tier | null;
}

export interface SymbolLookup {
  byListing: ReadonlyMap<number, string>;
  bySecurity: ReadonlyMap<number, string>;
}

const TIER_SET: ReadonlySet<string> = new Set(TIERS);
const ENUM_RE = /^[a-z0-9_]{1,40}$/;

const asTier = (v: unknown): Tier | null =>
  typeof v === "string" && TIER_SET.has(v) ? (v as Tier) : null;
const asEnum = (v: unknown): string | null => (typeof v === "string" && ENUM_RE.test(v) ? v : null);

function symbolOf(e: JournalEntry, symbols: SymbolLookup): string | null {
  if (e.recSymbol) return e.recSymbol;
  const listing = e.payload.listingId;
  if (typeof listing === "number") {
    const s = symbols.byListing.get(listing);
    if (s) return s;
  }
  return e.securityId === null ? null : (symbols.bySecurity.get(e.securityId) ?? null);
}

/** Journal rows (newest first) to events (newest first). */
export function memoryEvents(
  entries: readonly JournalEntry[],
  symbols: SymbolLookup,
): MemoryEvent[] {
  const out: MemoryEvent[] = [];
  const push = (e: JournalEntry, kind: MemoryKind, extra: Partial<MemoryEvent> = {}) =>
    out.push({
      key: String(e.id),
      at: e.at,
      kind,
      tier: null,
      symbol: symbolOf(e, symbols),
      detail: null,
      ...extra,
    });
  for (const e of entries) {
    switch (e.type) {
      case "analysis_run": {
        const tiers = e.payload.tiers;
        if (!tiers || typeof tiers !== "object") break;
        for (const tier of TIERS) {
          const t = (tiers as Record<string, Record<string, unknown> | undefined>)[tier];
          if (!t) continue;
          if (t.decision === "replace") {
            out.push({
              key: `${e.id}:${tier}`,
              at: e.at,
              kind: "plan_changed",
              tier,
              symbol: null,
              detail: asEnum(t.reason),
            });
          } else if (t.decision === "keep") {
            out.push({
              key: `${e.id}:${tier}`,
              at: e.at,
              kind: "plan_kept",
              tier,
              symbol: null,
              detail: null,
            });
          }
        }
        break;
      }
      case "rec_accepted":
        push(e, "rec_accepted", { tier: e.recTier ?? asTier(e.payload.tier) });
        break;
      case "rec_dismissed":
        push(e, "rec_dismissed", { tier: e.recTier ?? asTier(e.payload.tier) });
        break;
      case "txn_recorded":
        // A buy from a recommendation is already its rec_accepted event.
        if (e.payload.source === "recommendation") break;
        if (e.payload.type === "buy") push(e, "bought");
        else if (e.payload.type === "sell") push(e, "sold");
        break;
      case "alert_acted":
        push(e, "alert_acted", { detail: asEnum(e.payload.kind) });
        break;
      case "alert_dismissed":
        push(e, "alert_dismissed", { detail: asEnum(e.payload.kind) });
        break;
      case "review_hold": {
        const codes = Array.isArray(e.payload.codes)
          ? e.payload.codes.map(asEnum).filter((c): c is string => c !== null)
          : [];
        push(e, "review_hold", { detail: codes.length > 0 ? codes.join(",") : null });
        break;
      }
      case "security_proposed":
        push(e, "security_proposed");
        break;
      case "security_confirmed":
        push(e, "security_confirmed");
        break;
      case "security_rejected":
        push(e, "security_rejected");
        break;
      default:
        break;
    }
  }
  return out;
}

/** Lines for the prompt, at most this many. */
export const MEMORY_PROMPT_LINES = 12;

function phrase(e: MemoryEvent): string | null {
  const sym = e.symbol ?? "an instrument";
  switch (e.kind) {
    case "plan_changed":
      return `the plan changed${e.detail ? ` (${e.detail})` : ""}`;
    case "plan_kept":
      return null;
    case "rec_accepted":
      return `the investor bought ${sym} from the plan`;
    case "rec_dismissed":
      return `the investor dismissed ${sym}`;
    case "bought":
      return `the investor bought ${sym} on their own`;
    case "sold":
      return `the investor sold ${sym}`;
    case "alert_acted":
      return `the investor acted on a ${e.detail ?? "monitoring"} alert for ${sym}`;
    case "alert_dismissed":
      return `the investor dismissed a ${e.detail ?? "monitoring"} alert for ${sym}`;
    case "review_hold":
      return `a review kept ${sym}${e.detail ? ` despite ${e.detail.replaceAll(",", ", ")}` : ""}`;
    case "security_proposed":
      return `you proposed ${sym}; it waits for the investor's confirmation`;
    case "security_confirmed":
      return `the investor confirmed ${sym}, which can now be a candidate`;
    case "security_rejected":
      return `the investor turned down your proposal ${sym}`;
  }
}

/**
 * The MEMORY block for one tier's prompt, newest first: events of that tier
 * or of no tier, the same fact only once.
 */
export function memoryPromptLines(events: readonly MemoryEvent[], tier: Tier): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const e of events) {
    if (e.tier !== null && e.tier !== tier) continue;
    const text = phrase(e);
    if (!text) continue;
    const key = `${e.kind}|${e.symbol ?? ""}|${e.detail ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`${new Date(e.at).toISOString().slice(0, 10)} ${text}`);
    if (lines.length >= MEMORY_PROMPT_LINES) break;
  }
  return lines;
}

/** One tier's events for the Memory card; a run of reconfirmations shows as its newest. */
export function memoryForDisplay(
  events: readonly MemoryEvent[],
  tier: Tier,
  max = 30,
): MemoryEvent[] {
  const out: MemoryEvent[] = [];
  for (const e of events) {
    if (e.tier !== null && e.tier !== tier) continue;
    if (e.kind === "plan_kept" && out.at(-1)?.kind === "plan_kept") continue;
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}
