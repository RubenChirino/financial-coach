"use client";

/**
 * Carries what was typed in the top bar's search to the transactions screen.
 * In memory, never in the URL: a name or an account number typed there would
 * stay in the browser's history and in the server's request logs.
 *
 * A term waits only for the navigation that carries it. One nobody took (the
 * screen showed no transactions, or the user signed out on the way) expires,
 * so it can't turn up later for someone else in the same tab.
 */
export const SEARCH_HANDOFF_MS = 10_000;

let waiting: { term: string; at: number } | null = null;
const listeners = new Set<() => void>();

export const transactionSearch = {
  send(term: string) {
    waiting = { term, at: Date.now() };
    for (const l of listeners) l();
  },
  /** The term sent since the last call, or null. Each one is handed over once. */
  take(): string | null {
    const w = waiting;
    waiting = null;
    return w && Date.now() - w.at <= SEARCH_HANDOFF_MS ? w.term : null;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
