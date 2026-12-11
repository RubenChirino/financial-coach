"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./sheet";

/**
 * A sheet for what the URL says is open (`?id=`). Its content is rendered on
 * the server; closing slides it out first, then goes to `closeHref`. Give it
 * a `key` per item, so opening another one starts open.
 */
export function RouteSheet({
  closeHref,
  returnTo,
  title,
  description,
  leading,
  children,
}: {
  closeHref: string;
  /** Selector of the card or row it came from, which gets the focus back. */
  returnTo: string;
  title: string;
  description?: string;
  leading?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);

  function closed(e: Event) {
    // Still open: the page is being left (Back), so the URL isn't ours to change.
    if (open) return;
    // After a reload nothing opened it, so go by the selector.
    e.preventDefault();
    document.querySelector<HTMLElement>(returnTo)?.focus({ preventScroll: true });
    router.replace(closeHref, { scroll: false });
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        tabIndex={-1}
        className="focus-visible:outline-none"
        {...(description ? {} : { "aria-describedby": undefined })}
        // Start at the top, not on the first thing that can take focus.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={closed}
      >
        <SheetHeader>
          <div className="flex items-center gap-3">
            {leading}
            <div className="min-w-0">
              <SheetTitle className="truncate">{title}</SheetTitle>
              {description ? <SheetDescription>{description}</SheetDescription> : null}
            </div>
          </div>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
