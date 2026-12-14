"use client";

import { useEffect } from "react";
import { draftStorage, pruneDrafts } from "@/app/(app)/advisor/draft";

/**
 * Drops this tab's unsent Coach questions of people who no longer exist (see
 * `pruneDrafts`). Rendered on the lock screen and onboarding: where a tab
 * lands once its person was removed or the install wiped.
 */
export function DraftJanitor({ owners }: { owners: string[] }) {
  useEffect(() => pruneDrafts(draftStorage(), owners), [owners]);
  return null;
}
