"use client";

import { useSyncExternalStore } from "react";

/**
 * The current page's guided tour, so the profile sheet (and later ⌘K) can
 * start it without knowing which page is open. A page's `TourButton`
 * registers its tour while mounted; most pages have none.
 */
type StartTour = () => void;

let current: StartTour | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export const tourStore = {
  /** Registers `start` as the page's tour; returns the unregister function. */
  register(start: StartTour): () => void {
    current = start;
    emit();
    return () => {
      if (current !== start) return;
      current = null;
      emit();
    };
  },
  get: (): StartTour | null => current,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** The current page's tour starter, or null when the page has no tour. */
export function useCurrentTour(): StartTour | null {
  return useSyncExternalStore(tourStore.subscribe, tourStore.get, () => null);
}
