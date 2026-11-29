"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { getCurrentSession } from "@/lib/auth/session";

/** Up to 10 million a month, in cents; null goes back to the suggestion. */
const MonthlyInput = z.number().int().min(0).max(1_000_000_000).nullable();

export async function setDebtPlanMonthlyAction(
  raw: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };
  const parsed = MonthlyInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalidAmount" };
  await db
    .update(users)
    .set({ debtPlanMonthlyCents: parsed.data })
    .where(eq(users.id, session.userId));
  revalidatePath("/banks");
  revalidatePath("/");
  return { ok: true };
}
