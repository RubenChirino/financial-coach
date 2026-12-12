"use client";

import { CheckCircle2, Info, RefreshCw, TriangleAlert, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, type ButtonProps } from "@/components/ui/button";
import { type SyncOutcome, syncOutcome } from "@/lib/accounts/sync-result";
import { syncAllAccountsAction } from "@/lib/gocardless/actions";
import { syncAllTrueLayerAccountsAction } from "@/lib/truelayer/actions";
import { cn } from "@/lib/utils";

const TONE = {
  done: { tone: "gain", Icon: CheckCircle2 },
  partial: { tone: "warn", Icon: TriangleAlert },
  failed: { tone: "loss", Icon: XCircle },
  nothing: { tone: "neutral", Icon: Info },
} as const;

export function SyncButton({ label, size }: { label: string; size?: ButtonProps["size"] }) {
  const t = useTranslations("bank");
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<SyncOutcome | null>(null);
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
      setResult(syncOutcome([gc, tl]));
      router.refresh();
    });
  }

  const look = result && TONE[result.kind];
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="glass" size={size} onClick={onClick} disabled={isPending}>
        <RefreshCw aria-hidden className={cn(isPending && "animate-spin")} />
        {label}
      </Button>
      {/* Always there, so a screen reader hears the result when it arrives. */}
      <span role="status">
        {result && look ? (
          <Badge tone={look.tone}>
            <look.Icon aria-hidden />
            {"inserted" in result
              ? t(result.kind === "done" ? "syncDone" : "syncPartial", { count: result.inserted })
              : t(result.kind === "failed" ? "syncFailed" : "syncNothing")}
          </Badge>
        ) : null}
      </span>
    </div>
  );
}
