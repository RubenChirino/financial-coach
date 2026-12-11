/**
 * One answer from the two providers' sync passes. Nothing here reaches a
 * bank: the button runs both and this says what to tell the user.
 */

export type ProviderSync =
  | { ok: true; data?: { inserted: number; failed: number } }
  /** `error` is absent when the request itself didn't get through. */
  | { ok: false; error?: string };

export type SyncOutcome =
  | { kind: "done" | "partial"; inserted: number }
  /** Nothing could be synced. */
  | { kind: "failed" };

/** A provider nobody connected: it has nothing to sync, so it didn't fail. */
const NOT_CONNECTED = new Set(["noCredentials", "noTrueLayerCredentials"]);

/**
 * "done" only when every connected provider synced every account. When some
 * of it failed, what did arrive is still counted.
 */
export function syncOutcome(passes: readonly ProviderSync[]): SyncOutcome {
  const tried = passes.filter((p) => p.ok || !NOT_CONNECTED.has(p.error ?? ""));
  const synced = tried.filter((p) => p.ok);
  if (synced.length === 0) return { kind: "failed" };
  const failed = synced.length < tried.length || synced.some((p) => (p.data?.failed ?? 0) > 0);
  return {
    kind: failed ? "partial" : "done",
    inserted: synced.reduce((n, p) => n + (p.data?.inserted ?? 0), 0),
  };
}
