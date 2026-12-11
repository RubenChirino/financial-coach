"use client";

import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, type ButtonProps } from "@/components/ui/button";
import { syncAllAccountsAction } from "@/lib/gocardless/actions";
import { syncAllTrueLayerAccountsAction } from "@/lib/truelayer/actions";
import { cn } from "@/lib/utils";

type SyncResult = { ok: true; inserted: number } | { ok: false } | null;

export function SyncButton({ label, size }: { label: string; size?: ButtonProps["size"] }) {
  const t = useTranslations("bank");
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<SyncResult>(null);
  const router = useRouter();

  // Auto-clear the status pill after 4 s.
  useEffect(() => {
    if (!result) return;
    const id = setTimeout(() => setResult(null), 4000);
    return () => clearTimeout(id);
  }, [result]);

  function onClick() {
    setResult(null);
    startTransition(async () => {
      // Run both providers' sync passes in parallel — TrueLayer only touches
      // its own "truelayer" requisition rows, and the GoCardless action only
      // its own. Errors from one shouldn't block the other.
      const [gc, tl] = await Promise.all([
        syncAllAccountsAction().catch(() => ({ ok: false as const })),
        syncAllTrueLayerAccountsAction().catch(() => ({ ok: false as const })),
      ]);
      if (!gc.ok && !tl.ok) {
        setResult({ ok: false });
      } else {
        const inserted =
          (gc.ok && gc.data ? gc.data.inserted : 0) + (tl.ok && tl.data ? tl.data.inserted : 0);
        setResult({ ok: true, inserted });
      }
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="glass" size={size} onClick={onClick} disabled={isPending}>
        <RefreshCw aria-hidden className={cn(isPending && "animate-spin")} />
        {label}
      </Button>
      {/* Always there, so a screen reader hears the result when it arrives. */}
      <span role="status">
        {result ? (
          <Badge tone={result.ok ? "gain" : "loss"}>
            {result.ok ? <CheckCircle2 aria-hidden /> : <XCircle aria-hidden />}
            {result.ok ? t("syncDone", { count: result.inserted }) : t("syncFailed")}
          </Badge>
        ) : null}
      </span>
    </div>
  );
}
