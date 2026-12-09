import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-semibold [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "bg-chip text-ink-2",
        brand: "bg-brand-soft text-brand",
        gain: "bg-gain-soft text-gain",
        loss: "bg-loss-soft text-loss",
        warn: "bg-warn-soft text-warn",
        outline: "border border-stroke text-ink-2",
      },
      size: {
        sm: "h-5 px-2 text-micro tracking-normal",
        md: "h-6 px-2.5 text-caption",
      },
    },
    defaultVariants: { tone: "neutral", size: "md" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

/** A small status chip: "Overspent", "Price up", "Imported". */
export function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size }), className)} {...props} />;
}
