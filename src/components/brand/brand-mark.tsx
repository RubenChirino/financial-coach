import { cn } from "@/lib/utils";
import { MARK_PATHS, MARK_RADIUS, MARK_SIZE, MARK_STROKE } from "./mark-geometry";

/**
 * The Tides mark: a wave turning into a rising line, in an aqua squircle.
 * Follows the theme's brand colours. Decorative by default; pass `label`
 * when it stands alone as a link's only content.
 */
export function BrandMark({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox={`0 0 ${MARK_SIZE} ${MARK_SIZE}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("size-10 shrink-0", className)}
    >
      <rect width={MARK_SIZE} height={MARK_SIZE} rx={MARK_RADIUS} fill="var(--brand)" />
      {MARK_PATHS.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="var(--brand-ink)"
          strokeWidth={MARK_STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
