import { useTranslations } from "next-intl";
import { deltaDirection, formatSignedPct } from "@/lib/format/percent";
import { cn } from "@/lib/utils";

const COLOR = { gain: "text-gain", loss: "text-loss", flat: "text-ink-3" } as const;

/**
 * A change as ▲ 8,9 % (mint) or ▼ 2,4 % (coral). Never colour alone: the
 * arrow carries the direction, and screen readers hear "up 8.9%". A change
 * that rounds to zero is grey with no arrow. Nothing for an unknown change.
 * `cost` swaps the colours for figures where less is better, like spending.
 */
export function Delta({
  ratio,
  intlLocale,
  digits = 1,
  pill = false,
  cost = false,
  className,
}: {
  /** The change as a ratio: 0.089 for +8.9 %. */
  ratio: number | null | undefined;
  intlLocale: string;
  digits?: number;
  /** On a soft tinted pill, for use on top of a chart or hero. */
  pill?: boolean;
  cost?: boolean;
  className?: string;
}) {
  const t = useTranslations("common.a11y");
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  const dir = deltaDirection(ratio, digits);
  const good = dir === "flat" ? "flat" : (dir === "up") !== cost ? "gain" : "loss";
  const text = formatSignedPct(ratio, intlLocale, { digits, unsigned: true });
  const spoken = dir === "flat" ? t("flat") : t(dir, { value: text });
  return (
    <span
      className={cn(
        "figure inline-flex items-center gap-1 font-semibold whitespace-nowrap",
        COLOR[good],
        pill && "rounded-full px-2 py-0.5",
        pill && good === "gain" && "bg-gain-soft",
        pill && good === "loss" && "bg-loss-soft",
        pill && dir === "flat" && "bg-chip",
        className,
      )}
    >
      {dir !== "flat" ? (
        <svg
          aria-hidden
          viewBox="0 0 10 8"
          className={cn("h-[0.55em] w-[0.7em] shrink-0", dir === "down" && "rotate-180")}
        >
          <path d="M5 0.5 9.5 7.5H0.5Z" fill="currentColor" />
        </svg>
      ) : null}
      <span aria-hidden>{text}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
}
