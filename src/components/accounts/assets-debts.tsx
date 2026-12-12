import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Legend } from "@/components/charts/legend";
import { type Tone, toneVar } from "@/components/charts/tone";
import { Money } from "@/components/money/money";
import type { NetWorthBreakdown, NetWorthLineKey } from "@/lib/networth/breakdown";

/** One colour per kind of money, the same whatever the user has. */
const LINE_TONE: Record<NetWorthLineKey, Tone> = {
  spending: 1,
  emergency: 2,
  savings: 3,
  investmentAccounts: 4,
  portfolio: 4,
  property: 5,
  vehicle: 6,
  other: 8,
  debts: "loss",
};

/**
 * What the user has against what they owe, as two bars on one scale. The
 * first is split by what the money is for. An overdrawn account counts as
 * owed, not as less of what the others hold.
 */
export function AssetsDebts({
  breakdown,
  intlLocale,
}: {
  breakdown: NetWorthBreakdown;
  intlLocale: string;
}) {
  const t = useTranslations("bank.overview");
  const tLine = useTranslations("home.netWorth.lines");
  const { currency, assetsCents, debtsCents } = breakdown;
  const money = (cents: number) => (
    <Money cents={cents} currency={currency} intlLocale={intlLocale} />
  );
  const assets = breakdown.lines
    .filter((l) => l.heldCents > 0)
    .map((l) => ({ key: l.key, cents: l.heldCents }));
  const owed = breakdown.lines
    .filter((l) => l.cents < l.heldCents)
    .map((l) => ({ key: l.key, cents: l.cents - l.heldCents }));
  const widest = Math.max(1, assetsCents, -debtsCents);
  return (
    <ChartFrame
      title={t("chartTitle")}
      table={{
        columns: [t("kind"), t("amount")],
        rows: [...assets, ...owed].map((l) => ({
          key: `${l.key}${l.cents < 0 ? "-owed" : ""}`,
          cells: [tLine(l.key), money(l.cents)],
        })),
      }}
      readable
    >
      <div className="space-y-4">
        <Bar label={t("assets")} value={money(assetsCents)}>
          {assets.map((l) => (
            <span
              key={l.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{
                width: `${(l.cents / widest) * 100}%`,
                background: toneVar(LINE_TONE[l.key]),
              }}
            />
          ))}
        </Bar>
        {debtsCents < 0 ? (
          <Bar label={t("debts")} value={money(-debtsCents)}>
            <span
              className="h-full rounded-full bg-loss"
              style={{ width: `${(-debtsCents / widest) * 100}%` }}
            />
          </Bar>
        ) : null}
        {assets.length > 1 ? (
          <Legend
            items={assets.map((l) => ({
              key: l.key,
              label: tLine(l.key),
              tone: LINE_TONE[l.key],
              value: money(l.cents),
            }))}
          />
        ) : null}
      </div>
    </ChartFrame>
  );
}

function Bar({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-callout">
        <span className="text-ink-2">{label}</span>
        <span className="font-semibold text-ink-1">{value}</span>
      </div>
      <div aria-hidden className="mt-1.5 h-3 overflow-hidden rounded-full bg-glass-2">
        {/* Its widths are the balances: hidden with them. */}
        <div className="sensitive-shape flex h-full origin-left animate-grow-x gap-0.5">
          {children}
        </div>
      </div>
    </div>
  );
}
