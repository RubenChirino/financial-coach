"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import { RouteSheet } from "@/components/ui/route-sheet";
import { rowSelector } from "./row-selector";

const WIDE = "(min-width: 64rem)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * The selected category: beside the list on a wide screen, where one is
 * always selected, and in a sheet below that, only after picking one.
 */
export function CategoryPanel({
  categoryId,
  picked,
  title,
  description,
  leading,
  children,
}: {
  categoryId: number;
  /** The URL names this category; otherwise it is just the first one. */
  picked: boolean;
  title: string;
  description: string;
  leading: ReactNode;
  children: ReactNode;
}) {
  const wide = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  if (!wide) {
    return picked ? (
      <RouteSheet
        key={categoryId}
        closeHref="/categories"
        returnTo={rowSelector(categoryId)}
        title={title}
        description={description}
        leading={leading}
      >
        {children}
      </RouteSheet>
    ) : null;
  }
  return (
    // Hidden below lg by CSS too: the server can't tell how wide the screen is.
    <aside
      aria-labelledby="category-title"
      className="surface-group sticky top-[calc(var(--chrome-top)+1rem)] flex flex-col gap-5 p-5 text-ink-1 max-lg:hidden"
    >
      <header className="flex items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h2 id="category-title" className="truncate text-headline">
            {title}
          </h2>
          <p className="text-subhead text-ink-2">{description}</p>
        </div>
      </header>
      {children}
    </aside>
  );
}
