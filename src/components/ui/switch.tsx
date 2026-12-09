import * as React from "react";
import { cn } from "@/lib/utils";

export type SwitchProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "role">;

/**
 * An on/off switch. A real checkbox underneath (`role="switch"`), so it works
 * in forms, with the keyboard and without JavaScript; give it a <label> or an
 * `aria-label`.
 */
export const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="checkbox"
      // biome-ignore lint/a11y/useAriaPropsForRole: on a native checkbox the browser maps `checked` onto the switch state (HTML-AAM); a fixed aria-checked would go stale when uncontrolled.
      role="switch"
      className={cn(
        "relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full border border-stroke bg-glass-3 transition-colors duration-(--dur-2) checked:border-transparent checked:bg-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-abyss disabled:cursor-not-allowed disabled:opacity-50",
        "before:absolute before:top-0.5 before:left-0.5 before:size-[22px] before:rounded-full before:bg-ink-1 before:shadow-glass before:transition-[translate,background-color] before:duration-(--dur-2) before:ease-spring checked:before:translate-x-5 checked:before:bg-brand-ink",
        className,
      )}
      {...props}
    />
  ),
);
Switch.displayName = "Switch";
