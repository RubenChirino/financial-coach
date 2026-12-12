"use client";

import {
  ArrowRightLeft,
  Building2,
  Ellipsis,
  HandCoins,
  Info,
  Link2,
  Loader2,
  type LucideIcon,
  PenLine,
  Plus,
  Receipt,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Monogram } from "@/components/money/monogram";
import { useToast } from "@/components/toaster";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/glass-card";
import { PillTabs, tabId, tabPanelId } from "@/components/ui/pill-tabs";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { acknowledgeDisclaimerAction, refreshMarketDataAction } from "@/lib/investments/actions";
import type { AlertView } from "@/lib/investments/alerts";
import { adviseFees, summarizeBrokers } from "@/lib/investments/broker-summary";
import type { HistoryView, HoldingView, PortfolioView, TxnRow } from "@/lib/investments/portfolio";
import type { RecommendationsView } from "@/lib/investments/recommendations";
import type { RefreshIssue } from "@/lib/investments/refresh";
import { UNITS_SCALE } from "@/lib/investments/types";
import type { PortfolioValueSeries } from "@/lib/investments/value-series-data";
import { AdvisorSettingsDialog } from "./advisor-settings-dialog";
import { AlertsTab } from "./alerts-tab";
import { AssignBrokerDialog } from "./assign-broker-dialog";
import { BrokersCard } from "./brokers-card";
import { BrokersDialog } from "./brokers-dialog";
import { CashDialog, type DividendPrefill } from "./cash-dialog";
import { Notice, useErrorText } from "./fields";
import { HistoryTab } from "./history-tab";
import { HoldingSheet } from "./holding-sheet";
import { CurrencyExposureCard, TaxCard } from "./money-cards";
import { PortfolioHero } from "./portfolio-hero";
import { PortfolioTab } from "./portfolio-tab";
import { PriceDialog } from "./price-dialog";
import { RecommendationsTab } from "./recommendations-tab";
import { TradeDialog } from "./trade-dialog";
import { TransferDialog } from "./transfer-dialog";
import type { AdvisorExtras, BrokerOption, InstrumentRef, TradeTarget } from "./view-types";

interface Props {
  portfolio: PortfolioView;
  /** The value over time; null when it couldn't be read. */
  series: PortfolioValueSeries | null;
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
  /** The guided tour's button, beside the tabs. */
  tour?: ReactNode;
}

type Tab = "recommendations" | "portfolio" | "history" | "alerts";
const TABS: readonly Tab[] = ["portfolio", "recommendations", "history", "alerts"];

