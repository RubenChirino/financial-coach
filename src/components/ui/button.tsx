import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Tides buttons: pills. `default` is the aqua primary with dark ink; `glass`
 * is the quiet secondary on a translucent fill. The older variant names stay
 * so every existing caller keeps working.
 */
const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-[background-color,color,opacity,scale] duration-(--dur-1) ease-tide active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-abyss disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-brand text-brand-ink shadow-glow hover:bg-brand-strong",
        glass: "border border-stroke bg-glass-2 text-ink-1 hover:bg-glass-3",
        destructive: "bg-loss text-abyss hover:opacity-90",
        outline: "border border-stroke bg-transparent text-ink-1 hover:bg-glass-2",
        secondary: "bg-glass-2 text-ink-1 hover:bg-glass-3",
        ghost: "text-ink-2 hover:bg-glass-2 hover:text-ink-1",
        link: "rounded-none text-brand underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-5 text-callout",
        sm: "h-8 px-3.5 text-subhead",
        lg: "h-12 px-7 text-body",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
