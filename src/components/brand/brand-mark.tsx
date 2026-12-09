import { cn } from "@/lib/utils";

/**
 * The Tides mark: a wave turning into a rising line, in an aqua squircle.
 * Decorative by default; pass `label` when it stands alone as a link's only
 * content.
 */
export function BrandMark({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("size-10 shrink-0", className)}
    >
      <rect width="40" height="40" rx="12" fill="var(--brand)" />
      <path
        d="M8 25c3.2 0 4.4-4 7.6-4s4.4 4 7.6 4c2.6 0 4-2.4 5.6-6.2L32 12"
        fill="none"
        stroke="var(--brand-ink)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M27 12h5v5"
        fill="none"
        stroke="var(--brand-ink)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
