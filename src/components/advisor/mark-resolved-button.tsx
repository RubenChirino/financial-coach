"use client";

import { Check, CheckCircle2, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { dismissInsightAction } from "@/lib/insights/actions";

/**
 * "Mark resolved" button for the digest hero brief.
 *
 * Resolves the top insight shown in the hero (if any) by calling
 * `dismissInsightAction`. Shows inline feedback and refreshes the server
 * component so the digest re-renders without the resolved item.
 *
 * When there's no active insight to resolve the button is disabled with a
 * tooltip — we don't hide it so the hero card keeps its two-button symmetry.
 */
export function MarkResolvedButton({
  topInsightKey,
  label,
  resolvedLabel,
  noneLabel,
}: {
  topInsightKey: string | null;
  label: string;
  resolvedLabel: string;
  noneLabel: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [justResolved, setJustResolved] = useState(false);

  useEffect(() => {
    if (!justResolved) return;
    const id = setTimeout(() => setJustResolved(false), 2500);
    return () => clearTimeout(id);
  }, [justResolved]);

  function onClick() {
    if (topInsightKey == null) return;
    startTransition(async () => {
      await dismissInsightAction(topInsightKey);
      setJustResolved(true);
      router.refresh();
    });
  }

  const disabled = topInsightKey == null || isPending;

  return (
    <Button
      type="button"
      variant="glass"
      onClick={onClick}
      disabled={disabled}
      title={topInsightKey == null ? noneLabel : label}
    >
      {isPending ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : justResolved ? (
        <Check className="h-4 w-4" />
      ) : (
        <CheckCircle2 className="h-4 w-4" />
      )}
      {justResolved ? resolvedLabel : label}
    </Button>
  );
}
