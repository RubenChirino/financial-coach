/**
 * The Coach's unsent question, kept per person and per conversation in this
 * tab's `sessionStorage`. When another tab switches person, this tab reloads
 * at once (see `@/lib/auth/person-guard`), and a question typed but not sent,
 * or waiting on the cloud consent dialog, would be lost with its memory. The
 * same person finds it again in this tab when they come back; nobody else
 * ever sees it, since the key names the person the page was rendered for
 * (`draftOwner`, which no one else ever gets, even after a database restore).
 * It is removed once the server has the question, and when its person no
 * longer exists (`pruneDrafts`).
 */

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "fc-advisor-draft";

/**
 * `owner` is the page's `draftOwner` (`@/lib/advisor/draft-owner`). Null on a
 * page about no one (a guest, OAuth mode): nothing is kept.
 */
export function draftKey(owner: string | null, conversationId: number | null): string | null {
  return owner === null ? null : `${PREFIX}:${owner}:${conversationId ?? "new"}`;
}

/**
 * Remove the drafts of everyone not in `liveOwners`: a person removed, or the
 * whole install wiped. Run where a tab lands once its person is gone (the
 * lock screen, onboarding), so their text doesn't outlive them in the tab.
 */
export function pruneDrafts(storage: Storage | null, liveOwners: readonly string[]): void {
  if (!storage) return;
  try {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    for (const key of keys) {
      const owner = key?.startsWith(`${PREFIX}:`) ? key.split(":")[1] : undefined;
      if (key && owner !== undefined && !liveOwners.includes(owner)) storage.removeItem(key);
    }
  } catch {
    // Blocked storage keeps nothing to remove.
  }
}

/** The tab's storage, or null where there is none (or it is blocked). */
export function draftStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readDraft(storage: DraftStorage | null, key: string | null): string {
  if (!storage || !key) return "";
  try {
    return storage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Keep `text` as the draft; an empty one removes it. */
export function saveDraft(storage: DraftStorage | null, key: string | null, text: string): void {
  if (!storage || !key) return;
  try {
    if (text.trim()) storage.setItem(key, text);
    else storage.removeItem(key);
  } catch {
    // Full or blocked: the draft just isn't kept.
  }
}

/**
 * Remove the draft once `sent` reached the server, unless it has changed
 * since: a question typed while the last one was on its way stays.
 */
export function clearSentDraft(storage: DraftStorage | null, key: string | null, sent: string) {
  if (readDraft(storage, key).trim() === sent.trim()) saveDraft(storage, key, "");
}
