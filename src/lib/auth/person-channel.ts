/**
 * Tells this browser's other tabs who is signed in on a local install with
 * several people. All tabs share one session cookie, so after a switch an
 * open tab would show one person while its requests act for another. Each
 * tab reloads instead (`TidesShell` listens). This only makes it quick: every
 * request of a page names the person it was rendered for, and the server
 * refuses one naming someone else (see `./person-guard.ts`).
 */
const CHANNEL = "fc-person";

/**
 * This tab's id: a tab hears its own announcements too (a `BroadcastChannel`
 * reaches every other channel object of the same name, its own tab's
 * included), and must not reload over the page it is going to.
 */
const TAB = typeof crypto === "undefined" ? "" : (crypto.randomUUID?.() ?? String(Math.random()));

interface Announcement {
  personId: number | null;
  from: string;
}

/** `personId` just unlocked; null: someone signed out to switch person. */
export function announcePerson(personId: number | null): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ personId, from: TAB } satisfies Announcement);
  channel.close();
}

/** Calls `onChange` when another tab signs in as someone else. Returns the cleanup. */
export function onOtherPerson(personId: number, onChange: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<Partial<Announcement> | null>) => {
    if (event.data?.from === TAB) return;
    if (event.data?.personId !== personId) onChange();
  };
  return () => channel.close();
}
