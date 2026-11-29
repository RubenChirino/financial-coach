import "server-only";

import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db/client";
import { investJournal, investListings, investRecommendations } from "@/db/schema";
import { ActionError } from "../action-helpers";
import type { RecStatus, Tier } from "../types";

/**
 * What the user decided about a recommendation: bought it (accepted) or set
 * it aside (dismissed). Both stay in the plan and in the journal, which is
 * what later analyses read as the user's history with the advisor.
 */

export interface OwnRecommendation {
  id: number;
  analysisId: number;
  tier: Tier;
  status: RecStatus;
  listingId: number;
  securityId: number;
}

/** The user's own recommendation, or null (someone else's reads as missing). */
export async function ownRecommendation(
  userId: number,
  id: number,
): Promise<OwnRecommendation | null> {
  const [row] = await db
    .select({
      id: investRecommendations.id,
      analysisId: investRecommendations.analysisId,
      tier: investRecommendations.tier,
      status: investRecommendations.status,
      listingId: investRecommendations.listingId,
      securityId: investListings.securityId,
    })
    .from(investRecommendations)
    .innerJoin(investListings, eq(investRecommendations.listingId, investListings.id))
    .where(and(eq(investRecommendations.id, id), eq(investRecommendations.userId, userId)));
  return row ?? null;
}

/**
 * A trade may cite a recommendation only when it is the user's and is for
 * the same security (any of its listings: the same fund bought elsewhere).
 */
export async function assertRecommendationFor(
  userId: number,
  id: number,
  securityId: number,
): Promise<void> {
  const rec = await ownRecommendation(userId, id);
  if (!rec || rec.securityId !== securityId) throw new ActionError("recommendation_not_found");
}

/**
 * Marks a recommendation as acted on after a trade cited it. An active or
 * dismissed one becomes accepted; a superseded one keeps its status (a newer
 * plan replaced it) but the decision is still journaled. Accepting twice
 * journals once.
 */
export async function acceptRecommendation(
  userId: number,
  id: number,
  transactionId: number,
  now: Date = new Date(),
): Promise<void> {
  const rec = await ownRecommendation(userId, id);
  if (!rec || rec.status === "accepted") return;
  const statements: BatchItem<"sqlite">[] = [];
  if (rec.status === "active" || rec.status === "dismissed") {
    statements.push(
      db
        .update(investRecommendations)
        .set({ status: "accepted", statusAt: now })
        .where(and(eq(investRecommendations.id, id), eq(investRecommendations.userId, userId))),
    );
  }
  statements.push(
    db.insert(investJournal).values({
      userId,
      type: "rec_accepted",
      analysisId: rec.analysisId,
      recommendationId: rec.id,
      transactionId,
      securityId: rec.securityId,
      payloadJson: JSON.stringify({ tier: rec.tier, from: rec.status }),
      createdAt: now,
    }),
  );
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** Sets an active recommendation aside. It stays in the plan, as cash in the orders. */
export async function dismissRecommendation(
  userId: number,
  id: number,
  now: Date = new Date(),
): Promise<void> {
  const rec = await ownRecommendation(userId, id);
  if (!rec) throw new ActionError("recommendation_not_found");
  if (rec.status !== "active") throw new ActionError("recommendation_not_active");
  await db.batch([
    db
      .update(investRecommendations)
      .set({ status: "dismissed", statusAt: now })
      .where(
        and(
          eq(investRecommendations.id, id),
          eq(investRecommendations.userId, userId),
          eq(investRecommendations.status, "active"),
        ),
      ),
    db.insert(investJournal).values({
      userId,
      type: "rec_dismissed",
      analysisId: rec.analysisId,
      recommendationId: rec.id,
      securityId: rec.securityId,
      payloadJson: JSON.stringify({ tier: rec.tier }),
      createdAt: now,
    }),
  ]);
}
