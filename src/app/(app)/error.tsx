"use client";

import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/glass-card";

/**
 * A page that throws renders this inside the shell, so navigation keeps
 * working. The error's message is not shown: in production Next replaces it
 * with a generic one, and server details must not reach the browser anyway.
 */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("common");
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto max-w-md py-12">
      <GlassCard role="alert" className="space-y-3 p-6 text-center">
        <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-loss-soft text-loss">
          <AlertTriangle aria-hidden className="size-5" />
        </div>
        <h2 className="text-headline text-ink-1">{t("pageErrorTitle")}</h2>
        <p className="text-subhead text-ink-2">{t("pageErrorBody")}</p>
        {error.digest ? <p className="font-mono text-micro text-ink-3">{error.digest}</p> : null}
        <Button type="button" onClick={reset}>
          {t("retry")}
        </Button>
      </GlassCard>
    </div>
  );
}
