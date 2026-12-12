"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { runRecurringDetectionAction } from "@/lib/recurring/actions";

export function RunDetectionButton({
  label,
  busyLabel,
  errorText,
}: {
  label: string;
  busyLabel: string;
  errorText: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();

  function handleClick() {
    startTransition(async () => {
      const res = await runRecurringDetectionAction().catch(() => ({ ok: false }));
      if (!res.ok) {
        toast.error({ title: errorText });
        return;
      }
      router.refresh();
    });
  }

  return (
    <Button variant="glass" size="sm" onClick={handleClick} disabled={pending}>
      {pending ? <Loader2 aria-hidden className="animate-spin" /> : <RefreshCw aria-hidden />}
      {pending ? busyLabel : label}
    </Button>
  );
}
