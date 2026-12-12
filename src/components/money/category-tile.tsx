import { ArrowDownLeft } from "lucide-react";
import { CategoryIcon } from "@/components/category-icon";
import { cn } from "@/lib/utils";

/**
 * A category's icon on a tile in its own colour, or a neutral arrow when
 * there is none. Users pick the colour, so it is mixed with the ink to stay
 * readable on both themes. Decorative: the row names the category.
 */
export function CategoryTile({
  icon,
  color,
  size = "md",
  className,
}: {
  icon: string | null;
  color: string | null;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-control",
        size === "sm" ? "size-8" : "size-10",
        color ? null : "bg-chip text-ink-2",
        className,
      )}
      style={
        color
          ? {
              background: `color-mix(in srgb, ${color} 20%, transparent)`,
              color: `color-mix(in srgb, ${color} 55%, var(--ink-1))`,
            }
          : undefined
      }
    >
      {icon ? (
        <CategoryIcon icon={icon} className="size-4.5" />
      ) : (
        <ArrowDownLeft className="size-4.5" />
      )}
    </span>
  );
}
