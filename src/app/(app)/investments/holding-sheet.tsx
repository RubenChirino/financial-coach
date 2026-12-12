"use client";

import { ArrowRightLeft, Loader2, Minus, Pencil, PenLine, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { AreaLine, areaLineDomain, END_DOT_INSET } from "@/components/charts/area-line";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Delta } from "@/components/money/delta";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { SensitiveText } from "@/components/money/sensitive-text";
import { ActionButton } from "@/components/ui/action-button";
import { IconButton } from "@/components/ui/icon-button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { plotXPercent, plotY } from "@/lib/charts/plot";
import { formatSignedPct } from "@/lib/format/percent";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { getHoldingDetailAction } from "@/lib/investments/detail-actions";
import type { HoldingDetail, HoldingMarker } from "@/lib/investments/holding-detail";
import type { HoldingView } from "@/lib/investments/portfolio";
import { cn } from "@/lib/utils";
import { useErrorText } from "./fields";
import { fmtDateTime, fmtDay, fmtPrice, fmtUnits } from "./format";

const CHART_HEIGHT = 160;

/** `list`: the holdings it was read with, so a refreshed list reads it again. */
type Loaded = { key: string; list: unknown } & ({ detail: HoldingDetail } | { error: string });

export interface HoldingActions {
  onBuy: (h: HoldingView) => void;
  onSell: (h: HoldingView) => void;
  onTransfer: (h: HoldingView) => void;
  onPrice: (h: HoldingView) => void;
  /** Opens the edit dialog for the buy that opened a lot. */
  onEditLot: (buyTxnId: number) => void;
}

/**
 * One holding at `?holding=`: its price over five years with the user's buys
 * and sells on it, what it is worth, how much of the gain is the price and
 * how much the currency, its lots, and what can be done with it. The chart's
 * data is loaded when the sheet opens.
 */
