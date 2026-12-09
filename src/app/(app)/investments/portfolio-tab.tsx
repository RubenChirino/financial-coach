"use client";

import {
  ArrowRightLeft,
  ChartCandlestick,
  ChevronDown,
  ChevronRight,
  Minus,
  Pencil,
  PenLine,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { formatAmount } from "@/lib/format";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import type { HoldingView, LotView, PortfolioView, XirrState } from "@/lib/investments/portfolio";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { ActionButton, Tile } from "./fields";
import { fmtDateTime, fmtDay, fmtPct, fmtPrice, fmtUnits, pnlColor } from "./format";
import { PriceReturn } from "./price-return";

/** The annual return's caption says what it is, or why it isn't shown yet. */
const XIRR_CAPTION: Record<XirrState, string> = {
  ok: "xirrHint",
  needs_prices: "needsPrices",
  too_recent: "xirrPending",
  unavailable: "xirrUnavailable",
};

interface Props {
  portfolio: PortfolioView;
  intlLocale: string;
  canWrite: boolean;
  canTransfer: boolean;
  onBuy: (holding?: HoldingView) => void;
  onSell: (holding: HoldingView) => void;
  onTransfer: (holding: HoldingView) => void;
  onPrice: (holding: HoldingView) => void;
  /** Opens the edit dialog for the buy that opened a lot. */
  onEditLot: (buyTxnId: number) => void;
  /** The by-broker card, shown under the totals. */
  byBroker?: ReactNode;
}

export function PortfolioTab({ portfolio, intlLocale, canWrite, byBroker, ...actions }: Props) {
  const t = useTranslations("investments.ui.portfolio");
  const { totals, holdings, homeCurrency: home } = portfolio;
  const money = (cents: number, signed = false) => (
    <ConvertedAmount
      cents={cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );

  if (!portfolio.hasTransactions) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-[color:var(--surface-card)]/30 px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[color:var(--surface-app)] text-[color:var(--text-tertiary)]">
          <ChartCandlestick className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-[14.5px] font-semibold">{t("emptyTitle")}</h3>
        <p className="mt-2 max-w-md text-[13px] text-[color:var(--text-secondary)]">
          {t("emptyBody")}
        </p>
        {canWrite ? (
          <div className="mt-6">
            <ActionButton primary icon={<Plus />} onClick={() => actions.onBuy()}>
              {t("firstBuy")}
            </ActionButton>
          </div>
        ) : null}
      </div>
    );
  }

  const unrealizedPct =
    totals.unrealizedCents !== null && totals.costCents > 0
      ? totals.unrealizedCents / totals.costCents
      : null;

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        <Tile
          label={t("value")}
          sub={
            <>
              {t("invested")} {money(totals.costCents)}
            </>
          }
        >
          {totals.valueCents !== null ? money(totals.valueCents) : "—"}
        </Tile>
        <Tile
          label={t("unrealized")}
          sub={unrealizedPct !== null ? fmtPct(unrealizedPct, intlLocale) : t("needsPrices")}
        >
          <span style={{ color: pnlColor(totals.unrealizedCents) }}>
            {totals.unrealizedCents !== null ? money(totals.unrealizedCents, true) : "—"}
          </span>
        </Tile>
        <Tile label={t("realized")}>
          <span style={{ color: pnlColor(totals.realizedCents) }}>
            {money(totals.realizedCents, true)}
          </span>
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
        <Tile label={t("xirr")} sub={t(XIRR_CAPTION[totals.xirrState])}>
          <span style={{ color: pnlColor(totals.xirr) }}>
            {totals.xirr !== null ? fmtPct(totals.xirr, intlLocale) : "—"}
          </span>
        </Tile>
      </div>

      {byBroker}

      {holdings.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-[13px] text-[color:var(--text-secondary)]">
          {t("allClosed")}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2">
          {holdings.map((h) => (
            <HoldingCard
              key={h.key}
              holding={h}
              home={home}
              intlLocale={intlLocale}
              canWrite={canWrite}
              {...actions}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function HoldingCard({
  holding: h,
  home,
  intlLocale,
  canWrite,
  canTransfer,
  onBuy,
  onSell,
  onTransfer,
  onPrice,
  onEditLot,
}: Omit<Props, "portfolio" | "byBroker"> & { holding: HoldingView; home: string }) {
  const t = useTranslations("investments.ui.portfolio");
  const tz = useDisplayTimeZone();
  const tv = useTranslations("investments.ui.vehicles");
  const to = useTranslations("investments.ui.ownership");
  const [open, setOpen] = useState(false);
  const [hidden] = usePrivacy();

  // The price/FX split shows on hover; never while balances are hidden.
  const effects =
    !hidden && h.priceEffectCents !== null && h.fxEffectCents !== null && h.quoteCurrency !== home
      ? t("effects", {
          price: formatAmount(h.priceEffectCents, home, intlLocale),
          fx: formatAmount(h.fxEffectCents, home, intlLocale),
        })
      : undefined;

  let priceNote: string | null = null;
  if (h.price?.at != null) {
    priceNote =
      h.price.source === "quote"
        ? t("priceQuote", { time: fmtDateTime(h.price.at, intlLocale, tz) })
        : h.price.source === "manual"
          ? t("priceManual", { day: fmtDay(h.price.at, intlLocale, "UTC") })
          : t("priceClose", { day: fmtDay(h.price.at, intlLocale, "UTC") });
  }

  return (
    <li className="coin-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{h.name}</div>
          <div className="truncate text-[12px] text-[color:var(--text-tertiary)]">
            {[h.symbol, h.isin, tv(h.vehicle), h.ownership === "joint" ? to("joint") : null]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[15px] font-bold tabular-nums">
            {h.valueCents !== null ? (
              <ConvertedAmount cents={h.valueCents} currency={home} intlLocale={intlLocale} />
            ) : (
              "—"
            )}
          </div>
          {h.unrealizedCents !== null ? (
            <div
              className="text-[12px] tabular-nums"
              style={{ color: pnlColor(h.unrealizedCents) }}
              title={effects}
            >
              <ConvertedAmount
                cents={h.unrealizedCents}
                currency={home}
                intlLocale={intlLocale}
                signDisplay="exceptZero"
              />
              {h.unrealizedPct !== null ? ` (${fmtPct(h.unrealizedPct, intlLocale)})` : null}
            </div>
          ) : null}
          <PriceReturn
            pct={h.priceReturnPct}
            currency={h.quoteCurrency}
            home={home}
            intlLocale={intlLocale}
            className="text-[11.5px]"
          />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[color:var(--text-secondary)]">
        <span>
          {t("units")}{" "}
          <PrivacyAmount value={fmtUnits(h.unitsE8, intlLocale)} className="tabular-nums" />
        </span>
        <span>
          {t("cost")}{" "}
          <ConvertedAmount
            cents={h.costCents}
            currency={home}
            intlLocale={intlLocale}
            className="tabular-nums"
          />
        </span>
        {h.price ? (
          <span className="tabular-nums">
            {fmtPrice(h.price.value, h.price.currency, intlLocale)}
            {h.price.dayChangePct !== null ? (
              <span style={{ color: pnlColor(h.price.dayChangePct) }}>
                {" "}
                {fmtPct(h.price.dayChangePct, intlLocale)}
              </span>
            ) : null}
            {priceNote ? (
              <span className="text-[color:var(--text-tertiary)]"> · {priceNote}</span>
            ) : null}
          </span>
        ) : (
          <span style={{ color: "var(--warning)" }}>{t("noPrice")}</span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {t("lots", { count: h.lots.length })}
        </button>
        {canWrite ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <ActionButton icon={<Plus />} onClick={() => onBuy(h)}>
              {t("buyMore")}
            </ActionButton>
            <ActionButton icon={<Minus />} onClick={() => onSell(h)}>
              {t("sell")}
            </ActionButton>
            {canTransfer ? (
              <ActionButton icon={<ArrowRightLeft />} onClick={() => onTransfer(h)}>
                {t("transfer")}
              </ActionButton>
            ) : null}
            <ActionButton icon={<PenLine />} onClick={() => onPrice(h)}>
              {t("addPrice")}
            </ActionButton>
          </div>
        ) : null}
      </div>

      {open ? (
        <LotsTable
          lots={h.lots}
          quoteCurrency={h.quoteCurrency}
          home={home}
          intlLocale={intlLocale}
          onEdit={canWrite ? onEditLot : undefined}
        />
      ) : null}
    </li>
  );
}

function LotsTable({
  lots,
  quoteCurrency,
  home,
  intlLocale,
  onEdit,
}: {
  lots: LotView[];
  quoteCurrency: string;
  home: string;
  intlLocale: string;
  onEdit?: (buyTxnId: number) => void;
}) {
  const t = useTranslations("investments.ui.portfolio");
  const tz = useDisplayTimeZone();
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[560px] text-[12px]">
        <thead>
          <tr className="text-left text-[color:var(--text-tertiary)]">
            <th className="py-1 pr-3 font-medium">{t("opened")}</th>
            <th className="py-1 pr-3 font-medium">{t("broker")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("units")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("entryPrice")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("cost")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("value")}</th>
            <th className="py-1 text-right font-medium">{t("pnl")}</th>
            {onEdit ? (
              <th className="w-8 py-1">
                <span className="sr-only">{t("editLot")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-[color:var(--border-default)] tabular-nums">
          {lots.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a static list in server order; a transfer there and back can repeat (buy, broker).
            <tr key={`${l.buyTxnId}:${l.brokerId ?? "none"}:${i}`}>
              <td className="py-1.5 pr-3">{fmtDay(l.openedAt, intlLocale, tz)}</td>
              <td className="py-1.5 pr-3">
                {l.brokerName ?? (
                  <span className="italic text-[color:var(--warning)]">{t("noBroker")}</span>
                )}
              </td>
              <td className="py-1.5 pr-3 text-right">
                <PrivacyAmount value={fmtUnits(l.unitsE8, intlLocale)} />
              </td>
              <td className="py-1.5 pr-3 text-right">
                {l.entryPrice !== null ? fmtPrice(l.entryPrice, quoteCurrency, intlLocale) : "—"}
              </td>
              <td className="py-1.5 pr-3 text-right">
                <ConvertedAmount cents={l.costCents} currency={home} intlLocale={intlLocale} />
              </td>
              <td className="py-1.5 pr-3 text-right">
                {l.valueCents !== null ? (
                  <ConvertedAmount cents={l.valueCents} currency={home} intlLocale={intlLocale} />
                ) : (
                  "—"
                )}
              </td>
              <td className="py-1.5 text-right" style={{ color: pnlColor(l.unrealizedCents) }}>
                {l.unrealizedCents !== null ? (
                  <ConvertedAmount
                    cents={l.unrealizedCents}
                    currency={home}
                    intlLocale={intlLocale}
                    signDisplay="exceptZero"
                  />
                ) : (
                  "—"
                )}
              </td>
              {onEdit ? (
                <td className="py-1 pl-1 text-right">
                  <button
                    type="button"
                    onClick={() => onEdit(l.buyTxnId)}
                    aria-label={t("editLot")}
                    title={t("editLot")}
                    className="rounded-md p-1 text-[color:var(--text-tertiary)] hover:bg-[color:var(--brand-primary-soft)] hover:text-[color:var(--text-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
