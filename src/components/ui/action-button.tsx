import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { cn } from "@/lib/utils";

interface Common {
  Icon: LucideIcon;
  label: string;
  /** The primary action gets the brand fill; the rest are glass. */
  primary?: boolean;
  className?: string;
}

type ActionButtonProps = Common &
  (
    | ({ href: string } & Omit<React.ComponentProps<typeof Link>, "href" | "className">)
    | ({ href?: undefined } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">)
  );

/**
 * A round 52px icon with its label underneath: the row of quick actions under
 * a hero figure ("Add", "Transfer", "Ask coach", "More").
 */
export function ActionButton(props: ActionButtonProps) {
  const { Icon, label, primary, className } = props;
  const inner = (
    <>
      <span
        className={cn(
          "flex h-13 w-13 items-center justify-center rounded-full transition-[background-color,scale] duration-(--dur-1) group-active:scale-95",
          primary
            ? "bg-brand text-brand-ink shadow-glow group-hover:bg-brand-strong"
            : "border border-stroke bg-glass-2 text-ink-1 group-hover:bg-glass-3",
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="text-caption font-medium text-ink-2 group-hover:text-ink-1">{label}</span>
    </>
  );
  const cls = cn(
    "group inline-flex w-[72px] flex-col items-center gap-1.5 rounded-card py-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
    className,
  );
  if (props.href !== undefined) {
    const { Icon: _i, label: _l, primary: _p, className: _c, ...rest } = props;
    return (
      <Link className={cls} {...rest}>
        {inner}
      </Link>
    );
  }
  const { Icon: _i, label: _l, primary: _p, className: _c, href: _h, type, ...rest } = props;
  return (
    <button type={type ?? "button"} className={cls} {...rest}>
      {inner}
    </button>
  );
}
