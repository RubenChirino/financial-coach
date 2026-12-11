"use client";

/**
 * Carries what was typed in the top bar's search to the transactions screen.
 * In memory, never in the URL: a name or an account number typed there would
 * stay in the browser's history and in the server's request logs.
 */
let waiting: string | null = null;
const listeners = new Set<() => void>();

export const transactionSearch = {
  send(term: string) {
    waiting = term;
    for (const l of listeners) l();
  },
  /** The term sent since the last call, or null. Each one is handed over once. */
  take(): string | null {
    const term = waiting;
    waiting = null;
    return term;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
