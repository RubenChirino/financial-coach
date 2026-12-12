import { cn } from "@/lib/utils";
import { monogramText, monogramTone } from "./monogram-text";

const TONE_CLASS: Record<number, string> = {
  1: "bg-series-1",
  2: "bg-series-2",
  3: "bg-series-3",
  4: "bg-series-4",
  5: "bg-series-5",
  6: "bg-series-6",
  7: "bg-series-7",
};

const SIZES = {
  sm: "size-8 text-micro tracking-normal",
  md: "size-10 text-caption",
  lg: "size-12 text-subhead",
} as const;

/**
 * A coloured mark for a merchant, holding, account or goal: initials or a
 * ticker on a series colour that stays the same for the same name. No
 * third-party logos: the CSP blocks them, and fetching them would tell a
 * logo service what the user holds. Decorative: the row says the name.
 */
export function Monogram({
  name,
  code,
  size = "md",
  shape = "circle",
  className,
}: {
  name: string;
  /** A ticker or currency code to show instead of initials ("NVDA", "XAU"). */
  code?: string | null;
  size?: keyof typeof SIZES;
  shape?: "circle" | "square";
  className?: string;
}) {
  const text = monogramText(name, code);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center font-bold text-abyss",
        TONE_CLASS[monogramTone(code || name)],
        SIZES[size],
        shape === "circle" ? "rounded-full" : "rounded-control",
        text.length > 2 && size !== "lg" && "text-micro tracking-tighter",
        className,
      )}
    >
      {text}
    </span>
  );
}
