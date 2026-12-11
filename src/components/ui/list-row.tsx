import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ListRowProps {
  /** A <Monogram>, <InstitutionMark> or icon tile. */
  leading?: ReactNode;
  title: ReactNode;
  /** Muted line under the title: "2,27 NVDA · 133,10 $", "Groceries · Today". */
  subtitle?: ReactNode;
  /** A small <Sparkline> between the text and the value. */
  trend?: ReactNode;
  /** Right-aligned value, usually a <Money>. */
  value?: ReactNode;
  /** Under the value, usually a <Delta> or a muted note. */
  valueSub?: ReactNode;
  href?: string;
  onClick?: () => void;
  className?: string;
}

/**
 * One row in a list: leading mark, title and subtitle, value on the right.
 * A link when given `href`, a button with `onClick`, plain otherwise. At
 * least 56px tall so it is easy to tap.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trend,
  value,
  valueSub,
  href,
  onClick,
  className,
}: ListRowProps) {
  const cls = cn(
    "@container flex min-h-14 w-full items-center gap-3 rounded-card px-3 py-2.5 text-left",
    (href || onClick) &&
      "transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
    className,
  );
  const inner = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-callout font-medium text-ink-1">{title}</span>
        {subtitle ? (
          <span className="block truncate text-subhead text-ink-2">{subtitle}</span>
        ) : null}
      </span>
      {/* In a narrow row the name and the amount matter more than the line. */}
      {trend ? (
        <span className="hidden w-12 shrink-0 @min-[19rem]:block @min-[22rem]:w-16">{trend}</span>
      ) : null}
      {value || valueSub ? (
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          {value ? (
            <span className="figure text-callout font-semibold text-ink-1">{value}</span>
          ) : null}
          {valueSub ? <span className="text-subhead">{valueSub}</span> : null}
        </span>
      ) : null}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cls}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}
