"use client";

import { CheckCircle2, Loader2, Plane, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { useDetectStore } from "@/lib/travels/detect-store";

const TITLES = {
  running: "detectTitle",
  done: "detectDoneTitle",
  error: "detectErrorTitle",
} as const;

/**
 * Floating card for the background "detect trips" run, beside the
 * categorization one. When it finishes it refreshes the page so new trips
 * appear, then goes away by itself.
 */
export function DetectTravelsProgress() {
  const t = useTranslations("travels");
  const router = useRouter();
  const status = useDetectStore((s) => s.status);
  const total = useDetectStore((s) => s.total);
  const done = useDetectStore((s) => s.done);
  const resolved = useDetectStore((s) => s.resolved);
  const errorMsg = useDetectStore((s) => s.error);
  const dismiss = useDetectStore((s) => s.dismiss);
  const [msgIndex, setMsgIndex] = useState(0);

  useEffect(() => {
    if (status !== "running") return;
    const id = setInterval(() => setMsgIndex((i) => i + 1), 3500);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => {
    if (status !== "done") return;
    router.refresh();
    const id = setTimeout(() => dismiss(), 6000);
    return () => clearTimeout(id);
  }, [status, router, dismiss]);

  if (status === "idle") return null;

  const messages = [t("detectMsg1"), t("detectMsg2"), t("detectMsg3")];
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  return (
    <div className="w-full rounded-card border border-stroke bg-sheet p-4 text-ink-1 shadow-float glass-blur">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0">
          {status === "running" ? (
            <Loader2 aria-hidden className="size-5 animate-spin text-brand" />
          ) : status === "done" ? (
            <CheckCircle2 aria-hidden className="size-5 text-gain" />
          ) : (
            <TriangleAlert aria-hidden className="size-5 text-warn" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-callout font-semibold">
            <Plane aria-hidden className="size-4 text-brand" />
            {t(TITLES[status])}
          </div>
          {status === "running" ? (
            <>
              <p className="mt-1 text-subhead text-ink-2">
                {total > 0 ? t("detectCount", { done, total }) : t("detectMsg1")}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-glass-2">
                <div
                  className="h-full rounded-full bg-brand transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="mt-2 text-caption text-ink-3">{messages[msgIndex % messages.length]}</p>
            </>
          ) : (
            <p className="mt-1 text-subhead text-ink-2">
              {status === "done"
                ? t("detectDoneDetail", { count: resolved })
                : errorMsg === "guestReadOnly"
                  ? t("guestNudge")
                  : t("detectErrorBody")}
            </p>
          )}
        </div>
        {status !== "running" ? (
          <IconButton label={t("detectClose")} variant="plain" size="sm" onClick={dismiss}>
            <X aria-hidden />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
}
