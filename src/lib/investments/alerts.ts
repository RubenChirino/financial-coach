import "server-only";

import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import {
  type InvestAlert,
  investAlerts,
  investJournal,
  investListings,
  investSecurities,
} from "@/db/schema";
import { ActionError } from "./action-helpers";
import type { StatValue } from "./analysis/stat-keys";
import type { ResolvedSource } from "./analysis/validate";
import type { BaseRate } from "./base-rates";
import type { MarketReason } from "./review/market";
import type { DriftGroup, Trigger } from "./review/triggers";
import type {
  AlertAction,
  AlertKind,
  AlertOrigin,
  AlertSeverity,
  AlertStatus,
  Sleeve,
} from "./types";

/**
 * Alerts: storage, de-duplication and the read model.
 *
 * `dedupe_key` names the condition an alert is about (`exit:<securityId>`,
 * `drift:<tier>`, `dividend:<listingId>:<exDate>`…) and is unique per user,
 * so one condition has one alert at a time. The key stays taken while the
 * alert is open or dismissed: a dismissed alert comes back only when the
 * condition gets worse (a higher severity or a stronger action). When the
 * condition clears, or the user acts on the alert, the alert is kept with
 * its key renamed (`exit:12#345`), which frees the key for the next episode.
 * Nothing is deleted: alerts are part of the advisor's memory, and every one
 * raised, dismissed or acted on is in the journal.
 */

/** What an alert is about, by kind. Stored in `triggers_json`. */
export type AlertFact =
  | Trigger
  | {
      code: "drift";
      group: DriftGroup;
      currentBps: number;
      targetBps: number;
      /** Past the 5/25 bands. */
      off: boolean;
    }
  | {
      code: "market_event";
      reasons: MarketReason[];
      vix: number | null;
      benchSymbol: string | null;
      benchM1: number | null;
    }
  | {
      /** Where new money goes first in a market event: the groups short of target. */
      code: "new_money";
      groups: DriftGroup[];
    }
  | {
      code: "dividend";
      listingId: number;
      exDate: string;
      amountPerUnit: number;
      currency: string;
      /** Units held on the ex-date, in that day's basis. */
      unitsE8: number;
      /** Expected gross in the home currency; null without a rate. */
      grossCents: number | null;
    };

