"use client";

import { History, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { BarList } from "@/components/charts/bar-list";
import { Bars } from "@/components/charts/bars";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { SensitiveText } from "@/components/money/sensitive-text";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { deleteTransactionAction } from "@/lib/investments/actions";
import { dividendsByMonth, realizedByMonth } from "@/lib/investments/history-charts";
import type { HistoryView, RealizedGroup, TxnRow } from "@/lib/investments/portfolio";
import { cn } from "@/lib/utils";
import { Tile, useErrorText } from "./fields";
import { fmtDateTime, fmtDay, fmtPct, fmtPrice, fmtUnits } from "./format";

/** Gains green, losses red, zero as it is. */
const pnlClass = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : undefined);

interface Props {
  history: HistoryView;
  transactions: TxnRow[];
  intlLocale: string;
  canWrite: boolean;
  onEdit: (row: TxnRow) => void;
}

type Grouping = "asset" | "month" | "year";

const SHOWN_ROWS = 25;

/** Cash effect of a ledger row in its own currency: what left or reached the account. */
function cashCents(row: TxnRow): number | null {
  switch (row.type) {
    case "buy":
      return -(row.grossCents + row.feesCents);
    case "sell":
      return row.grossCents - row.feesCents;
    case "dividend":
      return row.grossCents - row.withholdingCents - row.feesCents;
    case "fee":
      return -(row.grossCents + row.feesCents);
    default:
      return null;
  }
}

