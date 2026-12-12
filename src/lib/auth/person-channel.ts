/**
 * Tells this browser's other tabs who is signed in on a local install with
 * several people. All tabs share one session cookie, so after a switch an
 * open tab would show one person while its requests act for another. Each
 * tab reloads instead (`TidesShell` listens). Forms about a person also send
 * that person's id, which the server checks.
 */
const CHANNEL = "fc-person";

/** `personId` just unlocked; null: someone signed out to switch person. */
export function announcePerson(personId: number | null): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(personId);
  channel.close();
}

/** Calls `onChange` when another tab signs in as someone else. Returns the cleanup. */
export function onOtherPerson(personId: number, onChange: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data !== personId) onChange();
  };
  return () => channel.close();
}
