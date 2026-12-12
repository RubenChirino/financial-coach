"use client";

/**
 * Carries what was typed in the top bar's search to the transactions screen.
 * In memory, never in the URL: a name or an account number typed there would
 * stay in the browser's history and in the server's request logs.
 *
 * A term waits for the navigation that carries it, however long that takes,
 * and no longer: once the user ends up anywhere else (another screen, the
 * lock screen), it is dropped, so it can't turn up later for someone else in
 * the same tab.
 */
const TARGET = "/transactions";

let waiting: string | null = null;
const listeners = new Set<() => void>();

export const transactionSearch = {
  send(term: string) {
    waiting = term;
    for (const l of listeners) l();
  },
  /** The term sent since the last call, or null. Each one is handed over once. */
  take(): string | null {
    const w = waiting;
    waiting = null;
    return w;
  },
  /** The page is now `pathname`: a term on its way elsewhere was abandoned. */
  arrived(pathname: string) {
    if (pathname !== TARGET) waiting = null;
  },
  /** The app's shell went away (signed out): nothing waits any more. */
  drop() {
    waiting = null;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
