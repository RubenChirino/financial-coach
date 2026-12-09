import { Slot } from "@radix-ui/react-slot";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Inner spacing; "none" for cards whose content runs edge to edge (charts). */
  padding?: "none" | "sm" | "md";
  /** Lighter on hover, for cards that are a link or button (use with asChild). */
  interactive?: boolean;
  asChild?: boolean;
}

/** The basic Tides card: translucent glass, no blur (cards never blur). */
export const GlassCard = React.forwardRef<HTMLDivElement, GlassCardProps>(
  ({ padding = "md", interactive, asChild, className, ...props }, ref) => {
    const Comp = asChild ? Slot : "div";
    return (
      <Comp
        ref={ref}
        className={cn(
          "glass block rounded-card text-ink-1",
          padding === "md" && "p-5",
          padding === "sm" && "p-4",
          interactive &&
            "transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
          className,
        )}
        {...props}
      />
    );
  },
);
GlassCard.displayName = "GlassCard";
