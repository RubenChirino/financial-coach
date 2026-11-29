"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionResult, failure, requireUser } from "./action-helpers";
import { dismissAlert } from "./alerts";
import { type ReviewResult, runReview } from "./review/run";

/**
 * Server actions for the Alerts tab. The scheduler reviews holdings on its
 * own; "Check now" runs the same review at once and waits for it, so the
 * tab can say what it found.
 */

const PATH = "/investments";

export async function dismissAlertAction(id: number): Promise<ActionResult> {
  try {
    const userId = await requireUser();
    await dismissAlert(userId, z.number().int().positive().parse(id));
    revalidatePath(PATH);
    return { ok: true, data: undefined };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Reviews the user's holdings now, with the model when it can be used. A
 * cloud model the user hasn't consented to is not called: the rules alerts
 * stand, and the result says why (`llm: "cloudConsentRequired"`).
 */
export async function runReviewAction(): Promise<ActionResult<ReviewResult>> {
  try {
    const userId = await requireUser();
    const result = await runReview({ userId, trigger: "manual" });
    revalidatePath(PATH);
    return { ok: true, data: result };
  } catch (err) {
    return failure(err);
  }
}
