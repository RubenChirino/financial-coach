"use client";

import { CheckCircle2, Loader2, Sparkles, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import {
  type CategorizeStatus,
  categorizedCount,
  useCategorizeStore,
} from "@/lib/categorize/store";

function StatusIcon({ status }: { status: CategorizeStatus }) {
  if (status === "running") return <Loader2 className="size-5 animate-spin text-brand" />;
  if (status === "done") return <CheckCircle2 className="size-5 text-gain" />;
  return <TriangleAlert className="size-5 text-warn" />;
}

/** Why some rows were left for later when the LLM step did not run. */
function SkippedNote() {
  const t = useTranslations("transactions");
  const skipped = useCategorizeStore((s) => s.skipped);
  const reason = useCategorizeStore((s) => s.llmSkipped);
  if (skipped === 0 || !reason) return null;
  const key =
    reason === "cloudConsentRequired"
      ? "catSkippedConsent"
      : reason === "unavailable"
        ? "catSkippedUnavailable"
        : "catSkippedRateLimited";
  return <span className="mt-1 block text-ink-3">{t(key, { count: skipped })}</span>;
}

/**
 * Floating, page-persistent progress card for the background categorization run.
 *
 * Mounted once at the app root so it survives navigation. While running it shows
 * a progress bar plus rotating reassurance messages (large accounts take a
 * while — this signals "working, not broken"). On completion it refreshes the
 * route so freshly-categorized rows appear, then auto-dismisses.
 */
export function CategorizeProgress() {
  const t = useTranslations("transactions");
  const router = useRouter();
  const status = useCategorizeStore((s) => s.status);
  const total = useCategorizeStore((s) => s.total);
  const done = useCategorizeStore((s) => s.done);
  const errors = useCategorizeStore((s) => s.errors);
  const corrected = useCategorizeStore((s) => s.corrected);
  const errorMsg = useCategorizeStore((s) => s.error);
  const dismiss = useCategorizeStore((s) => s.dismiss);
  const count = useCategorizeStore(categorizedCount);

  const [msgIndex, setMsgIndex] = useState(0);

  // Rotate reassurance messages while running.
  useEffect(() => {
    if (status !== "running") return;
    const id = setInterval(() => setMsgIndex((i) => i + 1), 3500);
    return () => clearInterval(id);
  }, [status]);

  // On completion: refresh so new categories render, then auto-dismiss.
  useEffect(() => {
    if (status !== "done") return;
    router.refresh();
    const id = setTimeout(() => dismiss(), 6000);
    return () => clearTimeout(id);
  }, [status, router, dismiss]);

  if (status === "idle") return null;

  const messages = [
    t("catProgressMsg1"),
    t("catProgressMsg2"),
    t("catProgressMsg3"),
    t("catProgressMsg4"),
  ];
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const titleKey =
    status === "running"
      ? "catProgressTitle"
      : status === "done"
        ? "catDoneTitle"
        : "catErrorTitle";
  const errorText =
    errorMsg === "guestReadOnly" ? t("guestNudge") : (errorMsg ?? t("categorizeToastError"));

  return (
    <div className="w-full">
      <div className="rounded-card border border-stroke bg-sheet p-4 text-ink-1 shadow-float glass-blur">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 shrink-0">
            <StatusIcon status={status} />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-callout font-semibold">
              <Sparkles className="size-4 text-brand" />
              {t(titleKey)}
            </div>

            {status === "running" ? (
              <>
                <p className="mt-1 text-subhead text-ink-2">
                  {total > 0 ? t("catProgressCount", { done, total }) : t("catProgressMsg1")}
                </p>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-glass-2">
                  <div
                    className="h-full rounded-full bg-brand transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="mt-2 text-caption text-ink-3">
                  {messages[msgIndex % messages.length]}
                </p>
              </>
            ) : status === "done" ? (
              <p className="mt-1 text-subhead text-ink-2">
                {t("catDoneDetail", { count })}
                {corrected > 0 ? ` · ${t("catDoneCorrected", { count: corrected })}` : ""}
                {errors > 0 ? ` · ${t("catDoneErrors", { count: errors })}` : ""}
                <SkippedNote />
              </p>
            ) : (
              <p className="mt-1 text-subhead text-ink-2">{errorText}</p>
            )}
          </div>

          {status !== "running" ? (
            <IconButton label={t("catClose")} variant="plain" size="sm" onClick={dismiss}>
              <X aria-hidden />
            </IconButton>
          ) : null}
        </div>
      </div>
    </div>
  );
}
