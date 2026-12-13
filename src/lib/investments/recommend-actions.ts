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
import { CmaOverrides, DEFAULT_CMA_AS_OF } from "./cma";
import { confirmProposal, rejectProposal } from "./proposals";
import {
  getRecommendations,
  llmStateFor,
  type TierOrders,
  type TierProjection,
} from "./recommendations";
import { homeCurrencyOf } from "./settings";
import { type AnalysisStatus, JURISDICTIONS, SLEEVES, type Sleeve, TIERS } from "./types";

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
    const step = analysisStep(analysisId);
    // Saved, but still storing the instruments it proposes: the page refreshes
    // once when a run ends, and would miss them.
    const finishing = (row.status === "ok" || row.status === "skipped") && step !== null;
    return {
      ok: true,
      data: {
        status: dead ? "failed" : finishing ? "running" : row.status,
        step: (running && !dead) || finishing ? step : null,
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
    | "monthlyExpenseOverrideCents"
    | "monthlyIncomeOverrideCents"
    | "deployFixedCents"
    | "monthlyContributionFixedCents"
    | "moneyOverridesCurrency"
    | "allowSells"
    | "jurisdiction"
    | "autoAnalysis"
    | "autoReview"
    | "inflationBps"
    | "cmaJson"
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
/** A typed amount in cents; up to 10 million. */
const monthlyCents = z.number().int().min(0).max(1_000_000_000);
const SizingSettingsInput = z.object({
  emergencyMonthsOverride: z.number().int().min(0).max(24).nullable(),
  maxDeployBps: bps.nullable(),
  monthlyContributionBps: bps.nullable(),
  /** Null goes back to the estimate from transactions. */
  monthlyExpenseOverrideCents: monthlyCents.nullable(),
  monthlyIncomeOverrideCents: monthlyCents.nullable(),
  /** A fixed amount instead of the share; null uses the share. */
  deployFixedCents: monthlyCents.nullable(),
  monthlyContributionFixedCents: monthlyCents.nullable(),
  allowSells: z.boolean(),
});

/** How much to keep aside, how much to deploy and contribute, and whether sells may be suggested. */
export async function saveSizingSettingsAction(
  raw: z.input<typeof SizingSettingsInput>,
): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const input = SizingSettingsInput.parse(raw);
    // Typed amounts are in the home currency of the moment; sizing ignores
    // them after a currency change (see `sizingSettingsOf`).
    await saveSettings(userId, { ...input, moneyOverridesCurrency: await homeCurrencyOf(userId) });
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

const AdvisorSettingsInput = z.object({
  jurisdiction: z.enum(JURISDICTIONS),
  autoAnalysis: z.boolean(),
  autoReview: z.boolean(),
  /** Null keeps the default (2%). */
  inflationBps: z.number().int().min(0).max(1_500).nullable(),
  /** Per sleeve; a missing sleeve or value keeps the default. */
  cma: z
    .partialRecord(
      z.enum(SLEEVES),
      z.object({
        returnBps: z.number().int().min(-2_000).max(3_000).nullable(),
        volBps: z.number().int().min(0).max(8_000).nullable(),
      }),
    )
    .nullable(),
});

/** Jurisdiction, background runs, and the projection assumptions. */
export async function saveAdvisorSettingsAction(
  raw: z.input<typeof AdvisorSettingsInput>,
): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    const input = AdvisorSettingsInput.parse(raw);
    // Keys come from the fixed sleeve list, never from the request body.
    const sleeves: Partial<Record<Sleeve, { returnBps?: number; volBps?: number }>> = {};
    for (const sleeve of SLEEVES) {
      const a = input.cma?.[sleeve];
      if (!a) continue;
      const entry = {
        ...(a.returnBps !== null && { returnBps: a.returnBps }),
        ...(a.volBps !== null && { volBps: a.volBps }),
      };
      if (Object.keys(entry).length > 0) sleeves[sleeve] = entry;
    }
    // "YYYY-MM": never older than the defaults the overrides replace.
    const month = new Date().toISOString().slice(0, 7);
    const asOf = month.localeCompare(DEFAULT_CMA_AS_OF) > 0 ? month : DEFAULT_CMA_AS_OF;
    const cmaJson =
      Object.keys(sleeves).length > 0
        ? JSON.stringify(CmaOverrides.parse({ sleeves, asOf }))
        : null;
    await saveSettings(userId, {
      jurisdiction: input.jurisdiction,
      autoAnalysis: input.autoAnalysis,
      autoReview: input.autoReview,
      inflationBps: input.inflationBps,
      cmaJson,
    });
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

const ProposalInput = z.object({
  listingId: z.number().int().positive(),
  isin: z.string().trim().min(12).max(12),
  ucits: z.boolean(),
});

/** The user checked a proposed instrument: the next analysis may consider it. */
export async function confirmProposalAction(
  raw: z.input<typeof ProposalInput>,
): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await confirmProposal(userId, ProposalInput.parse(raw));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

/** Not wanted: the symbol is marked invalid and isn't proposed again. */
export async function rejectProposalAction(listingId: number): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await rejectProposal(userId, z.number().int().positive().parse(listingId));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}
