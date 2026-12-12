"use client";

import { Slot } from "@radix-ui/react-slot";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A small panel anchored to its trigger: an info popover on a hero figure,
 * the notifications list, a "More" menu.
 *
 * Built on the browser's own `popover`: it sits in the top layer (above every
 * card and the chrome), closes on Escape and outside clicks, and the trigger
 * gets aria-expanded for free. CSS anchor positioning places it under the
 * trigger and flips it above when there is no room; browsers without anchor
 * positioning get it placed by a few lines of script instead.
 */

interface Ctx {
  id: string;
  anchor: string;
  triggerRef: React.RefObject<HTMLElement | null>;
}

const PopoverContext = React.createContext<Ctx | null>(null);

function usePopover(): Ctx {
  const ctx = React.useContext(PopoverContext);
  if (!ctx) throw new Error("Popover parts must be inside <Popover>");
  return ctx;
}

export function Popover({ children }: { children: React.ReactNode }) {
  // useId gives ":r1:"; anchor names and ids want a plain identifier.
  const raw = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const value = React.useMemo(
    () => ({ id: `pop-${raw}`, anchor: `--pop-${raw}`, triggerRef }),
    [raw],
  );
  return <PopoverContext.Provider value={value}>{children}</PopoverContext.Provider>;
}

export const PopoverTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }
>(({ asChild, style, type, ...props }, ref) => {
  const { id, anchor, triggerRef } = usePopover();
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={(el: HTMLButtonElement | null) => {
        triggerRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      type={asChild ? undefined : (type ?? "button")}
      popoverTarget={id}
      style={{ ...style, anchorName: anchor } as React.CSSProperties}
      {...props}
    />
  );
});
PopoverTrigger.displayName = "PopoverTrigger";

const GAP = 8;

function supportsAnchors(): boolean {
  return typeof CSS !== "undefined" && CSS.supports("anchor-name: --a");
}

export function PopoverContent({
  align = "end",
  className,
  style,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, "popover" | "id"> & {
  /** Which trigger edge the panel lines up with. */
  align?: "start" | "end";
}) {
  const { id, anchor, triggerRef } = usePopover();
  const ref = React.useRef<HTMLDivElement>(null);

  // Fallback placement for browsers without CSS anchor positioning.
  React.useEffect(() => {
    const el = ref.current;
    if (!el || supportsAnchors()) return;
    const place = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      if (!t || !el.matches(":popover-open")) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = align === "end" ? t.right - w : t.left;
      const below = t.bottom + GAP;
      const above = t.top - GAP - h;
      // With no room on either side it covers part of the trigger rather than
      // run off the screen; taller than the screen, it scrolls inside.
      const top =
        below + h <= window.innerHeight
          ? below
          : above > 0
            ? above
            : Math.max(GAP, window.innerHeight - h - GAP);
      el.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - w - GAP))}px`;
      el.style.top = `${top}px`;
    };
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState !== "open") return;
      place();
    };
    el.addEventListener("toggle", onToggle);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      el.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [align, triggerRef]);

  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      style={{ ...style, positionAnchor: anchor } as React.CSSProperties}
      className={cn(
        // Undo the UA's centred popover; anchor it under the trigger instead.
        "fixed inset-auto m-0 max-h-[min(70dvh,32rem)] w-max max-w-[min(22rem,calc(100vw-1rem))] overflow-y-auto rounded-card border border-stroke bg-sheet p-4 text-ink-1 shadow-float glass-blur",
        "[position-try-fallbacks:flip-block,flip-inline] mt-2",
        align === "end" ? "[position-area:bottom_span-left]" : "[position-area:bottom_span-right]",
        "open:animate-fade-in",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/** Closes the popover it sits in: put it around a menu item's button. */
export function PopoverClose({ children }: { children: React.ReactElement }) {
  const { id } = usePopover();
  return (
    <Slot {...({ popoverTarget: id, popoverTargetAction: "hide" } as Record<string, string>)}>
      {children}
    </Slot>
  );
}
