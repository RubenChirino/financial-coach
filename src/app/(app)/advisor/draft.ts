/**
 * The Coach's unsent question, kept per person and per conversation in this
 * tab's `sessionStorage`. When another tab switches person, this tab reloads
 * at once (see `@/lib/auth/person-guard`), and a question typed but not sent,
 * or waiting on the cloud consent dialog, would be lost with its memory. The
 * same person finds it again in this tab when they come back; nobody else
 * ever sees it, since the key names the person the page was rendered for.
 * It is removed once the server has the question.
 */

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "fc-advisor-draft";

/** Null on a page about no one (a guest, OAuth mode): nothing is kept. */
export function draftKey(person: string | null, conversationId: number | null): string | null {
  return person === null ? null : `${PREFIX}:${person}:${conversationId ?? "new"}`;
}

/** The tab's storage, or null where there is none (or it is blocked). */
export function draftStorage(): DraftStorage | null {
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
