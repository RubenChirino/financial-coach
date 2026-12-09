import { Slot } from "@radix-ui/react-slot";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: an icon alone says nothing to a screen reader. */
  label: string;
  /** "glass" sits on cards and chrome; "plain" has no fill until hovered. */
  variant?: "glass" | "plain";
  size?: "sm" | "md";
  asChild?: boolean;
}

/** A round icon-only button (40px, 32px small) with a required label. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, variant = "glass", size = "md", asChild, className, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        aria-label={label}
        title={label}
        type={asChild ? undefined : (type ?? "button")}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full text-ink-1 transition-[background-color,scale] duration-(--dur-1) active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
          size === "md" ? "h-10 w-10 [&_svg]:size-[18px]" : "h-8 w-8 [&_svg]:size-4",
          variant === "glass"
            ? "border border-stroke bg-glass-2 hover:bg-glass-3"
            : "text-ink-2 hover:bg-glass-2 hover:text-ink-1",
          className,
        )}
        {...props}
      />
    );
  },
);
IconButton.displayName = "IconButton";
