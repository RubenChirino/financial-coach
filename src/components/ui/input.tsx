import * as React from "react";
import { cn } from "@/lib/utils";

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        // 44px tall for touch; 16px text on phones so iOS doesn't zoom in on focus.
        "flex h-11 w-full rounded-control border border-stroke bg-glass-nest px-3.5 text-base text-ink-1 transition-colors file:border-0 file:bg-transparent file:text-subhead file:font-medium placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-loss md:text-callout",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";