/** `?tab=` and `?holding=` as the screen shows them, without a server round trip. */
function writeUrl(change: { tab?: Tab; holding?: string | null }, push = false) {
  const params = new URLSearchParams(window.location.search);
  if (change.tab) params.set("tab", change.tab);
  if (change.holding === null) params.delete("holding");
  else if (change.holding) params.set("holding", change.holding);
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
  if (push) window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

const itemClass =
  "flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-callout font-medium text-ink-1 transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-ink-2";

/** An item of a quick action's menu; it closes the menu. */
function MenuItem({
  Icon,
  label,
  onSelect,
  leading,
}: {
  Icon?: LucideIcon;
  label: string;
  onSelect: () => void;
  leading?: ReactNode;
}) {
  return (
    <li>
      <PopoverClose>
        <button type="button" onClick={onSelect} className={itemClass}>
          {leading ?? (Icon ? <Icon aria-hidden /> : null)}
          <span className="min-w-0 truncate">{label}</span>
        </button>
      </PopoverClose>
    </li>
  );
}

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
  series,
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
  tour,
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
  function chooseTab(next: Tab) {
    setTab(next);
    writeUrl({ tab: next });
  }
  // The open holding is the URL's, so Back closes it and a link opens it.
  const holdingKey = useSearchParams().get("holding");
  // Whether this page pushed the open holding's entry: closing then goes
  // back over it, so Back afterwards leaves the page as expected.
  const pushed = useRef(false);
  useEffect(() => {
    if (holdingKey === null) pushed.current = false;
  }, [holdingKey]);
  function openHolding(h: HoldingView) {
    writeUrl({ holding: h.key }, !pushed.current);
    pushed.current = true;
  }
  function closeHolding() {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else writeUrl({ holding: null });
  }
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

  /** "Refresh prices" in More: the kicker's run, on demand. */
  function refreshNow() {
    if (kicker.current.running) return;
    kicker.current.running = true;
    setRefreshing(true);
    void refreshMarketDataAction()
      .then(
        (res) => {
          if (!res.ok) {
            toast.error({ title: errorText(res.error) });
            return;
          }
          setIssues(res.data.issues);
          if (res.data.changed) router.refresh();
        },
        () => toast.error({ title: errorText("unknown") }),
      )
      .finally(() => {
        const state = kicker.current;
        state.running = false;
        setRefreshing(false);
        // A holding that appeared meanwhile queued a run: this one listed the
        // holdings before it, so go again, as the automatic refresh does.
        if (state.again) {
          state.again = false;
          refreshNow();
        }
      });
  }

  const canTransfer = activeBrokers.length >= 1 && portfolio.holdings.length > 0;
  const actions = canWrite ? (
    <div
      id="invest-actions"
      className="flex flex-wrap justify-between gap-2 sm:justify-start sm:gap-4"
    >
      <ActionButton
        primary
        Icon={Plus}
        label={t("actions.trade")}
        onClick={() => openTrade("buy")}
      />
      <Popover>
        <PopoverTrigger asChild>
          <ActionButton Icon={HandCoins} label={t("actions.cash")} />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-2">
          <ul className="m-0 list-none p-0">
            {instruments.length > 0 ? (
              <MenuItem
                Icon={HandCoins}
                label={t("actions.dividend")}
                onSelect={() => setDialog({ kind: "dividend" })}
              />
            ) : null}
            <MenuItem
              Icon={Receipt}
              label={t("actions.fee")}
              onSelect={() => setDialog({ kind: "fee" })}
            />
          </ul>
        </PopoverContent>
      </Popover>
      {canTransfer ? (
        <Popover>
          <PopoverTrigger asChild>
            <ActionButton Icon={ArrowRightLeft} label={t("actions.transfer")} />
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-80 w-72 overflow-y-auto p-2">
            <p className="px-3 pt-1 pb-2 text-caption text-ink-3">{t("actions.transferPick")}</p>
            <ul className="m-0 list-none p-0">
              {portfolio.holdings.map((h) => (
                <MenuItem
                  key={h.key}
                  leading={<Monogram name={h.name} code={h.symbol} size="sm" />}
                  label={h.name}
                  onSelect={() => setDialog({ kind: "transfer", holding: h })}
                />
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <ActionButton Icon={Ellipsis} label={t("actions.more")} />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-2">
          <ul className="m-0 list-none p-0">
            <MenuItem
              Icon={Building2}
              label={t("actions.brokers")}
              onSelect={() => setDialog({ kind: "brokers" })}
            />
            {instruments.length > 0 ? (
              <MenuItem
                Icon={PenLine}
                label={t("actions.price")}
                onSelect={() => setDialog({ kind: "price" })}
              />
            ) : null}
            {byBroker.unassigned.length > 0 ? (
              <MenuItem
                Icon={Link2}
                label={t("actions.assign")}
                onSelect={() => setDialog({ kind: "assign" })}
              />
            ) : null}
            <MenuItem
              Icon={SlidersHorizontal}
              label={t("actions.settings")}
              onSelect={() => setDialog({ kind: "settings" })}
            />
            {manualMode || !hasLedger ? null : (
              <MenuItem Icon={RefreshCw} label={t("actions.refresh")} onSelect={refreshNow} />
            )}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  ) : null;

  const panel = (key: Tab, children: ReactNode) =>
    tab === key ? (
      <div
        role="tabpanel"
        id={tabPanelId("invest", key)}
        aria-labelledby={tabId("invest", key)}
        className="flex flex-col gap-4"
      >
        {children}
      </div>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      {!disclaimerAcked ? (
        <GlassCard className="border-warn/40">
          <div className="flex items-start gap-3">
            <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-warn" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <h2 className="text-headline text-ink-1">{t("disclaimer.title")}</h2>
              <p className="text-callout text-ink-2">{t("disclaimer.body")}</p>
              <p className="text-callout text-ink-2">{t("disclaimer.privacy")}</p>
              {readOnly ? null : (
                <Button type="button" className="mt-3" onClick={acknowledge} disabled={isPending}>
                  {isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {t("disclaimer.accept")}
                </Button>
              )}
            </div>
          </div>
        </GlassCard>
      ) : null}

      <StatusNotices
        portfolio={portfolio}
        manualMode={manualMode}
        refreshing={refreshing}
        issueText={issues.length > 0 ? issueText : null}
        onPrice={canWrite ? () => setDialog({ kind: "price" }) : undefined}
      />

      <div id="invest-tabs" className="flex items-center justify-between gap-3">
        <PillTabs
          idBase="invest"
          label={t("tabs.label")}
          value={tab}
          onChange={chooseTab}
          tabs={TABS.map((key) => ({
            value: key,
            label: (
              <>
                {t(`tabs.${key}`)}
                {key === "alerts" && openAlerts > 0 ? (
                  <span className="ml-1.5 rounded-full bg-warn-soft px-1.5 text-micro text-ink-1 tnum">
                    {openAlerts}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />
        {tour}
      </div>

      {panel(
        "portfolio",
        <PortfolioTab
          portfolio={portfolio}
          recommendations={recommendations}
          intlLocale={intlLocale}
          canWrite={canWrite}
          onFirstBuy={() => openTrade("buy")}
          onOpen={openHolding}
          actions={actions}
          hero={
            <PortfolioHero portfolio={portfolio} series={series} intlLocale={intlLocale}>
              {actions}
            </PortfolioHero>
          }
          aside={
            <>
              {extras.exposure ? (
                <CurrencyExposureCard
                  exposure={extras.exposure}
                  home={home}
                  intlLocale={intlLocale}
                />
              ) : null}
              <BrokersCard
                summary={byBroker}
                advice={feeAdvice}
                home={home}
                intlLocale={intlLocale}
                canWrite={canWrite}
                onAssign={() => setDialog({ kind: "assign" })}
              />
            </>
          }
        />,
      )}
      {panel(
        "recommendations",
        <RecommendationsTab
          view={recommendations}
          extras={extras}
          intlLocale={intlLocale}
          canWrite={canWrite}
          onBuy={(target) => setDialog({ kind: "trade", target })}
        />,
      )}
      {panel(
        "alerts",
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
          onShowPlan={() => chooseTab("recommendations")}
        />,
      )}
      {panel(
        "history",
        <>
          <HistoryTab
            history={history}
            transactions={transactions}
            intlLocale={intlLocale}
            canWrite={canWrite}
            onEdit={editRow}
          />
          {extras.tax ? <TaxCard tax={extras.tax} intlLocale={intlLocale} /> : null}
        </>,
      )}

      {disclaimerAcked ? <p className="text-caption text-ink-3">{t("disclaimer.short")}</p> : null}

      <HoldingSheet
        holdingKey={holdingKey}
        holdings={portfolio.holdings}
        home={home}
        intlLocale={intlLocale}
        canWrite={canWrite}
        canTransfer={activeBrokers.length >= 1}
        onClose={closeHolding}
        onBuy={(h) => openTrade("buy", h)}
        onSell={(h) => openTrade("sell", h)}
        onTransfer={(h) => setDialog({ kind: "transfer", holding: h })}
        onPrice={(h) => setDialog({ kind: "price", instrument: instrumentOf(h) })}
        onEditLot={editLot}
      />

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
        <Notice icon={<Info className="text-brand" />}>{t("notices.manualMode")}</Notice>
      ) : null}
      {refreshing ? (
        <p className="flex items-center gap-2 text-caption text-ink-3">
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          {t("notices.refreshing")}
        </p>
      ) : null}
      {issueText ? (
        <Notice tone="warning" icon={<TriangleAlert className="text-warn" />}>
          {t("notices.refreshIssues", { details: issueText })}
        </Notice>
      ) : null}
      {portfolio.problems.length > 0 ? (
        <Notice tone="error" icon={<TriangleAlert className="text-loss" />}>
          {t("notices.problems", { count: portfolio.problems.length })}
        </Notice>
      ) : null}
      {portfolio.unpricedCount > 0 ? (
        <Notice
          tone="warning"
          icon={<TriangleAlert className="text-warn" />}
          action={
            onPrice ? (
              <Button size="sm" variant="glass" onClick={onPrice}>
                <PenLine aria-hidden />
                {t("actions.price")}
              </Button>
            ) : undefined
          }
        >
          {t("notices.unpriced", { count: portfolio.unpricedCount })}
        </Notice>
      ) : null}
      {portfolio.staleFx ? (
        <Notice tone="warning" icon={<TriangleAlert className="text-warn" />}>
          {t("notices.staleFx", { currency: portfolio.homeCurrency })}
        </Notice>
      ) : null}
    </>
  );
}
