"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

/**
 * The trip at `?id=`, in a sheet over the list. Its content is rendered on
 * the server; closing slides it out first, then takes the id off the URL.
 */
export function TripSheet({
  tripKey,
  title,
  subtitle,
  flag,
  children,
}: {
  tripKey: string;
  title: string;
  subtitle: string;
  flag: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);

  function closed() {
    // Still open: the page is being left (Back), so the URL isn't ours to change.
    if (open) return;
    // Back to the card it came from; Radix only knows about its own triggers.
    document
      .querySelector<HTMLElement>(`[data-trip="${CSS.escape(tripKey)}"]`)
      ?.focus({ preventScroll: true });
    router.replace("/travels", { scroll: false });
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        tabIndex={-1}
        className="focus-visible:outline-none"
        // Start at the top, not on the first thing that can take focus.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={closed}
      >
        <SheetHeader>
          <div className="flex items-center gap-3">
            <FlagTile flag={flag} />
            <div className="min-w-0">
              <SheetTitle className="truncate">{title}</SheetTitle>
              <SheetDescription>{subtitle}</SheetDescription>
            </div>
          </div>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}

export function FlagTile({ flag }: { flag: string }) {
  return (
    <span
      aria-hidden
      className="flex size-11 shrink-0 items-center justify-center rounded-control bg-glass-2 text-title"
    >
      {flag}
    </span>
  );
}
