"use client";

import {
  Building2,
  HandCoins,
  Info,
  Loader2,
  PenLine,
  Plus,
  Receipt,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { acknowledgeDisclaimerAction, refreshMarketDataAction } from "@/lib/investments/actions";
import type { AlertView } from "@/lib/investments/alerts";
import { adviseFees, summarizeBrokers } from "@/lib/investments/broker-summary";
import type { HistoryView, HoldingView, PortfolioView, TxnRow } from "@/lib/investments/portfolio";
import type { RecommendationsView } from "@/lib/investments/recommendations";
import type { RefreshIssue } from "@/lib/investments/refresh";
import { UNITS_SCALE } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { AdvisorSettingsDialog } from "./advisor-settings-dialog";
import { AlertsTab } from "./alerts-tab";
import { AssignBrokerDialog } from "./assign-broker-dialog";
import { BrokersCard } from "./brokers-card";
import { BrokersDialog } from "./brokers-dialog";
import { CashDialog, type DividendPrefill } from "./cash-dialog";
import { ActionButton, Notice, useErrorText } from "./fields";
import { HistoryTab } from "./history-tab";
import { CurrencyExposureCard, TaxCard } from "./money-cards";
import { PortfolioTab } from "./portfolio-tab";
import { PriceDialog } from "./price-dialog";
import { RecommendationsTab } from "./recommendations-tab";
import { TradeDialog } from "./trade-dialog";
import { TransferDialog } from "./transfer-dialog";
import type { AdvisorExtras, BrokerOption, InstrumentRef, TradeTarget } from "./view-types";

interface Props {
  portfolio: PortfolioView;
  history: HistoryView;
  transactions: TxnRow[];
  /** Null when the read model failed; the tab says so instead of breaking the page. */
  recommendations: RecommendationsView | null;
  /** Null when the read model failed. */
  alerts: { open: AlertView[]; past: AlertView[] } | null;
  /** From `?tab=`, as the bell links to the Alerts tab. */
  initialTab: Tab | null;
  /** Memory, track record, proposals, currency mix, tax estimate and settings. */
  extras: AdvisorExtras;
  brokers: BrokerOption[];
  intlLocale: string;
  /** No market data key: prices are typed by hand. */
  manualMode: boolean;
  disclaimerAcked: boolean;
  /** Guest sessions can look but not record. */
  readOnly: boolean;
}

type Tab = "recommendations" | "portfolio" | "history" | "alerts";
const TABS: readonly Tab[] = ["recommendations", "portfolio", "history", "alerts"];

type OpenDialog =
  | { kind: "trade"; target: TradeTarget }
  | { kind: "dividend"; prefill?: DividendPrefill }
  | { kind: "fee" | "brokers" | "settings" }
  | { kind: "transfer"; holding: HoldingView }
  | { kind: "price"; instrument?: InstrumentRef }
  | { kind: "assign" }
  | null;

function instrumentOf(h: HoldingView): InstrumentRef {
  return { listingId: h.listingId, symbol: h.symbol, name: h.name, currency: h.quoteCurrency };
}

export function InvestmentsView({
  portfolio,
  history,
  transactions,
  recommendations,
  alerts,
  initialTab,
  extras,
  brokers,
  intlLocale,
  manualMode,
  disclaimerAcked,
  readOnly,
}: Props) {
  const t = useTranslations("investments.ui");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  // Someone with no ledger yet starts where the advice is.
  const [tab, setTab] = useState<Tab>(
    initialTab ?? (portfolio.hasTransactions ? "portfolio" : "recommendations"),
  );
  // The bell links to ?tab=alerts; follow it when the page is already open.
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const openAlerts = alerts?.open.length ?? 0;
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [issues, setIssues] = useState<RefreshIssue[]>([]);
  const home = portfolio.homeCurrency;
  const canWrite = !readOnly && disclaimerAcked;
  const activeBrokers = brokers.filter((b) => !b.archived);
  const byBroker = useMemo(
    () => summarizeBrokers(portfolio.holdings, transactions, brokers),
    [portfolio.holdings, transactions, brokers],
  );
  const feeAdvice = useMemo(() => adviseFees(transactions, brokers), [transactions, brokers]);

  // Every instrument the ledger has touched: for dividends and typed prices.
  const known = new Map<number, InstrumentRef>();
  for (const h of portfolio.holdings) known.set(h.listingId, instrumentOf(h));
  for (const r of transactions) {
    if (r.listingId !== null && !known.has(r.listingId)) {
      known.set(r.listingId, {
        listingId: r.listingId,
        symbol: r.symbol ?? "",
        name: r.name ?? r.symbol ?? "",
        currency: r.quoteCurrency ?? r.priceCurrency ?? home,
      });
    }
  }
  const instruments = [...known.values()].sort((a, b) => a.name.localeCompare(b.name));

  // Freshness kicker: refresh what the user holds once per visit, and again
  // when a holding appears that the last run didn't cover (a buy of a new
  // instrument has no quote yet). The server skips anything fetched recently,
  // and the page re-renders only on news.
  const kickedFor = useRef<ReadonlySet<number> | null>(null);
  const kicker = useRef({ running: false, again: false });
  const hasLedger = portfolio.hasTransactions;
  const heldKey = portfolio.holdings
    .map((h) => h.listingId)
    .sort((a, b) => a - b)
    .join(",");
  useEffect(() => {
    if (readOnly || !hasLedger) return;
    const held = heldKey ? heldKey.split(",").map(Number) : [];
    const covered = kickedFor.current;
    if (covered && held.every((id) => covered.has(id))) return;
    kickedFor.current = new Set(held);
    const state = kicker.current;
    // The server shares one run per user, and a run already going started
    // before this holding existed: go again once it ends.
    if (state.running) {
      state.again = true;
      return;
    }
    const kick = () => {
      state.running = true;
      state.again = false;
      setRefreshing(true);
      void refreshMarketDataAction()
        .then(
          (res) => {
            if (!res.ok) return;
            setIssues(res.data.issues);
            if (res.data.changed) router.refresh();
          },
          () => {
            // The request itself failed (offline, server restart): the next visit retries.
          },
        )
        .finally(() => {
          // Always release the run, and start the one a new holding queued meanwhile.
          if (state.again) {
            kick();
            return;
          }
          state.running = false;
          setRefreshing(false);
        });
    };
    kick();
  }, [readOnly, hasLedger, heldKey, router]);

  function acknowledge() {
    startTransition(async () => {
      const res = await acknowledgeDisclaimerAction();
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      router.refresh();
    });
  }

  function openTrade(side: "buy" | "sell", holding?: HoldingView) {
    setDialog({
      kind: "trade",
      target: holding
        ? {
            side,
            instrument: instrumentOf(holding),
            ownership: holding.ownership,
            heldUnitsE8: holding.unitsE8,
          }
        : { side },
    });
  }

  function editRow(row: TxnRow) {
    if ((row.type !== "buy" && row.type !== "sell") || row.listingId === null) return;
    setDialog({
      kind: "trade",
      target: {
        side: row.type,
        instrument: {
          listingId: row.listingId,
          symbol: row.symbol ?? "",
          name: row.name ?? row.symbol ?? "",
          currency: row.quoteCurrency ?? row.priceCurrency ?? home,
        },
        ownership: row.ownership,
        editId: row.id,
        fromRecommendation: row.recommendationId ? { id: row.recommendationId } : undefined,
        fromAlert: row.alertId ? { id: row.alertId } : undefined,
        initial: {
          instantMs: row.requestedAt ?? row.executedAt,
          units: row.unitsE8 / UNITS_SCALE,
          amountCents: row.grossCents,
          feesCents: row.feesCents,
          brokerId: row.brokerId,
          closeReason: row.closeReason,
          notes: row.notes,
        },
      },
    });
  }

  function editLot(buyTxnId: number) {
    const row = transactions.find((r) => r.id === buyTxnId);
    if (row) editRow(row);
  }

  const issueText = [...new Map(issues.map((i) => [`${i.symbol}:${i.code}`, i])).values()]
    .map((i) => `${i.symbol}: ${errorText(i.code)}`)
    .join(" · ");

  return (
    <div className="grid grid-cols-1 gap-4">
      {!disclaimerAcked ? (
        <section className="coin-card border border-[color:var(--warning)]/40 p-5">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[color:var(--warning)]" />
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-semibold">{t("disclaimer.title")}</h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
                {t("disclaimer.body")}
              </p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
                {t("disclaimer.privacy")}
              </p>
              {readOnly ? null : (
                <Button type="button" className="mt-4" onClick={acknowledge} disabled={isPending}>
                  {isPending ? <Loader2 className="animate-spin" /> : null}
                  {t("disclaimer.accept")}
                </Button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <StatusNotices
        portfolio={portfolio}
        manualMode={manualMode}
        refreshing={refreshing}
        issueText={issues.length > 0 ? issueText : null}
        onPrice={canWrite ? () => setDialog({ kind: "price" }) : undefined}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          className="inline-flex rounded-lg border border-[color:var(--border-default)] bg-[color:var(--surface-card)] p-0.5"
        >
          {TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "rounded-md px-3 py-1.5 text-[13px] font-medium",
                tab === key
                  ? "bg-[color:var(--brand-primary-soft)] text-[color:var(--text-primary)]"
                  : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]",
              )}
            >
              {t(`tabs.${key}`)}
              {key === "alerts" && openAlerts > 0 ? (
                <span className="ml-1.5 rounded-full bg-[color:var(--warning-soft)] px-1.5 text-[11px] tabular-nums text-[color:var(--text-primary)]">
                  {openAlerts}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            {instruments.length > 0 ? (
              <>
                <ActionButton icon={<HandCoins />} onClick={() => setDialog({ kind: "dividend" })}>
                  {t("actions.dividend")}
                </ActionButton>
                <ActionButton icon={<PenLine />} onClick={() => setDialog({ kind: "price" })}>
                  {t("actions.price")}
                </ActionButton>
              </>
            ) : null}
            <ActionButton icon={<Receipt />} onClick={() => setDialog({ kind: "fee" })}>
              {t("actions.fee")}
            </ActionButton>
            <ActionButton icon={<Building2 />} onClick={() => setDialog({ kind: "brokers" })}>
              {t("actions.brokers")}
            </ActionButton>
            <ActionButton
              icon={<SlidersHorizontal />}
              onClick={() => setDialog({ kind: "settings" })}
            >
              {t("actions.settings")}
            </ActionButton>
            <ActionButton primary icon={<Plus />} onClick={() => openTrade("buy")}>
              {t("actions.buy")}
            </ActionButton>
          </div>
        ) : null}
      </div>

      {tab === "recommendations" ? (
        <RecommendationsTab
          view={recommendations}
          extras={extras}
          intlLocale={intlLocale}
          canWrite={canWrite}
          onBuy={(target) => setDialog({ kind: "trade", target })}
        />
      ) : tab === "portfolio" ? (
        <>
          <PortfolioTab
            portfolio={portfolio}
            intlLocale={intlLocale}
            canWrite={canWrite}
            canTransfer={activeBrokers.length >= 1}
            onBuy={(h) => openTrade("buy", h)}
            onSell={(h) => openTrade("sell", h)}
            onTransfer={(h) => setDialog({ kind: "transfer", holding: h })}
            onPrice={(h) => setDialog({ kind: "price", instrument: instrumentOf(h) })}
            onEditLot={editLot}
            byBroker={
              <BrokersCard
                summary={byBroker}
                advice={feeAdvice}
                home={home}
                intlLocale={intlLocale}
                canWrite={canWrite}
                onAssign={() => setDialog({ kind: "assign" })}
              />
            }
          />
          {extras.exposure ? (
            <CurrencyExposureCard exposure={extras.exposure} home={home} intlLocale={intlLocale} />
          ) : null}
        </>
      ) : tab === "alerts" ? (
        <AlertsTab
          alerts={alerts}
          holdings={portfolio.holdings}
          home={home}
          intlLocale={intlLocale}
          canWrite={canWrite}
          onSell={(holding, alertId) =>
            setDialog({
              kind: "trade",
              target: {
                side: "sell",
                instrument: instrumentOf(holding),
                ownership: holding.ownership,
                heldUnitsE8: holding.unitsE8,
                fromAlert: { id: alertId },
              },
            })
          }
          onDividend={(prefill) => setDialog({ kind: "dividend", prefill })}
          onShowPlan={() => setTab("recommendations")}
        />
      ) : (
        <>
          <HistoryTab
            history={history}
            transactions={transactions}
            intlLocale={intlLocale}
            canWrite={canWrite}
            onEdit={editRow}
          />
          {extras.tax ? <TaxCard tax={extras.tax} intlLocale={intlLocale} /> : null}
        </>
      )}

      {disclaimerAcked ? (
        <p className="text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
          {t("disclaimer.short")}
        </p>
      ) : null}

      <TradeDialog
        target={dialog?.kind === "trade" ? dialog.target : null}
        onClose={() => setDialog(null)}
        brokers={brokers}
        homeCurrency={home}
        intlLocale={intlLocale}
      />
      <CashDialog
        mode={dialog?.kind === "dividend" || dialog?.kind === "fee" ? dialog.kind : null}
        prefill={dialog?.kind === "dividend" ? dialog.prefill : undefined}
        onClose={() => setDialog(null)}
        instruments={instruments}
        brokers={brokers}
        homeCurrency={home}
        intlLocale={intlLocale}
      />
      <TransferDialog
        holding={dialog?.kind === "transfer" ? dialog.holding : null}
        onClose={() => setDialog(null)}
        onManageBrokers={() => setDialog({ kind: "brokers" })}
        brokers={brokers}
        intlLocale={intlLocale}
      />
      <PriceDialog
        state={dialog?.kind === "price" ? { instrument: dialog.instrument } : null}
        onClose={() => setDialog(null)}
        instruments={instruments}
      />
      <AdvisorSettingsDialog
        open={dialog?.kind === "settings"}
        onClose={() => setDialog(null)}
        settings={extras.settings}
        intlLocale={intlLocale}
        onManageBrokers={() => setDialog({ kind: "brokers" })}
      />
      <AssignBrokerDialog
        rows={dialog?.kind === "assign" ? byBroker.unassigned : null}
        onClose={() => setDialog(null)}
        onEdit={editRow}
        brokers={brokers}
        intlLocale={intlLocale}
      />
      <BrokersDialog
        open={dialog?.kind === "brokers"}
        onClose={() => setDialog(null)}
        brokers={brokers}
        homeCurrency={home}
        intlLocale={intlLocale}
      />
    </div>
  );
}

/** Data-quality notices above the tabs: manual prices, refresh issues, unpriced holdings. */
function StatusNotices({
  portfolio,
  manualMode,
  refreshing,
  issueText,
  onPrice,
}: {
  portfolio: PortfolioView;
  manualMode: boolean;
  refreshing: boolean;
  /** What failed in the last refresh, or null when nothing did. */
  issueText: string | null;
  /** Opens the typed-price dialog; absent when the viewer can't write. */
  onPrice?: () => void;
}) {
  const t = useTranslations("investments.ui");
  return (
    <>
      {manualMode ? (
        <Notice icon={<Info className="text-[color:var(--brand-primary)]" />}>
          {t("notices.manualMode")}
        </Notice>
      ) : null}
      {refreshing ? (
        <p className="flex items-center gap-2 text-[12px] text-[color:var(--text-tertiary)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t("notices.refreshing")}
        </p>
      ) : null}
      {issueText ? (
        <Notice tone="warning" icon={<TriangleAlert className="text-[color:var(--warning)]" />}>
          {t("notices.refreshIssues", { details: issueText })}
        </Notice>
      ) : null}
      {portfolio.problems.length > 0 ? (
        <Notice tone="error" icon={<TriangleAlert className="text-[color:var(--error)]" />}>
          {t("notices.problems", { count: portfolio.problems.length })}
        </Notice>
      ) : null}
      {portfolio.unpricedCount > 0 ? (
        <Notice
          tone="warning"
          icon={<TriangleAlert className="text-[color:var(--warning)]" />}
          action={
            onPrice ? (
              <ActionButton icon={<PenLine />} onClick={onPrice}>
                {t("actions.price")}
              </ActionButton>
            ) : undefined
          }
        >
          {t("notices.unpriced", { count: portfolio.unpricedCount })}
        </Notice>
      ) : null}
      {portfolio.staleFx ? (
        <Notice tone="warning" icon={<TriangleAlert className="text-[color:var(--warning)]" />}>
          {t("notices.staleFx", { currency: portfolio.homeCurrency })}
        </Notice>
      ) : null}
    </>
  );
}
