import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/** Coloured dots with labels, and optionally a value per item. */
export function Legend({
  items,
  layout = "inline",
  className,
}: {
  items: readonly {
    key: string;
    label: ReactNode;
    tone: Tone;
    value?: ReactNode;
    share?: string;
  }[];
  /** `inline` wraps in a row; `list` puts one item per line with its value on the right. */
  layout?: "inline" | "list";
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "m-0 list-none p-0 text-subhead",
        layout === "inline" ? "flex flex-wrap gap-x-4 gap-y-1.5" : "space-y-2",
        className,
      )}
    >
      {items.map((it) => (
        <li key={it.key} className="flex min-w-0 items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ background: toneVar(it.tone) }}
          />
          <span className={cn("min-w-0 truncate text-ink-2", layout === "list" && "flex-1")}>
            {it.label}
          </span>
          {it.share ? (
            <span className="shrink-0 text-caption text-ink-3 tnum">{it.share}</span>
          ) : null}
          {it.value !== undefined ? (
            <span className="shrink-0 font-semibold text-ink-1 tnum">{it.value}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
