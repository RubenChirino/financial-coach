"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db/client";
import { type InvestSettingsRow, investAnalyses, investJournal, investSettings } from "@/db/schema";
import { type ActionResult, failure, requireUser, requireViewer } from "./action-helpers";
import { dismissRecommendation } from "./analysis/decisions";
import {
  type AnalysisStep,
  analysisStep,
  runAnalysis,
  STALE_RUN_MS,
  startAnalysisRow,
} from "./analysis/run";
import {
  getRecommendations,
  llmStateFor,
  type TierOrders,
  type TierProjection,
} from "./recommendations";
import { type AnalysisStatus, TIERS } from "./types";

/**
 * Server actions for the Recommendations tab. An analysis starts here and
 * runs after the response (`after()`); the client polls its status and
 * refreshes the page when it ends.
 */

const PATH = "/investments";

const RunInput = z.object({ useLlm: z.boolean() });

/**
 * Starts an analysis, or returns the one already running. When the model is
 * a cloud provider the user hasn't consented to, nothing starts: the UI asks
 * for consent, and runs without the model if the user declines.
 */
export async function runAnalysisAction(
  raw: z.input<typeof RunInput>,
): Promise<ActionResult<{ analysisId: number }>> {
  try {
    const userId = await requireUser();
    const { useLlm } = RunInput.parse(raw);
    if (useLlm && (await llmStateFor(userId)).consentNeeded) {
      return { ok: false, error: "cloudConsentRequired" };
    }
    const started = await startAnalysisRow(userId, "manual");
    if (!started.reused) {
      after(() => runAnalysis({ userId, analysisId: started.analysisId, useLlm }));
    }
    return { ok: true, data: { analysisId: started.analysisId } };
  } catch (err) {
    return failure(err);
  }
}

export interface AnalysisStatusView {
  status: AnalysisStatus;
  step: AnalysisStep | null;
  skipReason: string | null;
}

export async function analysisStatusAction(id: number): Promise<ActionResult<AnalysisStatusView>> {
  try {
    const userId = await requireViewer();
    const analysisId = z.number().int().positive().parse(id);
    const [row] = await db
      .select({
        status: investAnalyses.status,
        skipReason: investAnalyses.skipReason,
        startedAt: investAnalyses.startedAt,
      })
      .from(investAnalyses)
      .where(and(eq(investAnalyses.id, analysisId), eq(investAnalyses.userId, userId)));
    if (!row) return { ok: false, error: "not_found" };
    const running = row.status === "running";
    const dead =
      running && (row.startedAt === null || Date.now() - row.startedAt.getTime() >= STALE_RUN_MS);
    return {
      ok: true,
      data: {
        status: dead ? "failed" : row.status,
        step: running && !dead ? analysisStep(analysisId) : null,
        skipReason: dead ? "timed_out" : row.skipReason,
      },
    };
  } catch (err) {
    return failure(err);
  }
}

const PreviewOrdersInput = z.object({
  tier: z.enum(TIERS),
  amountCents: z.number().int().min(0).max(1e13),
});

export interface TierPreview {
  orders: TierOrders;
  projection: TierProjection;
}

/**
 * A tier's orders and projection if `amountCents` of new money were invested
 * now, instead of the sizing's amount. Nothing is saved.
 */
export async function previewOrdersAction(
  raw: z.input<typeof PreviewOrdersInput>,
): Promise<ActionResult<TierPreview>> {
  try {
    const userId = await requireViewer();
    const input = PreviewOrdersInput.parse(raw);
    const view = await getRecommendations(userId, {
      newMoneyCents: input.amountCents,
      tiers: [input.tier],
    });
    const tier = view.tiers[0];
    return tier
      ? { ok: true, data: { orders: tier.orders, projection: tier.projection } }
      : { ok: false, error: "not_found" };
  } catch (err) {
    return failure(err);
  }
}

export async function dismissRecommendationAction(id: number): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await dismissRecommendation(userId, z.number().int().positive().parse(id));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

type SettingsPatch = Partial<
  Pick<
    InvestSettingsRow,
    | "preferredTier"
    | "emergencyMonthsOverride"
    | "maxDeployBps"
    | "monthlyContributionBps"
    | "allowSells"
  >
>;

async function saveSettings(userId: number, patch: SettingsPatch): Promise<void> {
  const now = new Date();
  await db.batch([
    db
      .insert(investSettings)
      .values({ userId, ...patch })
      .onConflictDoUpdate({ target: investSettings.userId, set: { ...patch, updatedAt: now } }),
    db.insert(investJournal).values({
      userId,
      type: "settings_changed",
      payloadJson: JSON.stringify(patch),
      createdAt: now,
    }),
  ]);
}

/** The tier to highlight instead of the profile's; null goes back to the profile. */
export async function setPreferredTierAction(tier: string | null): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await saveSettings(userId, { preferredTier: z.enum(TIERS).nullable().parse(tier) });
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

const bps = z.number().int().min(0).max(10_000);
const SizingSettingsInput = z.object({
  emergencyMonthsOverride: z.number().int().min(0).max(24).nullable(),
  maxDeployBps: bps.nullable(),
  monthlyContributionBps: bps.nullable(),
  allowSells: z.boolean(),
});

/** How much to keep aside, how much to deploy and contribute, and whether sells may be suggested. */
export async function saveSizingSettingsAction(
  raw: z.input<typeof SizingSettingsInput>,
): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await saveSettings(userId, SizingSettingsInput.parse(raw));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}
