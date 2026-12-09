import { ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

/**
 * A styled native <select>: the phone's own picker on touch, full keyboard
 * support everywhere, and it posts in forms. Same height as <Input>.
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => (
    <span className={cn("relative inline-flex w-full", className)}>
      <select
        ref={ref}
        className="h-11 w-full cursor-pointer appearance-none rounded-control border border-stroke bg-glass-nest pr-10 pl-3.5 text-base text-ink-1 transition-colors focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50 md:text-callout [&>option]:bg-abyss [&>option]:text-ink-1"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-ink-3"
      />
    </span>
  ),
);
Select.displayName = "Select";