export function HistoryTab({ history, transactions, intlLocale, canWrite, onEdit }: Props) {
  const t = useTranslations("investments.ui.history");
  const tz = useDisplayTimeZone();
  const [grouping, setGrouping] = useState<Grouping>("asset");
  const [showAll, setShowAll] = useState(false);
  const { totals, homeCurrency: home } = history;
  const money = (cents: number, signed = false) => (
    <Money
      cents={cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );
  const monthFmt = new Intl.DateTimeFormat(intlLocale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const groups: RealizedGroup[] =
    grouping === "asset"
      ? history.bySecurity
      : grouping === "month"
        ? history.byMonth
        : history.byYear;
  const groupLabel = (g: RealizedGroup) =>
    grouping === "month" ? monthFmt.format(Date.parse(`${g.key}-01T00:00:00Z`)) : g.label;
  const rows = showAll ? transactions : transactions.slice(0, SHOWN_ROWS);

  const realizedMonths = realizedByMonth(history.byMonth);
  const dividendMonths = dividendsByMonth(history.dividends, tz);
  const monthLabel = (key: string) => monthFmt.format(Date.parse(`${key}-01T00:00:00Z`));
  const tone = (v: number) => (v > 0 ? "gain" : v < 0 ? "loss" : "ink");

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Tile label={t("realized")}>
          <span className={pnlClass(totals.realizedCents)}>
            {money(totals.realizedCents, true)}
          </span>
        </Tile>
        <Tile
          label={t("winRate")}
          sub={t("winsLosses", { wins: totals.wins, losses: totals.losses })}
        >
          {totals.winRate !== null ? fmtPct(totals.winRate, intlLocale, false) : "—"}
        </Tile>
        <Tile label={t("avgHolding")}>
          {totals.avgHoldingDays !== null ? t("days", { count: totals.avgHoldingDays }) : "—"}
        </Tile>
        <Tile
          label={t("dividends")}
          sub={
            <>
              {t("fees")} {money(totals.feesCents)}
            </>
          }
        >
          {money(totals.dividendsNetCents)}
        </Tile>
      </div>

      <GlassCard asChild>
        <section aria-labelledby="realized-by">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="realized-by" className="text-headline text-ink-1">
              {t("realizedBy")}
            </h3>
            <SegmentedControl
              label={t("realizedBy")}
              size="sm"
              value={grouping}
              onChange={setGrouping}
              options={(["asset", "month", "year"] as const).map((g) => ({
                value: g,
                label: t(`by.${g}`),
              }))}
            />
          </div>
          {groups.length === 0 ? (
            <EmptyState Icon={History} title={t("noSells")} compact className="mt-3" />
          ) : grouping === "month" ? (
            <ChartFrame
              title={t("realizedBy")}
              table={{
                columns: [t("month"), t("realized")],
                // Every month with a sale, not only the chart's last three years.
                rows: [...history.byMonth]
                  .sort((a, b) => a.key.localeCompare(b.key))
                  .map((g) => ({
                    key: g.key,
                    cells: [monthLabel(g.key), money(g.realizedCents, true)],
                  })),
              }}
            >
              <Bars
                className="mt-4"
                mode="stacked"
                legend={false}
                categories={realizedMonths.map((m) => ({ key: m.key, label: monthLabel(m.key) }))}
                series={[
                  { key: "gain", label: t("gains"), tone: "gain" },
                  { key: "loss", label: t("losses"), tone: "loss" },
                ]}
                values={realizedMonths.map((m) => m.values)}
              />
            </ChartFrame>
          ) : (
            <BarList
              className="mt-4"
              items={groups.map((g) => ({
                key: g.key,
                label: groupLabel(g),
                value: g.realizedCents,
                tone: tone(g.realizedCents),
                display: money(g.realizedCents, true),
                sub: t("sellsCount", { count: g.sells }),
              }))}
            />
          )}
        </section>
      </GlassCard>

      {history.sells.length > 0 ? (
        <section className="glass rounded-card p-5">
          <h3 className="text-headline text-ink-1">{t("closed")}</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-caption">
              <thead>
                <tr className="text-left text-ink-3">
                  <th className="py-1 pr-3 font-medium">{t("date")}</th>
                  <th className="py-1 pr-3 font-medium">{t("asset")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("units")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("cost")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("proceeds")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("pnl")}</th>
                  <th className="py-1 text-right font-medium">{t("held")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stroke tnum">
                {history.sells.map((s) => (
                  <tr key={s.sellTxnId}>
                    <td className="whitespace-nowrap py-1.5 pr-3">
                      {fmtDay(s.closedAt, intlLocale, tz)}
                    </td>
                    <td className="max-w-[220px] truncate py-1.5 pr-3" title={s.symbol}>
                      {s.name || s.symbol}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      <SensitiveText>{fmtUnits(s.unitsE8, intlLocale)}</SensitiveText>
                    </td>
                    <td className="py-1.5 pr-3 text-right">{money(s.costCents)}</td>
                    <td className="py-1.5 pr-3 text-right">{money(s.proceedsCents)}</td>
                    <td className={cn("py-1.5 pr-3 text-right", pnlClass(s.realizedCents))}>
                      {money(s.realizedCents, true)}
                    </td>
                    <td className="py-1.5 text-right">{t("days", { count: s.holdingDays })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {history.dividends.length > 0 ? (
        <GlassCard asChild>
          <section aria-labelledby="dividends-title">
            <h3 id="dividends-title" className="text-headline text-ink-1">
              {t("dividendsTitle")}
            </h3>
            {dividendMonths.length < 2 ? null : (
              <ChartFrame
                title={t("dividendsTitle")}
                table={{
                  columns: [t("month"), t("netPaid"), t("withheldLabel")],
                  rows: dividendMonths.map((m) => ({
                    key: m.key,
                    cells: [monthLabel(m.key), money(m.values[0]), money(m.values[1])],
                  })),
                }}
              >
                <Bars
                  className="mt-4"
                  mode="stacked"
                  categories={dividendMonths.map((m) => ({ key: m.key, label: monthLabel(m.key) }))}
                  series={[
                    { key: "net", label: t("netPaid"), tone: "hub" },
                    { key: "withheld", label: t("withheldLabel"), tone: "warn" },
                  ]}
                  values={dividendMonths.map((m) => m.values)}
                />
              </ChartFrame>
            )}
            <ul className="m-0 mt-4 list-none divide-y divide-stroke p-0">
              {history.dividends.map((d) => (
                <li key={d.txnId} className="flex items-center gap-3 py-2.5">
                  <Monogram name={d.name || d.symbol} code={d.symbol} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-callout font-medium text-ink-1">
                      {d.name || d.symbol}
                    </p>
                    <p className="text-subhead text-ink-3">
                      {fmtDay(d.paidAt, intlLocale, tz)}
                      {d.withholdingCents > 0 ? (
                        <>
                          {" "}
                          · {t("withheld")} {money(d.withholdingCents)}
                        </>
                      ) : null}
                    </p>
                  </div>
                  <span className="shrink-0 text-callout font-semibold text-ink-1">
                    {money(d.netCents)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </GlassCard>
      ) : null}

      <section className="glass rounded-card p-5">
        <h3 className="text-headline text-ink-1">{t("ledger")}</h3>
        <p className="mt-1 text-caption text-ink-3">{t("ledgerHint")}</p>
        {transactions.length === 0 ? (
          <p className="mt-3 text-subhead text-ink-2">{t("noTransactions")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-stroke">
            {rows.map((row) => (
              <LedgerRow
                key={row.id}
                row={row}
                intlLocale={intlLocale}
                canWrite={canWrite}
                onEdit={onEdit}
              />
            ))}
          </ul>
        )}
        {transactions.length > SHOWN_ROWS ? (
          <Button variant="glass" size="sm" className="mt-3" onClick={() => setShowAll((s) => !s)}>
            {showAll ? t("showFewer") : t("showAll", { count: transactions.length })}
          </Button>
        ) : null}
      </section>
    </div>
  );
}

function LedgerRow({
  row,
  intlLocale,
  canWrite,
  onEdit,
}: {
  row: TxnRow;
  intlLocale: string;
  canWrite: boolean;
  onEdit: (row: TxnRow) => void;
}) {
  const t = useTranslations("investments.ui.history");
  const tt = useTranslations("investments.ui.types");
  const errorText = useErrorText();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const cash = cashCents(row);
  const isTransfer = row.type === "transfer_in" || row.type === "transfer_out";
  const editable = (row.type === "buy" || row.type === "sell") && row.listingId !== null;
  // Dividends and fees are entered by day; their stored time means nothing.
  const dateOnly = row.type === "dividend" || row.type === "fee";

  async function remove() {
    const ok = await confirm({
      title: t("deleteTitle"),
      description:
        isTransfer && row.linkedTransactionId !== null ? t("deleteTransferBody") : t("deleteBody"),
      confirmLabel: t("delete"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await deleteTransactionAction(row.id);
      if (!res.ok) {
        toast.error({ title: t("deleteFailed"), description: errorText(res.error) });
        return;
      }
      toast.success({ title: t("deleted") });
      router.refresh();
    });
  }

  return (
    <li className="flex items-start justify-between gap-3 py-2.5 text-subhead">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="rounded-chip bg-chip px-1.5 py-0.5 text-micro font-semibold text-ink-2">
            {tt(row.type)}
          </span>
          <span className="truncate font-medium">{row.name ?? t("noInstrument")}</span>
        </div>
        <div className="mt-0.5 text-caption text-ink-3" suppressHydrationWarning>
          {dateOnly
            ? fmtDay(row.executedAt, intlLocale, row.tz)
            : fmtDateTime(row.executedAt, intlLocale, row.tz)}
          {row.requestedAt !== null
            ? ` · ${t("snappedFrom", { time: fmtDateTime(row.requestedAt, intlLocale, row.tz) })}`
            : ""}
        </div>
        <RowDetails row={row} intlLocale={intlLocale} />
        {row.notes ? (
          <div className="mt-0.5 text-caption italic text-ink-3">{row.notes}</div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {cash !== null ? (
          <span className={cn("mr-1 font-semibold tnum", pnlClass(cash))}>
            <Money
              cents={cash}
              currency={row.currency}
              intlLocale={intlLocale}
              signDisplay="exceptZero"
            />
          </span>
        ) : null}
        {canWrite && editable ? (
          <IconButton label={t("edit")} variant="plain" size="sm" onClick={() => onEdit(row)}>
            <Pencil aria-hidden />
          </IconButton>
        ) : null}
        {canWrite ? (
          <IconButton
            label={t("delete")}
            variant="plain"
            size="sm"
            onClick={() => void remove()}
            disabled={isPending}
          >
            <Trash2 aria-hidden />
          </IconButton>
        ) : null}
      </div>
    </li>
  );
}

/** Units, price, broker and ownership of a ledger row; flags a missing broker. */
function RowDetails({ row, intlLocale }: { row: TxnRow; intlLocale: string }) {
  const t = useTranslations("investments.ui.history");
  const details = [
    row.unitsE8 > 0 ? t("unitsOf", { units: fmtUnits(row.unitsE8, intlLocale) }) : null,
    row.price !== null && row.priceCurrency
      ? `@ ${fmtPrice(row.price, row.priceCurrency, intlLocale)}`
      : null,
    row.brokerName,
    row.ownership === "joint" ? t("joint") : null,
  ].filter(Boolean);
  const missingBroker =
    row.brokerId === null && row.type !== "transfer_in" && row.type !== "transfer_out";
  if (details.length === 0 && !missingBroker) return null;
  return (
    <div className="mt-0.5 text-caption text-ink-2">
      {details.length > 0 ? <SensitiveText>{details.join(" · ")}</SensitiveText> : null}
      {missingBroker ? (
        <span className="italic text-warn">
          {details.length > 0 ? " · " : ""}
          {t("noBroker")}
        </span>
      ) : null}
    </div>
  );
}
