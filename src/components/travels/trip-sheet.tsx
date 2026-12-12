import type { ReactNode } from "react";
import { RouteSheet } from "@/components/ui/route-sheet";

/** The trip at `?id=`, in a sheet over the list. */
export function TripSheet({
  tripKey,
  title,
  subtitle,
  flag,
  children,
}: {
  /** A country code and a day ("PT:20647"), as detection makes them. */
  tripKey: string;
  title: string;
  subtitle: string;
  flag: string;
  children: ReactNode;
}) {
  return (
    <RouteSheet
      closeHref="/travels"
      returnTo={`[data-trip=${JSON.stringify(tripKey)}]`}
      title={title}
      description={subtitle}
      leading={<FlagTile flag={flag} />}
    >
      {children}
    </RouteSheet>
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
