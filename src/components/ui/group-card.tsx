import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A group of related rows under one heading, with a total on the right: the
 * "Spending · 3 accounts · €2,140" card. Collapsible ones use <details>, so
 * they open and close without JavaScript and keep their state while the page
 * re-renders.
 */
export function GroupCard({
  title,
  subtitle,
  trailing,
  leading,
  heading: Title = "span",
  collapsible = false,
  defaultOpen = true,
  children,
  className,
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Usually the group's total (a <Money>), right-aligned in the header. */
  trailing?: ReactNode;
  leading?: ReactNode;
  /** The title's element, to keep the page's heading order. */
  heading?: "h2" | "h3" | "span";
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const header = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <Title className="block truncate text-headline text-ink-1">{title}</Title>
        {subtitle ? (
          <span className="block truncate text-subhead text-ink-2">{subtitle}</span>
        ) : null}
      </span>
      {trailing ? <span className="shrink-0 text-right text-headline">{trailing}</span> : null}
    </>
  );
  const body = <div className="px-2 pb-2">{children}</div>;

  if (!collapsible) {
    return (
      <section id={id} className={cn("surface-group text-ink-1", className)}>
        <div className="flex items-center gap-3 px-5 pt-4 pb-2">{header}</div>
        {body}
      </section>
    );
  }
  return (
    <details id={id} open={defaultOpen} className={cn("group surface-group text-ink-1", className)}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-group px-5 pt-4 pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
        {header}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-ink-3 transition-transform duration-(--dur-2) group-open:rotate-180"
        />
      </summary>
      {body}
    </details>
  );
}
