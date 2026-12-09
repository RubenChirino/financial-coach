import { cn } from "@/lib/utils";

/** A placeholder block shaped like what is loading. Decorative. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-chip bg-glass-2", className)} />;
}
