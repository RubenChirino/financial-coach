"use client";

import { Loader2 } from "lucide-react";
import { useLinkStatus } from "next/link";
import { cn } from "@/lib/utils";

/**
 * A small spinner inside a `<Link>` while its page loads, for links that only
 * change the query: nothing else on screen says the tap was heard. Keeps its
 * space, so the row doesn't move.
 */
export function LinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <Loader2
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 text-hub-accent transition-opacity duration-(--dur-1)",
        pending ? "animate-spin opacity-100" : "opacity-0",
        className,
      )}
    />
  );
}
