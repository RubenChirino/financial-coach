/**
 * One answer from the two providers' sync passes. Nothing here reaches a
 * bank: the button runs both and this says what to tell the user.
 */

export type ProviderSync =
  /** `accounts` is how many were linked; 0 when nothing is. */
  | { ok: true; data?: { inserted: number; accounts: number; failed: number } }
  /** `error` is absent when the request itself didn't get through. */
  | { ok: false; error?: string };

export type SyncOutcome =
  | { kind: "done" | "partial"; inserted: number }
  /** Nothing could be synced. */
  | { kind: "failed" }
  /** Neither provider has an account linked (only demo banks, or files). */
  | { kind: "nothing" };

/**
 * "done" only when every connected provider synced every account. When some
 * of it failed, what did arrive is still counted. A provider with nothing
 * linked had nothing to do; one with linked accounts but no keys failed.
 */
export function syncOutcome(passes: readonly ProviderSync[]): SyncOutcome {
  const linked = (p: ProviderSync) => (p.ok ? (p.data?.accounts ?? 1) : 1);
  const tried = passes.filter((p) => linked(p) > 0);
  if (tried.length === 0) return { kind: "nothing" };
  // Synced: at least one of its accounts came through.
  const synced = tried.flatMap((p) =>
    p.ok && (p.data ? p.data.accounts > p.data.failed : true) ? [p] : [],
  );
  if (synced.length === 0) return { kind: "failed" };
  const failed = synced.length < tried.length || synced.some((p) => (p.data?.failed ?? 0) > 0);
  return {
    kind: failed ? "partial" : "done",
    inserted: synced.reduce((n, p) => n + (p.data?.inserted ?? 0), 0),
  };
}
