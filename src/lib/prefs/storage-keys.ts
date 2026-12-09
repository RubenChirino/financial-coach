/**
 * localStorage keys for display preferences. A plain module (no "use client")
 * so the server-rendered prefs script and the client stores share them.
 */
export const PREF_KEYS = {
  /** "1" when amounts are hidden. Kept from the original privacy store. */
  privacy: "coin_privacy",
  /** "reduce" | "full"; absent means follow the OS. */
  motion: "fc_motion",
  /** "reduce" | "full"; absent means follow the OS and browser support. */
  transparency: "fc_transparency",
} as const;
