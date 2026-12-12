"use server";

import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { MAX_SEARCH } from "@/lib/transactions/filters";
import { type CommandResults, searchCommands } from "./search";

const inputSchema = z.object({
  query: z.string().trim().min(1).max(MAX_SEARCH),
  /** The language the page is in, for category names. */
  language: z.enum(["es", "en"]),
});

/**
 * ⌘K's search of the signed-in user's own data. Read-only, so guests may use
 * it too; the query is never logged or stored.
 */
export async function searchCommandAction(input: unknown): Promise<CommandResults | null> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return null;
  const session = await getCurrentSession();
  if (!session) return null;
  return searchCommands(session.userId, parsed.data.query, parsed.data.language);
}
