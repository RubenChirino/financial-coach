"use client";

import { ChartCandlestick, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";
import { Bullet } from "@/components/charts/bullet";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Treemap } from "@/components/charts/treemap";
import { Delta } from "@/components/money/delta";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { SensitiveText } from "@/components/money/sensitive-text";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { ListRow } from "@/components/ui/list-row";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatSignedPct } from "@/lib/format/percent";
import { sleeveDrift } from "@/lib/investments/drift";
import {
  GROUPINGS,
  type Grouping,
  groupHoldings,
  type HoldingGroup,
} from "@/lib/investments/grouping";
import type { HoldingView, PortfolioView } from "@/lib/investments/portfolio";
import type { RecommendationsView } from "@/lib/investments/recommendations";
import { fmtPrice, fmtUnits } from "./format";

interface Props {
  portfolio: PortfolioView;
  /** Null when the read model failed: no drift card then. */
  recommendations: RecommendationsView | null;
  intlLocale: string;
  canWrite: boolean;
  /** The value, its chart and the quick actions. */
  hero: ReactNode;
  /** The hero's quick actions, shown alone while there's no ledger. */
  actions?: ReactNode;
  /** Cards beside the holdings: currency mix, brokers. */
  aside?: ReactNode;
  onFirstBuy: () => void;
  /** Opens the holding sheet. */
  onOpen: (holding: HoldingView) => void;
}

export function PortfolioTab({
  portfolio,
  recommendations,
  intlLocale,
  canWrite,
  hero,
  actions,
  aside,
  onFirstBuy,
  onOpen,
}: Props) {
  const t = useTranslations("investments.ui.portfolio");
  const tg = useTranslations("investments.ui.groups");
  const [grouping, setGrouping] = useState<Grouping>("broker");
  const { holdings, homeCurrency: home } = portfolio;
  const groups = useMemo(() => groupHoldings(holdings, grouping), [holdings, grouping]);
  // Shares are of what has a price: with something unpriced, they say so.
  const incomplete = holdings.some((h) => h.valueCents === null);

  if (!portfolio.hasTransactions) {
    return (
      <div className="flex flex-col gap-4">
        {/* The hero needs a ledger; its menu (brokers, settings) doesn't. */}
        {actions}
        <EmptyState
          Icon={ChartCandlestick}
          title={t("emptyTitle")}
          description={t("emptyBody")}
          action={
            canWrite ? (
              <Button onClick={onFirstBuy}>
                <Plus aria-hidden />
                {t("firstBuy")}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {hero}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section aria-labelledby="holdings-title" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="holdings-title" className="text-title text-ink-1">
              {t("holdings")}
            </h2>
            <SegmentedControl
              label={tg("label")}
              size="sm"
              value={grouping}
              onChange={setGrouping}
              options={GROUPINGS.map((g) => ({ value: g, label: tg(g) }))}
            />
          </div>
          {holdings.length === 0 ? (
            <EmptyState Icon={ChartCandlestick} title={t("allClosed")} compact />
          ) : (
            groups.map((g) => (
              <HoldingGroupCard
                key={g.key}
                group={g}
                incomplete={incomplete}
                home={home}
                intlLocale={intlLocale}
                onOpen={onOpen}
              />
            ))
          )}
        </section>
        <div className="min-w-0 space-y-4">
          <HoldingsMap holdings={holdings} home={home} intlLocale={intlLocale} />
          {recommendations ? (
            <DriftCard
              holdings={holdings}
              recommendations={recommendations}
              intlLocale={intlLocale}
            />
          ) : null}
          {aside}
        </div>
      </div>
    </div>
  );
}

function groupTitle(group: HoldingGroup<HoldingView>, tg: (key: string) => string): string {
  if (group.kind === "broker") return group.name ?? tg("noBroker");
  return tg(`kinds.${group.key}`);
}

/** One group: its value and share, and a row per holding with only its lots in it. */
function HoldingGroupCard({
  group,
  incomplete,
  home,
  intlLocale,
  onOpen,
}: {
  group: HoldingGroup<HoldingView>;
  incomplete: boolean;
  home: string;
  intlLocale: string;
  onOpen: (h: HoldingView) => void;
}) {
  const tg = useTranslations("investments.ui.groups");
  const tp = useTranslations("investments.ui.portfolio");
  const pct = (v: number) =>
    new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 0 }).format(v);
  return (
    <GroupCard
      heading="h3"
      title={groupTitle(group, tg)}
      subtitle={
        group.share === null
          ? tg("unpriced")
          : tg(incomplete ? "sharePriced" : "share", { pct: pct(group.share) })
      }
      trailing={
        <Money
          // Like the hero: each holding's value, or its cost while it has no price.
          cents={group.items.reduce((sum, i) => sum + (i.valueCents ?? i.costCents), 0)}
          currency={home}
          intlLocale={intlLocale}
          className="text-callout font-semibold"
        />
      }
    >
      <ul className="m-0 list-none p-0 pb-2">
        {group.items.map(({ holding: h, unitsE8, costCents, valueCents }) => {
          const ratio =
            valueCents !== null && costCents > 0 ? (valueCents - costCents) / costCents : null;
          return (
            <li key={h.key} className="px-2">
              <ListRow
                leading={<Monogram name={h.name} code={h.symbol} />}
                title={h.name}
                subtitle={
                  <>
                    <SensitiveText>{fmtUnits(unitsE8, intlLocale)}</SensitiveText> {h.symbol}
                    {h.price ? ` · ${fmtPrice(h.price.value, h.price.currency, intlLocale)}` : ""}
                  </>
                }
                value={
                  valueCents === null ? (
                    tp("noPrice")
                  ) : (
                    <Money cents={valueCents} currency={home} intlLocale={intlLocale} />
                  )
                }
                valueSub={<Delta ratio={ratio} intlLocale={intlLocale} />}
                onClick={() => onOpen(h)}
              />
            </li>
          );
        })}
      </ul>
    </GroupCard>
  );
}

/** Every priced holding as a tile sized by its value. */
function HoldingsMap({
  holdings,
  home,
  intlLocale,
}: {
  holdings: readonly HoldingView[];
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.portfolio");
  const priced = holdings
    .filter((h) => h.valueCents !== null && h.valueCents > 0)
    .sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0));
  return (
    <GlassCard>
      <ChartFrame
        title={t("mapTitle")}
        showTitle
        readable
        empty={priced.length === 0}
        emptyText={{ title: t("mapEmpty") }}
        table={{
          columns: [t("holding"), t("value")],
          rows: priced.map((h) => ({
            key: h.key,
            cells: [
              h.name,
              <Money key="v" cents={h.valueCents ?? 0} currency={home} intlLocale={intlLocale} />,
            ],
          })),
        }}
      >
        <Treemap
          className="mt-3"
          items={priced.map((h, i) => ({
            key: h.key,
            label: h.symbol,
            value: h.valueCents ?? 0,
            tone: (i % 7) + 1,
            display: (
              <Money cents={h.valueCents ?? 0} currency={home} intlLocale={intlLocale} round />
            ),
          }))}
        />
      </ChartFrame>
    </GlassCard>
  );
}

