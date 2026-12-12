"use client";

import { useTranslations } from "next-intl";
import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Small form pieces shared by the Investments dialogs. */

const CONTROL =
  "flex h-11 w-full rounded-control border border-stroke bg-nest px-3.5 text-base text-ink-1 transition-colors placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-loss md:text-callout";

/**
 * A labelled control. Fields side by side in a grid line up: each one spans
 * two rows of its parent grid as a subgrid (label row, then control and
 * hint), so the tallest label in a row sets that row's height and every
 * control in it starts at the same line. A badge, or a label that wraps,
 * never pushes one control below its neighbour.
 */
export function Field({
  id,
  label,
  badge,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  /** Shown after the label, such as a mark for a value filled by the AI. */
  badge?: ReactNode;
  hint?: ReactNode;
  /** What's wrong with the value, under the control; its id is `${id}-error`. */
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("row-span-2 grid grid-rows-subgrid gap-y-0", className)}>
      {/* Same height with or without a badge; sits on the control below it. */}
      <div className="flex min-h-5 items-end pb-1.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          {badge}
        </div>
      </div>
      <div className="grid content-start gap-1.5">
        {children}
        {error ? (
          <p id={`${id}-error`} className="text-caption font-medium text-loss">
            {error}
          </p>
        ) : null}
        {hint ? <p className="text-caption text-ink-3">{hint}</p> : null}
      </div>
    </div>
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(CONTROL, className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(CONTROL, "h-auto min-h-[64px] resize-y", className)} {...props} />;
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-chip border border-loss/40 bg-loss-soft px-3 py-2 text-subhead text-loss"
    >
      {message}
    </p>
  );
}

/** A tinted notice row: info, warning or error. */
export function Notice({
  tone = "info",
  icon,
  children,
  action,
}: {
  tone?: "info" | "warning" | "error";
  icon?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  const tones = {
    info: "bg-brand-soft",
    warning: "bg-warn-soft",
    error: "bg-loss-soft",
  } as const;
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-card px-4 py-3 text-subhead sm:flex-row sm:items-center",
        tones[tone],
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span> : null}
        <div className="min-w-0 text-ink-1">{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** Translates an action error code; unknown codes get the generic message. */
export function useErrorText(): (code: string) => string {
  const t = useTranslations("investments.ui.errors");
  return (code) => (t.has(code) ? t(code) : t("unknown"));
}

/** A summary tile in the Portfolio and History strips. */
export function Tile({
  label,
  sub,
  children,
}: {
  label: string;
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="glass min-w-0 rounded-card px-4 py-3">
      <div className="text-caption text-ink-3">{label}</div>
      <div className="mt-1 truncate text-headline font-semibold text-ink-1 tnum">{children}</div>
      {sub ? <div className="mt-0.5 text-caption text-ink-3">{sub}</div> : null}
    </div>
  );
}

/** A small action button used in toolbars and on cards. */
export function ActionButton({
  icon,
  onClick,
  children,
  primary,
  disabled,
}: {
  icon?: ReactNode;
  onClick: () => void;
  children: ReactNode;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={primary ? "default" : "glass"}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      {children}
    </Button>
  );
}
