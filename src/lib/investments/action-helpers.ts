import "server-only";

import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { investEnabled } from "./config";
import { InstrumentError } from "./instruments";
import { LedgerError } from "./ledger";

/**
 * Shared by the Investments server-action files, which may only export async
 * functions themselves. Every action checks that the feature is on and that
 * there is a session; writes also refuse guests, who are read-only.
 */

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** A failure with a stable code the UI translates. */
export class ActionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ActionError";
  }
}

async function sessionUser(allowGuest: boolean): Promise<number> {
  if (!investEnabled()) throw new ActionError("disabled");
  const session = await getCurrentSession();
  if (!session) throw new ActionError("unauthenticated");
  if (!allowGuest && session.isGuest) throw new ActionError("guestReadOnly");
  return session.userId;
}

/** The signed-in user, for actions that write. */
export function requireUser(): Promise<number> {
  return sessionUser(false);
}

/** The signed-in user or guest, for actions that only read. */
export function requireViewer(): Promise<number> {
  return sessionUser(true);
}

export function failure(err: unknown): { ok: false; error: string } {
  if (err instanceof ActionError || err instanceof LedgerError || err instanceof InstrumentError) {
    return { ok: false, error: err.code };
  }
  if (err instanceof z.ZodError) return { ok: false, error: "invalid_input" };
  console.error("[investments] action failed:", err instanceof Error ? err.message : err);
  return { ok: false, error: "unknown" };
}

export { homeCurrencyOf } from "./settings";