export function HoldingSheet({
  holdingKey,
  holdings,
  home,
  intlLocale,
  canWrite,
  canTransfer,
  onClose,
  ...actions
}: {
  /** The holding to show; null closes the sheet. */
  holdingKey: string | null;
  holdings: readonly HoldingView[];
  home: string;
  intlLocale: string;
  canWrite: boolean;
  canTransfer: boolean;
  onClose: () => void;
} & HoldingActions) {
  const t = useTranslations("investments.ui.holding");
  const errorText = useErrorText();
  // Kept while the sheet slides out, so it doesn't empty first.
  const [shown, setShown] = useState(holdingKey);
  if (holdingKey !== null && holdingKey !== shown) setShown(holdingKey);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  // Read again whenever the page refreshes the holdings (a trade, a lot, a
  // price): the chart, lots and markers follow the ledger.
  useEffect(() => {
    if (holdingKey === null) return;
    let stale = false;
    const list = holdings;
    getHoldingDetailAction(holdingKey).then(
      (res) => {
        if (stale) return;
        setLoaded(
          res.ok
            ? { key: holdingKey, list, detail: res.data }
            : { key: holdingKey, list, error: res.error },
        );
      },
      () => {
        if (!stale) setLoaded({ key: holdingKey, list, error: "unknown" });
      },
    );
    return () => {
      stale = true;
    };
  }, [holdingKey, holdings]);

  const current = loaded?.key === shown ? loaded : null;
  const detail = current && "detail" in current ? current.detail : null;
  // The list is the authority on what is still held: an older detail can't
  // bring back a position sold since.
  const fresh = current?.list === holdings;
  const holding =
    holdings.find((h) => h.key === shown) ?? (fresh ? (detail?.holding ?? null) : null);
  const name = holding?.name ?? detail?.listing.name ?? "";
  const symbol = holding?.symbol ?? detail?.listing.symbol ?? "";

  return (
    <Sheet open={holdingKey !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <SheetContent>
        <SheetHeader>
          <div className="flex items-center gap-3">
            <Monogram name={name} code={symbol} size="lg" />
            <div className="min-w-0">
              <SheetTitle className="truncate">{name || t("loading")}</SheetTitle>
              <SheetDescription>{symbol}</SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="flex flex-col gap-6">
          {holding ? (
            <Summary holding={holding} home={home} intlLocale={intlLocale} />
          ) : detail ? (
            // Only a lookup that worked can say the position was sold.
            <p className="text-callout text-ink-2">{t("closed")}</p>
          ) : null}

          {current === null ? (
            <p className="flex items-center gap-2 text-callout text-ink-2">
              <Loader2 aria-hidden className="size-4 animate-spin" />
              {t("loading")}
            </p>
          ) : "error" in current ? (
            <p role="alert" className="text-callout text-loss">
              {errorText(current.error)}
            </p>
          ) : (
            <PriceChart detail={current.detail} intlLocale={intlLocale} />
          )}

          {holding && canWrite ? (
            <div className="flex flex-wrap gap-2">
              <ActionButton
                primary
                Icon={Plus}
                label={t("buy")}
                onClick={() => actions.onBuy(holding)}
              />
              <ActionButton
                Icon={Minus}
                label={t("sell")}
                onClick={() => actions.onSell(holding)}
              />
              {canTransfer ? (
                <ActionButton
                  Icon={ArrowRightLeft}
                  label={t("transfer")}
                  onClick={() => actions.onTransfer(holding)}
                />
              ) : null}
              <ActionButton
                Icon={PenLine}
                label={t("price")}
                onClick={() => actions.onPrice(holding)}
              />
            </div>
          ) : null}

          {holding ? <Effects holding={holding} home={home} intlLocale={intlLocale} /> : null}
          {holding ? (
            <Lots
              holding={holding}
              home={home}
              intlLocale={intlLocale}
              onEdit={canWrite ? actions.onEditLot : undefined}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Value, gain, units, cost and price. */
function Summary({
  holding: h,
  home,
  intlLocale,
}: {
  holding: HoldingView;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.holding");
  const tp = useTranslations("investments.ui.portfolio");
  const tz = useDisplayTimeZone();
  const money = (cents: number, signed = false) => (
    <Money
      cents={cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );
  let priceNote: string | null = null;
  if (h.price?.at != null) {
    priceNote =
      h.price.source === "quote"
        ? tp("priceQuote", { time: fmtDateTime(h.price.at, intlLocale, tz) })
        : h.price.source === "manual"
          ? tp("priceManual", { day: fmtDay(h.price.at, intlLocale, "UTC") })
          : tp("priceClose", { day: fmtDay(h.price.at, intlLocale, "UTC") });
  }
  const stats: { key: string; label: string; value: ReactNode; sub?: ReactNode }[] = [
    {
      key: "units",
      label: tp("units"),
      value: <SensitiveText>{fmtUnits(h.unitsE8, intlLocale)}</SensitiveText>,
    },
    { key: "cost", label: tp("cost"), value: money(h.costCents) },
    {
      key: "price",
      label: t("priceNow"),
      value: h.price ? fmtPrice(h.price.value, h.price.currency, intlLocale) : tp("noPrice"),
      sub: priceNote,
    },
    {
      key: "day",
      label: t("today"),
      value: h.dayChangeCents === null ? "—" : money(h.dayChangeCents, true),
      sub:
        h.price?.dayChangePct != null ? (
          <Delta ratio={h.price.dayChangePct} intlLocale={intlLocale} digits={2} />
        ) : null,
    },
  ];
  return (
    <div className="space-y-4">
      <div>
        <p className="text-callout font-medium text-ink-2">{tp("value")}</p>
        <p className="figure text-display font-semibold text-ink-1">
          {h.valueCents === null ? tp("noPrice") : money(h.valueCents)}
        </p>
        {h.unrealizedCents !== null ? (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-callout">
            <span
              className={cn(
                "font-semibold",
                h.unrealizedCents > 0 && "text-gain",
                h.unrealizedCents < 0 && "text-loss",
              )}
            >
              {money(h.unrealizedCents, true)}
            </span>
            <Delta ratio={h.unrealizedPct} intlLocale={intlLocale} digits={2} />
            <span className="text-ink-3">{t("sinceBought")}</span>
          </p>
        ) : null}
        {h.priceReturnPct !== null && h.quoteCurrency !== home ? (
          <p className="mt-1 text-subhead text-ink-3">
            {tp("inCurrency", { currency: h.quoteCurrency })}{" "}
            <span className="font-semibold text-ink-2">
              {formatSignedPct(h.priceReturnPct, intlLocale)}
            </span>
          </p>
        ) : null}
      </div>
      <dl className="m-0 grid grid-cols-2 gap-2">
        {stats.map((s) => (
          <div key={s.key} className="rounded-card bg-nest px-4 py-3">
            <dt className="text-caption text-ink-3">{s.label}</dt>
            <dd className="m-0 mt-0.5 text-callout font-semibold text-ink-1 tnum">{s.value}</dd>
            {s.sub ? <dd className="m-0 text-caption text-ink-3">{s.sub}</dd> : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Split-adjusted closes with a mark at each buy and sell made on this listing. */
function PriceChart({ detail, intlLocale }: { detail: HoldingDetail; intlLocale: string }) {
  const t = useTranslations("investments.ui.holding");
  const values = detail.prices.map((p) => p.close);
  const days = detail.prices.map((p) => p.day);
  const n = values.length;
  // Only trades inside the plotted days: an older one would sit on the first
  // day and stretch the scale. The table below still lists every trade.
  const from = days[0] ?? "";
  const to = days[n - 1] ?? "";
  const marks = detail.markers.filter(
    (m) => m.onChart && m.price !== null && m.day >= from && m.day <= to,
  );
  const domain = areaLineDomain({ values: [...values, ...marks.map((m) => m.price as number)] });
  const y = plotY({ height: CHART_HEIGHT, domain });
  const first = days[0];
  const last = days[n - 1];
  const range =
    first && last
      ? new Intl.DateTimeFormat(intlLocale, {
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).formatRange(Date.parse(first), Date.parse(last))
      : "";
  return (
    <ChartFrame
      title={t("chart", { currency: detail.listing.currency })}
      showTitle
      summary={range}
      empty={n < 2}
      emptyText={{ title: t("noHistory"), description: t("noHistoryBody") }}
      table={{
        columns: [t("tradeDay"), t("tradeType"), t("tradePrice")],
        rows: detail.markers.map((m) => ({
          key: String(m.txnId),
          cells: [
            fmtDay(Date.parse(m.day), intlLocale, "UTC"),
            t(m.type),
            m.price === null || m.currency === null ? (
              "—"
            ) : (
              <SensitiveText key="price">{fmtPrice(m.price, m.currency, intlLocale)}</SensitiveText>
            ),
          ],
        })),
      }}
    >
      <div className="relative">
        <AreaLine values={values} domain={domain} height={CHART_HEIGHT} tone="hub" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0"
          style={{ right: END_DOT_INSET }}
        >
          {marks.map((m) => (
            <TradeMark
              key={m.txnId}
              marker={m}
              left={plotXPercent(dayIndex(days, m.day), n)}
              top={y(m.price as number)}
            />
          ))}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-3">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-full bg-gain ring-2 ring-abyss" />
          {t("buys")}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-full bg-loss ring-2 ring-abyss" />
          {t("sells")}
        </span>
      </p>
    </ChartFrame>
  );
}

function TradeMark({ marker, left, top }: { marker: HoldingMarker; left: number; top: number }) {
  return (
    <span
      className={cn(
        "absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-abyss",
        marker.type === "buy" ? "bg-gain" : "bg-loss",
      )}
      style={{ left: `${left}%`, top }}
    />
  );
}

/** The chart day on or just before `day`, so a trade on a closed day sits on the last close. */
export function dayIndex(days: readonly string[], day: string): number {
  let lo = 0;
  let hi = days.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((days[mid] as string) <= day) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** How much of the gain is the price and how much the currency. Foreign holdings only. */
function Effects({
  holding: h,
  home,
  intlLocale,
}: {
  holding: HoldingView;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.holding");
  if (h.quoteCurrency === home || h.priceEffectCents === null || h.fxEffectCents === null) {
    return null;
  }
  const parts = [
    { key: "price", label: t("priceEffect"), cents: h.priceEffectCents },
    { key: "fx", label: t("fxEffect", { currency: h.quoteCurrency }), cents: h.fxEffectCents },
  ];
  const widest = Math.max(1, ...parts.map((p) => Math.abs(p.cents)));
  return (
    <section aria-labelledby="holding-effects">
      <h3 id="holding-effects" className="text-headline text-ink-1">
        {t("effectsTitle")}
      </h3>
      <p className="mt-0.5 text-subhead text-ink-2">{t("effectsBody", { home })}</p>
      <ul className="m-0 mt-3 list-none space-y-3 p-0">
        {parts.map((p) => (
          <li key={p.key}>
            <div className="flex items-baseline justify-between gap-3 text-callout">
              <span className="text-ink-2">{p.label}</span>
              <Money
                cents={p.cents}
                currency={home}
                intlLocale={intlLocale}
                signDisplay="exceptZero"
                className={cn(
                  "font-semibold",
                  p.cents > 0 && "text-gain",
                  p.cents < 0 && "text-loss",
                )}
              />
            </div>
            {/* From the middle: left for a loss, right for a gain. */}
            <div aria-hidden className="relative mt-1.5 h-1.5 rounded-full bg-glass-2">
              <span
                className={cn(
                  "absolute inset-y-0 rounded-full",
                  p.cents >= 0 ? "left-1/2 bg-gain" : "right-1/2 bg-loss",
                )}
                style={{ width: `${(Math.abs(p.cents) / widest) * 50}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Lots in server order, keyed by buy and broker; a transfer there and back
 * can repeat that pair, so its place breaks the tie.
 */
function lotRows(h: HoldingView) {
  return h.lots.map((lot, place) => ({
    lot,
    key: `${lot.buyTxnId}:${lot.brokerId ?? "none"}:${place}`,
  }));
}

/** Each buy still held: when, where, how many, at what, and what it is worth now. */
function Lots({
  holding: h,
  home,
  intlLocale,
  onEdit,
}: {
  holding: HoldingView;
  home: string;
  intlLocale: string;
  onEdit?: (buyTxnId: number) => void;
}) {
  const t = useTranslations("investments.ui.holding");
  const tp = useTranslations("investments.ui.portfolio");
  const tz = useDisplayTimeZone();
  return (
    <section aria-labelledby="holding-lots">
      <h3 id="holding-lots" className="text-headline text-ink-1">
        {tp("lots", { count: h.lots.length })}
      </h3>
      <ul className="m-0 mt-2 list-none divide-y divide-stroke p-0">
        {lotRows(h).map(({ lot: l, key }) => (
          <li key={key} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-callout font-medium text-ink-1">
                {fmtDay(l.openedAt, intlLocale, tz)} ·{" "}
                {l.brokerName ?? <span className="text-warn">{tp("noBroker")}</span>}
              </p>
              <p className="truncate text-subhead text-ink-2">
                <SensitiveText>{fmtUnits(l.unitsE8, intlLocale)}</SensitiveText>
                {l.entryPrice !== null ? (
                  <>
                    {" · "}
                    <SensitiveText>
                      {t("at", { price: fmtPrice(l.entryPrice, l.quoteCurrency, intlLocale) })}
                    </SensitiveText>
                  </>
                ) : null}
                {l.fromRecommendation ? ` · ${t("fromIdeas")}` : null}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="figure text-callout font-semibold text-ink-1">
                {l.valueCents === null ? (
                  "—"
                ) : (
                  <Money cents={l.valueCents} currency={home} intlLocale={intlLocale} />
                )}
              </p>
              {l.unrealizedCents !== null ? (
                <Money
                  cents={l.unrealizedCents}
                  currency={home}
                  intlLocale={intlLocale}
                  signDisplay="exceptZero"
                  className={cn(
                    "text-subhead",
                    l.unrealizedCents > 0 && "text-gain",
                    l.unrealizedCents < 0 && "text-loss",
                  )}
                />
              ) : null}
            </div>
            {onEdit ? (
              <IconButton
                label={tp("editLot")}
                variant="plain"
                size="sm"
                onClick={() => onEdit(l.buyTxnId)}
              >
                <Pencil aria-hidden />
              </IconButton>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