export interface AlertDraft {
  dedupeKey: string;
  securityId: number | null;
  sleeve: Sleeve | null;
  analysisId: number | null;
  origin: AlertOrigin;
  kind: AlertKind;
  action: AlertAction;
  severity: AlertSeverity;
  facts: AlertFact[];
  stats: StatValue[] | null;
  baseRates: BaseRate[] | null;
  sources: ResolvedSource[] | null;
  rationale: string | null;
  counterpoint: string | null;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { info: 0, warning: 1, critical: 2 };
const ACTION_RANK: Record<AlertAction, number> = {
  info: 0,
  hold: 0,
  rebalance: 0,
  record_dividend: 0,
  consider_close: 1,
  close: 2,
};

/** Whether `draft` says more than the alert already stored. */
export function escalates(
  draft: Pick<AlertDraft, "severity" | "action">,
  row: Pick<InvestAlert, "severity" | "action">,
): boolean {
  return (
    SEVERITY_RANK[draft.severity] > SEVERITY_RANK[row.severity] ||
    ACTION_RANK[draft.action] > ACTION_RANK[row.action]
  );
}

/** The key with the alert's id appended: kept for history, free for the next episode. */
export function releasedKey(key: string, id: number): string {
  return key.includes("#") ? key : `${key}#${id}`;
}

function content(d: AlertDraft) {
  return {
    securityId: d.securityId,
    sleeve: d.sleeve,
    analysisId: d.analysisId,
    origin: d.origin,
    kind: d.kind,
    action: d.action,
    severity: d.severity,
    triggersJson: JSON.stringify(d.facts),
    statsJson: d.stats ? JSON.stringify(d.stats) : null,
    baseRatesJson: d.baseRates ? JSON.stringify(d.baseRates) : null,
    sourcesJson: d.sources ? JSON.stringify(d.sources) : null,
    rationale: d.rationale,
    counterpoint: d.counterpoint,
  };
}

export interface JournalDraft {
  type: "review_hold" | "market_event";
  securityId: number | null;
  analysisId: number | null;
  payload: Record<string, unknown>;
}

export interface AlertSync {
  drafts: readonly AlertDraft[];
  /** Keys whose alert stays as it is: still valid, but not re-evaluated by this run. */
  keep: ReadonlySet<string>;
  /** Keys this run resolves explicitly (a review that now says hold). */
  resolve: ReadonlySet<string>;
  /** Kinds this run evaluated: their alerts that were neither drafted nor kept are resolved. */
  kinds: ReadonlySet<AlertKind>;
  journal: readonly JournalDraft[];
}

export interface SyncResult {
  raised: number;
  updated: number;
  resolved: number;
}

/** Writes a run's alerts in one batch: inserts, updates, reopenings, resolutions and journal. */
export async function syncAlerts(
  userId: number,
  sync: AlertSync,
  now: Date = new Date(),
): Promise<SyncResult> {
  const existing = await db
    .select()
    .from(investAlerts)
    .where(
      and(
        eq(investAlerts.userId, userId),
        or(eq(investAlerts.status, "open"), eq(investAlerts.status, "dismissed")),
      ),
    );
  const byKey = new Map(existing.map((r) => [r.dedupeKey, r]));
  const statements: BatchItem<"sqlite">[] = [];
  const result: SyncResult = { raised: 0, updated: 0, resolved: 0 };
  const raisedJournal = (d: AlertDraft, escalated: boolean) =>
    db.insert(investJournal).values({
      userId,
      type: "alert_raised",
      analysisId: d.analysisId,
      securityId: d.securityId,
      alertId: sql`(select ${investAlerts.id} from ${investAlerts} where ${investAlerts.userId} = ${userId} and ${investAlerts.dedupeKey} = ${d.dedupeKey})`,
      payloadJson: JSON.stringify({
        kind: d.kind,
        action: d.action,
        severity: d.severity,
        origin: d.origin,
        codes: d.facts.map((f) => f.code),
        ...(escalated && { escalated: true }),
      }),
      createdAt: now,
    });

  const drafted = new Set<string>();
  for (const d of sync.drafts) {
    if (drafted.has(d.dedupeKey)) continue;
    drafted.add(d.dedupeKey);
    const row = byKey.get(d.dedupeKey);
    if (!row) {
      statements.push(
        db.insert(investAlerts).values({
          userId,
          dedupeKey: d.dedupeKey,
          ...content(d),
          status: "open",
          statusAt: now,
          createdAt: now,
          updatedAt: now,
        }),
      );
      statements.push(raisedJournal(d, false));
      result.raised += 1;
      continue;
    }
    // A dismissed alert is refreshed quietly (its date then says when the
    // condition was last seen) and comes back only when it gets worse.
    const worse = escalates(d, row);
    statements.push(
      db
        .update(investAlerts)
        .set({
          ...content(d),
          ...(row.status === "dismissed" && worse && { status: "open" as const, statusAt: now }),
          updatedAt: now,
        })
        .where(eq(investAlerts.id, row.id)),
    );
    if (worse) {
      statements.push(raisedJournal(d, true));
      result.raised += 1;
    } else {
      result.updated += 1;
    }
  }

  for (const row of existing) {
    if (drafted.has(row.dedupeKey) || sync.keep.has(row.dedupeKey)) continue;
    if (!sync.resolve.has(row.dedupeKey) && !sync.kinds.has(row.kind)) continue;
    statements.push(
      db
        .update(investAlerts)
        .set({
          status: "resolved",
          statusAt: now,
          dedupeKey: releasedKey(row.dedupeKey, row.id),
          updatedAt: now,
        })
        .where(eq(investAlerts.id, row.id)),
    );
    result.resolved += 1;
  }

  for (const j of sync.journal) {
    statements.push(
      db.insert(investJournal).values({
        userId,
        type: j.type,
        analysisId: j.analysisId,
        securityId: j.securityId,
        payloadJson: JSON.stringify(j.payload),
        createdAt: now,
      }),
    );
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return result;
}

// ---------------------------------------------------------------------------
// The user's decisions
// ---------------------------------------------------------------------------

async function ownAlert(userId: number, id: number): Promise<InvestAlert | null> {
  const [row] = await db
    .select()
    .from(investAlerts)
    .where(and(eq(investAlerts.id, id), eq(investAlerts.userId, userId)));
  return row ?? null;
}

/** A trade may cite an alert only when it is the user's and about the same security. */
export async function assertAlertFor(
  userId: number,
  id: number,
  securityId: number,
): Promise<void> {
  const alert = await ownAlert(userId, id);
  if (!alert || (alert.securityId !== null && alert.securityId !== securityId)) {
    throw new ActionError("alert_not_found");
  }
}

/** Sets an open alert aside. Its condition won't alert again unless it gets worse. */
export async function dismissAlert(userId: number, id: number, now = new Date()): Promise<void> {
  const alert = await ownAlert(userId, id);
  if (!alert) throw new ActionError("alert_not_found");
  if (alert.status !== "open") throw new ActionError("alert_not_open");
  await db.batch([
    db
      .update(investAlerts)
      .set({ status: "dismissed", statusAt: now, updatedAt: now })
      .where(and(eq(investAlerts.id, id), eq(investAlerts.status, "open"))),
    db.insert(investJournal).values({
      userId,
      type: "alert_dismissed",
      alertId: id,
      securityId: alert.securityId,
      payloadJson: JSON.stringify({ kind: alert.kind, action: alert.action }),
      createdAt: now,
    }),
  ]);
}

/** Marks an alert acted on after a transaction cited it (a sell, a dividend). */
export async function markAlertActed(
  userId: number,
  id: number,
  transactionId: number,
  now = new Date(),
): Promise<void> {
  const alert = await ownAlert(userId, id);
  if (!alert || alert.status === "acted") return;
  await db.batch([
    db
      .update(investAlerts)
      .set({
        status: "acted",
        statusAt: now,
        dedupeKey: releasedKey(alert.dedupeKey, alert.id),
        updatedAt: now,
      })
      .where(eq(investAlerts.id, id)),
    db.insert(investJournal).values({
      userId,
      type: "alert_acted",
      alertId: id,
      transactionId,
      securityId: alert.securityId,
      payloadJson: JSON.stringify({ kind: alert.kind, action: alert.action, from: alert.status }),
      createdAt: now,
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

export interface AlertView {
  id: number;
  kind: AlertKind;
  action: AlertAction;
  severity: AlertSeverity;
  origin: AlertOrigin;
  status: AlertStatus;
  securityId: number | null;
  symbol: string | null;
  name: string | null;
  sleeve: Sleeve | null;
  facts: AlertFact[];
  stats: StatValue[];
  baseRates: BaseRate[];
  sources: ResolvedSource[];
  rationale: string | null;
  counterpoint: string | null;
  createdAt: number;
  updatedAt: number;
  statusAt: number | null;
}

function parseList<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

const PAST_DAYS = 90;
const MAX_PAST = 30;

/** Open alerts (most severe first) and the recent rest, newest first. */
export async function listAlerts(
  userId: number,
  now: number = Date.now(),
): Promise<{ open: AlertView[]; past: AlertView[] }> {
  const rows = await db
    .select({ alert: investAlerts, name: investSecurities.name })
    .from(investAlerts)
    .leftJoin(investSecurities, eq(investAlerts.securityId, investSecurities.id))
    .where(
      and(
        eq(investAlerts.userId, userId),
        or(
          eq(investAlerts.status, "open"),
          gte(investAlerts.updatedAt, new Date(now - PAST_DAYS * 86_400_000)),
        ),
      ),
    )
    .orderBy(desc(investAlerts.updatedAt));
  const securityIds = [
    ...new Set(rows.map((r) => r.alert.securityId).filter((id): id is number => id !== null)),
  ];
  const symbols = new Map<number, string>();
  if (securityIds.length > 0) {
    const listings = await db
      .select({ securityId: investListings.securityId, symbol: investListings.symbol })
      .from(investListings)
      .where(inArray(investListings.securityId, securityIds))
      .orderBy(investListings.id);
    for (const l of listings) if (!symbols.has(l.securityId)) symbols.set(l.securityId, l.symbol);
  }
  const views = rows.map(
    ({ alert: a, name }): AlertView => ({
      id: a.id,
      kind: a.kind,
      action: a.action,
      severity: a.severity,
      origin: a.origin,
      status: a.status,
      securityId: a.securityId,
      symbol: a.securityId === null ? null : (symbols.get(a.securityId) ?? null),
      name,
      sleeve: a.sleeve,
      facts: parseList<AlertFact>(a.triggersJson),
      stats: parseList<StatValue>(a.statsJson),
      baseRates: parseList<BaseRate>(a.baseRatesJson),
      sources: parseList<ResolvedSource>(a.sourcesJson),
      rationale: a.rationale,
      counterpoint: a.counterpoint,
      createdAt: a.createdAt?.getTime() ?? now,
      updatedAt: a.updatedAt?.getTime() ?? now,
      statusAt: a.statusAt?.getTime() ?? null,
    }),
  );
  const open = views
    .filter((v) => v.status === "open")
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
        ACTION_RANK[b.action] - ACTION_RANK[a.action] ||
        b.updatedAt - a.updatedAt,
    );
  const past = views
    .filter((v) => v.status !== "open")
    .sort((a, b) => (b.statusAt ?? b.updatedAt) - (a.statusAt ?? a.updatedAt))
    .slice(0, MAX_PAST);
  return { open, past };
}

/** Open alerts worth a notification (warning and above), for the bell. */
export async function openNotableAlerts(userId: number) {
  return db
    .select({
      id: investAlerts.id,
      kind: investAlerts.kind,
      action: investAlerts.action,
      severity: investAlerts.severity,
      name: investSecurities.name,
    })
    .from(investAlerts)
    .leftJoin(investSecurities, eq(investAlerts.securityId, investSecurities.id))
    .where(
      and(
        eq(investAlerts.userId, userId),
        eq(investAlerts.status, "open"),
        inArray(investAlerts.severity, ["warning", "critical"]),
      ),
    )
    .orderBy(desc(investAlerts.updatedAt));
}
