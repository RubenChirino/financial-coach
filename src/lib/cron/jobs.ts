import "server-only";

import { db } from "@/db/client";
import { users } from "@/db/schema";
import { refreshDerivedData } from "@/lib/ingest/pipeline";

export { isCronAuthorized } from "./auth";

export interface RecomputeSummary {
  users: number;
  recurring: number;
  transfers: number;
  snapshots: number;
  errors: number;
}

/**
 * The per-user "keep everything fresh" pass, run on a schedule so the data the
 * user sees is current even while the app is closed. Operates only on data the
 * app already has (no bank-API calls, so no per-user encryption key needed):
 *   - the ingestion pipeline's derived-data step (`refreshDerivedData`):
 *     recurring subscriptions, internal transfers and today's balance
 *     snapshot. Insights need nothing here: they are computed on read. It is the same function
 *     every ingest runs, so a step that failed after an ingest is repaired here.
 *
 * Each user is isolated in its own try/catch so one failure never aborts the
 * batch. Guests are skipped (ephemeral, read-only).
 *
 * NOTE: pulling NEW bank transactions headlessly (deriving each user's OAuth
 * key + calling the provider) is intentionally out of scope here — it's
 * provider-specific and touches the sensitive sync path. Users still get fresh
 * subscriptions/snapshots; a manual or in-app sync pulls new bank data.
 */
export async function recomputeAllUsers(): Promise<RecomputeSummary> {
  const rows = await db.select({ id: users.id, isGuest: users.isGuest }).from(users);

  const summary: RecomputeSummary = {
    users: 0,
    recurring: 0,
    transfers: 0,
    snapshots: 0,
    errors: 0,
  };

  for (const u of rows) {
    if (u.isGuest) continue;
    summary.users += 1;
    try {
      const derived = await refreshDerivedData(u.id, { newRows: false, source: "cron" });
      summary.recurring += derived.recurring ?? 0;
      summary.transfers += derived.transfers;
      summary.snapshots += derived.snapshots;
      if (derived.failed.length > 0) summary.errors += 1;
    } catch (err) {
      summary.errors += 1;
      console.warn("cron recompute failed for user", u.id, err);
    }
  }
  return summary;
}
