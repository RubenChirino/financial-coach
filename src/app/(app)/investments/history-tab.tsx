"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { useToast } from "@/components/toaster";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { deleteTransactionAction } from "@/lib/investments/actions";
import type { HistoryView, RealizedGroup, TxnRow } from "@/lib/investments/portfolio";
import { cn } from "@/lib/utils";
import { Tile, useErrorText } from "./fields";
import { fmtDateTime, fmtDay, fmtPct, fmtPrice, fmtUnits, pnlColor } from "./format";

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
    <ConvertedAmount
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

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Tile label={t("realized")}>
          <span style={{ color: pnlColor(totals.realizedCents) }}>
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

      <section className="coin-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold">{t("realizedBy")}</h3>
          <div
            role="tablist"
            className="inline-flex rounded-lg border border-[color:var(--border-default)] p-0.5"
          >
            {(["asset", "month", "year"] as const).map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={grouping === g}
                onClick={() => setGrouping(g)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[12px] font-medium",
                  grouping === g
                    ? "bg-[color:var(--brand-primary-soft)] text-[color:var(--text-primary)]"
                    : "text-[color:var(--text-secondary)]",
                )}
              >
                {t(`by.${g}`)}
              </button>
            ))}
          </div>
        </div>
        {groups.length === 0 ? (
          <p className="mt-3 text-[13px] text-[color:var(--text-secondary)]">{t("noSells")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-[color:var(--border-default)]">
            {groups.map((g) => (
              <li key={g.key} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <span className="min-w-0 truncate">{groupLabel(g)}</span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-[12px] text-[color:var(--text-tertiary)]">
                    {t("sellsCount", { count: g.sells })}
                  </span>
                  <span
                    className="font-semibold tabular-nums"
                    style={{ color: pnlColor(g.realizedCents) }}
                  >
                    {money(g.realizedCents, true)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.sells.length > 0 ? (
        <section className="coin-card p-4">
          <h3 className="text-[14px] font-semibold">{t("closed")}</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead>
                <tr className="text-left text-[color:var(--text-tertiary)]">
                  <th className="py-1 pr-3 font-medium">{t("date")}</th>
                  <th className="py-1 pr-3 font-medium">{t("asset")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("units")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("cost")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("proceeds")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("pnl")}</th>
                  <th className="py-1 text-right font-medium">{t("held")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border-default)] tabular-nums">
                {history.sells.map((s) => (
                  <tr key={s.sellTxnId}>
                    <td className="whitespace-nowrap py-1.5 pr-3">
                      {fmtDay(s.closedAt, intlLocale, tz)}
                    </td>
                    <td className="max-w-[220px] truncate py-1.5 pr-3" title={s.symbol}>
                      {s.name || s.symbol}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      <PrivacyAmount value={fmtUnits(s.unitsE8, intlLocale)} />
                    </td>
                    <td className="py-1.5 pr-3 text-right">{money(s.costCents)}</td>
                    <td className="py-1.5 pr-3 text-right">{money(s.proceedsCents)}</td>
                    <td
                      className="py-1.5 pr-3 text-right"
                      style={{ color: pnlColor(s.realizedCents) }}
                    >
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
        <section className="coin-card p-4">
          <h3 className="text-[14px] font-semibold">{t("dividendsTitle")}</h3>
          <ul className="mt-3 divide-y divide-[color:var(--border-default)]">
            {history.dividends.map((d) => (
              <li
                key={d.txnId}
                className="flex items-center justify-between gap-3 py-2 text-[13px]"
              >
                <span className="min-w-0">
                  <span className="block truncate">{d.name || d.symbol}</span>
                  <span className="block text-[12px] text-[color:var(--text-tertiary)]">
                    {fmtDay(d.paidAt, intlLocale, tz)}
                    {d.withholdingCents > 0 ? (
                      <>
                        {" "}
                        · {t("withheld")} {money(d.withholdingCents)}
                      </>
                    ) : null}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{money(d.netCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="coin-card p-4">
        <h3 className="text-[14px] font-semibold">{t("ledger")}</h3>
        <p className="mt-1 text-[12px] text-[color:var(--text-tertiary)]">{t("ledgerHint")}</p>
        {transactions.length === 0 ? (
          <p className="mt-3 text-[13px] text-[color:var(--text-secondary)]">
            {t("noTransactions")}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[color:var(--border-default)]">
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
          <button
            type="button"
            onClick={() => setShowAll((s) => !s)}
            className="mt-2 text-[12px] font-medium text-[color:var(--brand-primary)] hover:underline"
          >
            {showAll ? t("showFewer") : t("showAll", { count: transactions.length })}
          </button>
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
    <li className="flex items-start justify-between gap-3 py-2.5 text-[13px]">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="rounded-md bg-[color:var(--surface-app)] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-secondary)]">
            {tt(row.type)}
          </span>
          <span className="truncate font-medium">{row.name ?? t("noInstrument")}</span>
        </div>
        <div
          className="mt-0.5 text-[12px] text-[color:var(--text-tertiary)]"
          suppressHydrationWarning
        >
          {dateOnly
            ? fmtDay(row.executedAt, intlLocale, row.tz)
            : fmtDateTime(row.executedAt, intlLocale, row.tz)}
          {row.requestedAt !== null
            ? ` · ${t("snappedFrom", { time: fmtDateTime(row.requestedAt, intlLocale, row.tz) })}`
            : ""}
        </div>
        <RowDetails row={row} intlLocale={intlLocale} />
        {row.notes ? (
          <div className="mt-0.5 text-[12px] italic text-[color:var(--text-tertiary)]">
            {row.notes}
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {cash !== null ? (
          <span className="mr-1 font-semibold tabular-nums" style={{ color: pnlColor(cash) }}>
            <ConvertedAmount
              cents={cash}
              currency={row.currency}
              intlLocale={intlLocale}
              signDisplay="exceptZero"
            />
          </span>
        ) : null}
        {canWrite && editable ? (
          <button
            type="button"
            onClick={() => onEdit(row)}
            aria-label={t("edit")}
            className="rounded-md p-1.5 text-[color:var(--text-tertiary)] hover:bg-[color:var(--brand-primary-soft)] hover:text-[color:var(--text-primary)]"
          >
            <Pencil className="h-4 w-4" />
          </button>
        ) : null}
        {canWrite ? (
          <button
            type="button"
            onClick={() => void remove()}
            disabled={isPending}
            aria-label={t("delete")}
            className="rounded-md p-1.5 text-[color:var(--text-tertiary)] hover:bg-[color:var(--error-soft)] hover:text-[color:var(--error)] disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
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
    <div className="mt-0.5 text-[12px] text-[color:var(--text-secondary)]">
      {details.length > 0 ? <PrivacyAmount value={details.join(" · ")} /> : null}
      {missingBroker ? (
        <span className="italic text-[color:var(--warning)]">
          {details.length > 0 ? " · " : ""}
          {t("noBroker")}
        </span>
      ) : null}
    </div>
  );
}
