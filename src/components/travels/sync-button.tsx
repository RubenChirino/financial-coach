"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useDetectStore } from "@/lib/travels/detect-store";

/**
 * Looks for trips in the background (finding the country of payments that only
 * name a city) and returns at once. The floating `DetectTravelsProgress` card
 * shows how it goes, on any page.
 */
export function SyncButton({ primary = false }: { primary?: boolean }) {
  const t = useTranslations("travels");
  const running = useDetectStore((s) => s.status === "running");
  const start = useDetectStore((s) => s.start);
  return (
    <Button
      type="button"
      size="sm"
      variant={primary ? "default" : "glass"}
      onClick={() => start()}
      disabled={running}
    >
      {running ? <Loader2 aria-hidden className="animate-spin" /> : <RefreshCw aria-hidden />}
      {running ? t("syncing") : t("syncButton")}
    </Button>
  );
}
