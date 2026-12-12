"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { cn } from "@/lib/utils";
import { RememberOpener, useReturnFocus } from "./return-focus";

/**
 * A sheet: the panel forms, details and filters open in. On phones it rises
 * from the bottom (thumb reach, a grabber on top); from 768px it slides in
 * from the right as a side panel. Built on Radix Dialog, so focus is trapped,
 * Escape and the scrim close it, and the page behind is inert.
 */
export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

const SIDES = {
  // Bottom below md, right from md.
  auto: "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-sheet border-t pb-[max(env(safe-area-inset-bottom),1.25rem)] data-[state=open]:animate-sheet-in data-[state=closed]:animate-sheet-out md:inset-y-2 md:right-2 md:left-auto md:bottom-2 md:max-h-none md:w-[440px] md:rounded-group md:border md:pb-6 md:data-[state=open]:animate-panel-in md:data-[state=closed]:animate-panel-out",
  bottom:
    "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-sheet border-t pb-[max(env(safe-area-inset-bottom),1.25rem)] data-[state=open]:animate-sheet-in data-[state=closed]:animate-sheet-out",
  right:
    "inset-y-2 right-2 w-[min(440px,calc(100vw-1rem))] rounded-group border data-[state=open]:animate-panel-in data-[state=closed]:animate-panel-out",
} as const;

export const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    side?: keyof typeof SIDES;
    hideClose?: boolean;
    /**
     * Keeps the sheet open (Escape, a click outside and its close button do
     * nothing) while a save is running, so its outcome is seen where it began.
     */
    locked?: boolean;
  }
>(
  (
    {
      side = "auto",
      hideClose,
      locked = false,
      className,
      children,
      onCloseAutoFocus,
      onEscapeKeyDown,
      onInteractOutside,
      ...props
    },
    ref,
  ) => {
    const focus = useReturnFocus(onCloseAutoFocus);
    const t = useTranslations("common.a11y");
    return (
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            "fixed z-50 flex flex-col gap-4 overflow-y-auto overscroll-contain border-stroke bg-sheet px-5 pt-3 text-ink-1 shadow-float glass-blur md:px-6 md:pt-6",
            SIDES[side],
            className,
          )}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          onEscapeKeyDown={(e) => {
            if (locked) e.preventDefault();
            onEscapeKeyDown?.(e);
          }}
          onInteractOutside={(e) => {
            if (locked) e.preventDefault();
            onInteractOutside?.(e);
          }}
          {...props}
        >
          <RememberOpener opener={focus.opener} />
          {side !== "right" ? (
            <div
              aria-hidden
              className={cn(
                "mx-auto h-1 w-10 shrink-0 rounded-full bg-ink-4",
                side === "auto" && "md:hidden",
              )}
            />
          ) : null}
          {children}
          {!hideClose ? (
            <DialogPrimitive.Close
              disabled={locked}
              className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-glass-2 hover:text-ink-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:top-4 md:right-4"
              aria-label={t("close")}
            >
              <X className="size-4" />
            </DialogPrimitive.Close>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    );
  },
);
SheetContent.displayName = "SheetContent";

export function SheetHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 pr-10", className)} {...props} />;
}

export function SheetFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mt-auto flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-title text-ink-1", className)} {...props} />
));
SheetTitle.displayName = "SheetTitle";

export const SheetDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-callout text-ink-2", className)}
    {...props}
  />
));
SheetDescription.displayName = "SheetDescription";
