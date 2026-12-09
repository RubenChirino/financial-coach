import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * What a list or page shows when it has nothing yet: an icon, a short title,
 * one line on what fills it, and the action that does. `compact` for inside
 * a card.
 */
export function EmptyState({
  Icon,
  title,
  description,
  action,
  compact = false,
  className,
}: {
  Icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact
          ? "px-4 py-8"
          : "rounded-group border border-dashed border-stroke-strong px-6 py-16",
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-glass-2 text-hub-accent">
        <Icon className="h-6 w-6" aria-hidden />
      </div>
      <h3 className="mt-4 text-headline text-ink-1">{title}</h3>
      {description ? (
        <p className="mt-1.5 max-w-sm text-callout text-ink-2">{description}</p>
      ) : null}
      {action ? <div className="mt-6 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
