import { ChartNoAxesColumn } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * Stands in for a chart that has too few points to mean anything, instead of
 * drawing a misleading line through two dots. Takes the chart's height so the
 * layout doesn't jump when data arrives.
 */
export function NotEnoughData({
  title,
  description,
  className,
}: {
  title?: string;
  description?: string;
  className?: string;
}) {
  const t = useTranslations("common.a11y");
  return (
    <div
      className={cn(
        "flex min-h-32 flex-col items-center justify-center gap-1 rounded-card border border-dashed border-stroke px-4 py-6 text-center",
        className,
      )}
    >
      <ChartNoAxesColumn aria-hidden className="mb-1 size-5 text-ink-3" />
      <p className="text-callout font-medium text-ink-1">{title ?? t("notEnoughDataTitle")}</p>
      <p className="max-w-xs text-subhead text-ink-2">{description ?? t("notEnoughDataBody")}</p>
    </div>
  );
}
