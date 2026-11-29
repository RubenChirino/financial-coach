import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { type InvestSettingsRow, investSettings } from "@/db/schema";

/** The user's Investments settings, or null before anything was saved. */
export async function getInvestSettings(userId: number): Promise<InvestSettingsRow | null> {
  const [row] = await db.select().from(investSettings).where(eq(investSettings.userId, userId));
  return row ?? null;
}

/** The user's home currency: holdings, sizing and orders are shown in it. */
export { homeCurrencyOf } from "@/lib/accounts/balances";
