"use server";

import { z } from "zod";
import { ActionError, type ActionResult, failure, requireViewer } from "./action-helpers";
import { getHoldingDetail, type HoldingDetail } from "./holding-detail";

/** The holding sheet's data, loaded when it opens. Read-only, so guests may call it. */
export async function getHoldingDetailAction(key: string): Promise<ActionResult<HoldingDetail>> {
  try {
    const userId = await requireViewer();
    const parsed = z.string().max(40).parse(key);
    const detail = await getHoldingDetail(userId, parsed);
    if (!detail) throw new ActionError("not_found");
    return { ok: true, data: detail };
  } catch (err) {
    return failure(err);
  }
}
