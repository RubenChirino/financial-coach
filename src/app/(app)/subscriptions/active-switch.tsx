"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Switch } from "@/components/ui/switch";
import { setSubscriptionActiveAction } from "@/lib/recurring/actions";

/**
 * Counts a subscription in the totals or not.
 *
 * The detector is heuristic — it's easy to misclassify a tuition or mortgage
 * payment as recurring and miss a cancelled Netflix. This switch gives the
 * user the final say. It moves at once and goes back if saving fails.
 */
export function ActiveSwitch({
  id,
  isActive,
  disabled,
  label,
  errorText,
}: {
  id: number;
  isActive: boolean;
  disabled?: boolean;
  label: string;
  errorText: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(isActive);

  function onChange(next: boolean) {
    startTransition(async () => {
      setShown(next);
      const res = await setSubscriptionActiveAction(id, next).catch(() => ({ ok: false }));
      if (!res.ok) toast.error({ title: errorText });
      router.refresh();
    });
  }

  return (
    <Switch
      checked={shown}
      onChange={(e) => onChange(e.target.checked)}
      disabled={disabled || pending}
      aria-label={label}
    />
  );
}
