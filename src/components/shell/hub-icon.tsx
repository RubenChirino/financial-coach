import { ChartCandlestick, House, type LucideProps, Sparkles, Target, Wallet } from "lucide-react";
import type { HubIcon as HubIconName } from "./hubs";

const ICONS = {
  home: House,
  wallet: Wallet,
  target: Target,
  chart: ChartCandlestick,
  sparkles: Sparkles,
} as const;

/** A hub's icon by name, so `hubs.ts` can stay plain data. */
export function HubIcon({ name, ...props }: { name: HubIconName } & LucideProps) {
  const Icon = ICONS[name];
  return <Icon aria-hidden strokeWidth={2} {...props} />;
}
