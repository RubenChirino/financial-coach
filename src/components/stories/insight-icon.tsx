import {
  CalendarClock,
  ChartNoAxesCombined,
  ListChecks,
  type LucideIcon,
  PiggyBank,
  Target,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import type { InsightKind, InsightView } from "@/lib/insights/engine";
import { cn } from "@/lib/utils";

const TILE: Record<InsightView["severity"], string> = {
  warning: "bg-warn-soft text-warn",
  positive: "bg-gain-soft text-gain",
  info: "bg-brand-soft text-brand",
};

const ICON: Record<InsightKind, LucideIcon> = {
  overspend: TriangleAlert,
  needs_review: ListChecks,
  recurring_increase: CalendarClock,
  low_balance: Wallet,
  on_track: PiggyBank,
  goal_near: Target,
  invest_alert: ChartNoAxesCombined,
  invest_paused: ChartNoAxesCombined,
};

/** An insight's icon, coloured by how pressing it is. Decorative. */
export function InsightIcon({
  insight,
  className,
}: {
  insight: Pick<InsightView, "kind" | "severity">;
  className?: string;
}) {
  const Icon = ICON[insight.kind];
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-control",
        TILE[insight.severity],
        className,
      )}
    >
      <Icon className="size-4.5" />
    </span>
  );
}