/** Each sleeve against the plan of the user's tier. */
function DriftCard({
  holdings,
  recommendations,
  intlLocale,
}: {
  holdings: readonly HoldingView[];
  recommendations: RecommendationsView;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.drift");
  const ts = useTranslations("investments.ui.recs.sleeves");
  const tier = recommendations.tiers.find((x) => x.tier === recommendations.tierChoice.tier);
  if (!tier) return null;
  const rows = sleeveDrift(holdings, tier.weights);
  if (rows.length === 0) return null;
  const pct = (v: number) =>
    new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 0 }).format(v);
  return (
    <GlassCard>
      <ChartFrame
        title={t("title")}
        showTitle
        summary={
          holdings.some((h) => h.valueCents === null)
            ? `${t("body")} ${t("incomplete")}`
            : t("body")
        }
        table={{
          columns: [t("sleeve"), t("now"), t("plan")],
          rows: rows.map((r) => ({
            key: r.sleeve,
            cells: [
              r.sleeve === "outside" ? t("outside") : ts(r.sleeve),
              pct(r.current),
              pct(r.target),
            ],
          })),
        }}
      >
        <ul className="m-0 mt-3 list-none space-y-3 p-0">
          {rows.map((r) => (
            <li key={r.sleeve}>
              <div className="flex items-baseline justify-between gap-3 text-callout">
                <span className="text-ink-2">
                  {r.sleeve === "outside" ? t("outside") : ts(r.sleeve)}
                </span>
                <span className="text-subhead text-ink-3">
                  <span className="font-semibold text-ink-1">{pct(r.current)}</span> ·{" "}
                  {t("of", { pct: pct(r.target) })}{" "}
                  {r.target > 0 ? (
                    <span className="text-ink-2">
                      ({formatSignedPct(r.current - r.target, intlLocale, { digits: 0 })})
                    </span>
                  ) : null}
                </span>
              </div>
              <Bullet
                className="mt-1.5"
                value={r.current}
                target={r.target}
                max={1}
                tone={Math.abs(r.current - r.target) > 0.05 ? "warn" : "gain"}
              />
            </li>
          ))}
        </ul>
      </ChartFrame>
    </GlassCard>
  );
}
