"use client";

import { useTranslations } from "next-intl";
import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Small form pieces shared by the Investments dialogs. */

const CONTROL =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50";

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
          <p id={`${id}-error`} className="text-[12px] font-medium text-[color:var(--error)]">
            {error}
          </p>
        ) : null}
        {hint ? <p className="text-[12px] text-[color:var(--text-tertiary)]">{hint}</p> : null}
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
      className="rounded-md border border-[color:var(--error-border)] bg-[color:var(--error-soft)] px-3 py-2 text-[13px] text-[color:var(--error)]"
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
    info: "border-[color:var(--brand-primary-border)] bg-[color:var(--brand-primary-soft)]",
    warning: "border-[color:var(--warning)]/40 bg-[color:var(--warning-soft)]",
    error: "border-[color:var(--error-border)] bg-[color:var(--error-soft)]",
  } as const;
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border px-4 py-3 text-[13px] sm:flex-row sm:items-center",
        tones[tone],
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? <span className="mt-0.5 shrink-0 [&_svg]:h-4 [&_svg]:w-4">{icon}</span> : null}
        <div className="min-w-0 text-[color:var(--text-primary)]">{children}</div>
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
    <div className="coin-card min-w-0 px-4 py-3">
      <div className="text-[11px] font-semibold uppercase leading-snug tracking-[0.08em] text-[color:var(--text-tertiary)]">
        {label}
      </div>
      <div className="mt-1 truncate text-[18px] font-bold tabular-nums">{children}</div>
      {sub ? (
        <div className="mt-0.5 text-[12px] leading-snug text-[color:var(--text-tertiary)]">
          {sub}
        </div>
      ) : null}
    </div>
  );
}

/** A small outline action button used in toolbars and holding rows. */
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
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-60 [&_svg]:h-4 [&_svg]:w-4",
        primary
          ? "bg-[color:var(--brand-primary)] font-semibold text-brand-ink hover:bg-[color:var(--brand-primary)]/90"
          : "border border-[color:var(--border-default)] bg-[color:var(--surface-card)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]",
      )}
    >
      {icon}
      {children}
    </button>
  );
}
