"use client";

import { Info, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useState, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { grantCloudLlmConsentAction } from "@/lib/advisor/actions";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import type { Calibration } from "@/lib/investments/analysis/calibration";
import {
  analysisStatusAction,
  dismissRecommendationAction,
  previewOrdersAction,
  runAnalysisAction,
  setPreferredTierAction,
  type TierPreview,
} from "@/lib/investments/recommend-actions";
import type {
  AnalysisData,
  AnalysisSummary,
  AnalysisUsage,
  RecLine,
  RecommendationsView,
  TierView,
} from "@/lib/investments/recommendations";
import { equityRest, TIER_SPECS } from "@/lib/investments/tiers";
import { BPS, SLEEVES, TIERS, type Tier, UNITS_SCALE } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { MemoryCard, ProposalsCard, TrackRecordCard } from "./advisor-cards";
import { ChangeCard, DataMeters, MarketBriefCard } from "./analysis-cards";
import { Notice, useErrorText } from "./fields";
import { fmtDateTime, fmtPct } from "./format";
import { Badge, RecLineCard } from "./rec-line-card";
import { CompositionCard, OrdersCard, ProjectionCard, SLEEVE_COLOR } from "./rec-plan";
import { SizingCard, SizingSettingsDialog } from "./sizing-card";
import type { AdvisorExtras, TradeTarget } from "./view-types";

/**
 * The Recommendations tab: run an analysis, pick a tier, see how much to
 * invest, the plan's mix, today's orders and each recommended instrument.
 */

const POLL_MS = 2_000;
const TIER_PANEL_ID = "inv-tier-panel";

type Step = NonNullable<AnalysisSummary["step"]>;
type StatusResult = Awaited<ReturnType<typeof analysisStatusAction>>;

interface Props {
  /** Null when the read model failed to load. */
  view: RecommendationsView | null;
  extras: AdvisorExtras;
  intlLocale: string;
  canWrite: boolean;
  onBuy: (target: TradeTarget) => void;
}

export function RecommendationsTab({ view, ...rest }: Props) {
  const t = useTranslations("investments.ui.recs");
  if (!view) {
    return (
      <Notice tone="error" icon={<TriangleAlert className="text-loss" />}>
        {t("loadError")}
      </Notice>
    );
  }
  return <Recommendations view={view} {...rest} />;
}

function Recommendations({
  view,
  extras,
  intlLocale,
  canWrite,
  onBuy,
}: Props & { view: RecommendationsView }) {
  const [selected, setSelected] = useState<Tier>(view.tierChoice.tier);
  const [sizingOpen, setSizingOpen] = useState(false);
  const tier = view.tiers.find((x) => x.tier === selected) ?? view.tiers[0];

  return (
    <div className="grid grid-cols-1 gap-4">
      <AnalysisBar view={view} intlLocale={intlLocale} canWrite={canWrite} />
      {view.brief ? <MarketBriefCard brief={view.brief} intlLocale={intlLocale} /> : null}
      <TierPicker view={view} selected={selected} onSelect={setSelected} canWrite={canWrite} />
      <SizingCard
        sizing={view.sizing}
        holdingsValueCents={view.holdingsValueCents}
        home={view.home}
        intlLocale={intlLocale}
        canWrite={canWrite}
        onAdjust={() => setSizingOpen(true)}
      />
      {tier ? (
        <TierPanel
          key={`${tier.tier}:${tier.analysisId ?? "preview"}`}
          tier={tier}
          home={view.home}
          intlLocale={intlLocale}
          canWrite={canWrite}
          onBuy={onBuy}
        />
      ) : null}
      {extras.proposals ? (
        <ProposalsCard proposals={extras.proposals} canWrite={canWrite} intlLocale={intlLocale} />
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {extras.track ? (
          <TrackRecordCard
            track={extras.track.tiers.find((x) => x.tier === selected) ?? null}
            holdings={extras.track.holdings}
            calibration={calibrationToShow(view, extras.track.calibration)}
            intlLocale={intlLocale}
          />
        ) : null}
        {extras.memory ? (
          <MemoryCard events={extras.memory} tier={selected} intlLocale={intlLocale} />
        ) : null}
      </div>
      <Notes view={view} />
      <SizingSettingsDialog
        open={sizingOpen}
        onClose={() => setSizingOpen(false)}
        settings={view.settings}
        home={view.home}
        intlLocale={intlLocale}
      />
    </div>
  );
}

/** The AI's record says something only to someone whose runs ask for its opinion. */
function calibrationToShow(view: RecommendationsView, c: Calibration | null): Calibration | null {
  return view.brief || c?.horizons.some((h) => h.views > 0) ? c : null;
}

// ---------------------------------------------------------------------------
// Analysis: status, run, consent
// ---------------------------------------------------------------------------

/** What the last run's model calls used, and roughly cost. Nothing for a local model: it's free. */
function UsageLine({ usage, intlLocale }: { usage: AnalysisUsage | null; intlLocale: string }) {
  const t = useTranslations("investments.ui.recs.analysis");
  if (!usage || usage.costUsd === 0) return null;
  const tokens = new Intl.NumberFormat(intlLocale, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(usage.tokens);
  const { calls } = usage;
  return (
    <p className="mt-0.5 text-caption leading-snug text-ink-3">
      {usage.costUsd === null
        ? t("usage", { calls, tokens })
        : t("usageCost", {
            calls,
            tokens,
            cost: new Intl.NumberFormat(intlLocale, { style: "currency", currency: "USD" }).format(
              usage.costUsd,
            ),
          })}
    </p>
  );
}

function LastRunData({ data }: { data: AnalysisData | null }) {
  if (!data || data.total <= 0) return null;
  return (
    <div className="border-t border-stroke pt-3 sm:col-span-2">
      <DataMeters data={data} />
    </div>
  );
}

function AnalysisBar({
  view,
  intlLocale,
  canWrite,
}: {
  view: RecommendationsView;
  intlLocale: string;
  canWrite: boolean;
}) {
  const t = useTranslations("investments.ui.recs.analysis");
  const tz = useDisplayTimeZone();
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const last = view.lastAnalysis;
  const [runId, setRunId] = useState<number | null>(null);
  // The run this page last saw finish: the server props may still say
  // "running" until the refresh lands, and must not restart the polling.
  const [settled, setSettled] = useState<number | null>(null);
  const [step, setStep] = useState<Step | null>(last?.step ?? null);
  const [starting, setStarting] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [granting, setGranting] = useState(false);
  const [consented, setConsented] = useState(false);

  // Follow a run started here, or one already going when the page loaded.
  const lastRunning = last?.status === "running" ? last.id : null;
  const pollId = runId ?? (lastRunning !== null && lastRunning !== settled ? lastRunning : null);
  const running = pollId !== null;
  // What the last run used and how current its data was, hidden while another one goes.
  const finished = running ? null : last;

  const onStatus = useEffectEvent((id: number, res: StatusResult | null): boolean => {
    if (res === null || (res.ok && res.data.status === "running")) {
      if (res?.ok) setStep(res.data.step);
      return false;
    }
    setSettled(id);
    setRunId(null);
    setStep(null);
    if (!res.ok) toast.error({ title: errorText(res.error) });
    else if (res.data.status === "ok") toast.success({ title: t("done") });
    else if (res.data.status === "skipped") {
      toast.info({ title: t("doneSkipped"), description: skipText(t, res.data.skipReason) });
    } else toast.error({ title: t("doneFailed") });
    router.refresh();
    return true;
  });

  useEffect(() => {
    if (pollId === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      // A dropped request (null) is retried on the next tick.
      const res = await analysisStatusAction(pollId).catch(() => null);
      if (stopped || onStatus(pollId, res)) return;
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pollId]);

  async function start(useLlm: boolean) {
    setStarting(true);
    try {
      const res = await runAnalysisAction({ useLlm });
      if (!res.ok) {
        if (res.error === "cloudConsentRequired") setConsentOpen(true);
        else toast.error({ title: errorText(res.error) });
        return;
      }
      setStep("market_data");
      setRunId(res.data.analysisId);
    } catch {
      toast.error({ title: errorText("unknown") });
    } finally {
      setStarting(false);
    }
  }

  function run() {
    if (view.llm.consentNeeded && !consented) {
      setConsentOpen(true);
      return;
    }
    void start(true);
  }

  async function allowAndRun() {
    setGranting(true);
    try {
      const { provider, model } = view.llm;
      const res = await grantCloudLlmConsentAction({ provider, model });
      if (!res.ok) {
        toast.error({ title: errorText(res.error ?? "unknown") });
        // Another model by now: show the current one before asking again.
        if (res.error === "providerChanged") {
          setConsentOpen(false);
          router.refresh();
        }
        return;
      }
      setConsented(true);
      setConsentOpen(false);
      await start(true);
    } catch {
      toast.error({ title: errorText("unknown") });
    } finally {
      setGranting(false);
    }
  }

  function runWithoutModel() {
    setConsentOpen(false);
    void start(false);
  }

  const modelLine = view.llm.isLocal
    ? t("modelLocal", { model: view.llm.model })
    : t("modelCloud", { model: view.llm.model, provider: view.llm.provider });

  return (
    <section className="glass rounded-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0">
          <p className="text-subhead font-medium leading-snug">
            {running
              ? step
                ? t(`steps.${step}`)
                : t("running")
              : statusText(t, last, intlLocale, tz)}
          </p>
          <p className="mt-0.5 text-caption leading-snug text-ink-3">
            {running ? t("runningHint") : modelLine}
          </p>
          <UsageLine usage={finished?.usage ?? null} intlLocale={intlLocale} />
        </div>
      </div>
      {canWrite ? (
        <Button type="button" onClick={run} disabled={running || starting} className="shrink-0">
          {starting ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {last ? t("runAgain") : t("run")}
        </Button>
      ) : null}
      <LastRunData data={finished?.data ?? null} />

      <Dialog
        open={consentOpen}
        onOpenChange={(open) => {
          if (!open && !granting) setConsentOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("consent.title", { provider: view.llm.provider })}</DialogTitle>
            <DialogDescription className="whitespace-pre-line">
              {t("consent.body", { provider: view.llm.provider, model: view.llm.model })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConsentOpen(false)}
              disabled={granting}
            >
              {t("consent.cancel")}
            </Button>
            <Button type="button" variant="outline" onClick={runWithoutModel} disabled={granting}>
              {t("consent.withoutModel")}
            </Button>
            <Button type="button" onClick={allowAndRun} disabled={granting} aria-busy={granting}>
              {granting ? <Loader2 className="animate-spin" /> : null}
              {t("consent.accept")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

type AnalysisT = ReturnType<typeof useTranslations<"investments.ui.recs.analysis">>;

function skipText(t: AnalysisT, reason: string | null): string {
  const key = `skipReasons.${reason}`;
  return reason && t.has(key) ? t(key) : t("skipReasons.other");
}

function statusText(
  t: AnalysisT,
  last: AnalysisSummary | null,
  intlLocale: string,
  tz: string,
): string {
  if (!last) return t("none");
  const at = last.finishedAt ?? last.startedAt;
  const when = at ? fmtDateTime(at, intlLocale, tz) : "—";
  if (last.status === "ok") {
    return last.model ? t("ok", { when, model: last.model }) : t("okRules", { when });
  }
  if (last.status === "skipped")
    return t("skipped", { when, reason: skipText(t, last.skipReason) });
  return last.skipReason === "timed_out" ? t("timedOut", { when }) : t("failed", { when });
}

// ---------------------------------------------------------------------------
// Tier picker
// ---------------------------------------------------------------------------

function TierPicker({
  view,
  selected,
  onSelect,
  canWrite,
}: {
  view: RecommendationsView;
  selected: Tier;
  onSelect: (tier: Tier) => void;
  canWrite: boolean;
}) {
  const t = useTranslations("investments.ui.recs");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const choice = view.tierChoice;
  const tierName = (tier: Tier) => t(`tiers.${tier}`);

  function prefer(tier: Tier | null) {
    startTransition(async () => {
      const res = await setPreferredTierAction(tier);
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      router.refresh();
    });
  }

  let explain: string;
  if (choice.source === "profile") {
    explain = choice.cappedBy
      ? t(`choice.capped.${choice.cappedBy}`, { tier: tierName(choice.tier) })
      : t("choice.profile", { tier: tierName(choice.tier) });
  } else if (choice.source === "preference") {
    explain =
      choice.suggested && choice.suggested !== choice.tier
        ? t("choice.preferenceVs", {
            tier: tierName(choice.tier),
            suggested: tierName(choice.suggested),
          })
        : t("choice.preference", { tier: tierName(choice.tier) });
  } else {
    explain = t("choice.default", { tier: tierName(choice.tier) });
  }

  return (
    <section className="grid grid-cols-1 gap-2">
      <div
        role="tablist"
        aria-label={t("tiersLabel")}
        className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0"
      >
        {TIERS.map((tier, level) => {
          const spec = TIER_SPECS[tier];
          const active = selected === tier;
          return (
            <button
              key={tier}
              type="button"
              role="tab"
              id={`inv-tier-tab-${tier}`}
              aria-selected={active}
              aria-controls={active ? TIER_PANEL_ID : undefined}
              onClick={() => onSelect(tier)}
              className={cn(
                "glass w-[78%] shrink-0 snap-center rounded-card px-4 py-3 text-left transition-shadow sm:w-auto",
                active ? "ring-2 ring-brand" : "hover:ring-1 hover:ring-stroke-strong",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-headline">{tierName(tier)}</span>
                {choice.tier === tier ? <Badge tone="brand">{t("yourTier")}</Badge> : null}
              </span>
              <RiskMeter
                level={level + 1}
                label={t("risk", { level: level + 1, of: TIERS.length })}
              />
              <span className="mt-1 block text-caption text-ink-3">
                {t("tierShape", {
                  split: equityRest(spec),
                  min: spec.horizonYears.min,
                  max: spec.horizonYears.max,
                })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-subhead text-ink-2">
        <span>{explain}</span>
        {view.hasProfile ? null : (
          <Link href="/opportunities" className="font-medium text-brand hover:underline">
            {t("choice.fillProfile")}
          </Link>
        )}
        {canWrite && choice.source === "preference" ? (
          <button
            type="button"
            onClick={() => prefer(null)}
            disabled={isPending}
            className="font-medium text-brand hover:underline disabled:opacity-60"
          >
            {view.hasProfile ? t("choice.useProfile") : t("choice.useDefault")}
          </button>
        ) : null}
        {canWrite && selected !== choice.tier ? (
          <button
            type="button"
            onClick={() => prefer(selected)}
            disabled={isPending}
            className="font-medium text-brand hover:underline disabled:opacity-60"
          >
            {t("choice.makeMine", { tier: tierName(selected) })}
          </button>
        ) : null}
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      </div>
    </section>
  );
}

/** How much risk a tier takes, as filled bars out of three. */
function RiskMeter({ level, label }: { level: number; label: string }) {
  return (
    <span className="mt-2 flex items-center gap-2">
      <span aria-hidden className="flex gap-1">
        {TIERS.map((tier, i) => (
          <span
            key={tier}
            className={cn(
              "h-1.5 w-6 rounded-full",
              i < level ? (level === 3 ? "bg-warn" : "bg-hub-accent") : "bg-glass-3",
            )}
          />
        ))}
      </span>
      <span className="text-caption text-ink-2">{label}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// One tier's plan
// ---------------------------------------------------------------------------

type RecsT = ReturnType<typeof useTranslations<"investments.ui.recs">>;

/** Where the plan comes from, and what the AI model had to do with it. */
function planNote(t: RecsT, tier: TierView): string {
  if (tier.source === "preview") return t("plan.previewNote");
  if (tier.aiRole) return t(`plan.aiNote.${tier.aiRole}`);
  return t(`plan.originNote.${tier.origin === "quant" ? "quant" : "baseline"}`);
}

function TierPanel({
  tier,
  home,
  intlLocale,
  canWrite,
  onBuy,
}: {
  tier: TierView;
  home: string;
  intlLocale: string;
  canWrite: boolean;
  onBuy: (target: TradeTarget) => void;
}) {
  const t = useTranslations("investments.ui.recs");
  const tz = useDisplayTimeZone();
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [preview, setPreview] = useState<{ base: TierView; data: TierPreview } | null>(null);
  const [previewing, startPreview] = useTransition();
  const [busy, startBusy] = useTransition();
  // A refresh (a trade recorded, an analysis finished) brings new tier data;
  // an amount previewed against the old data would show stale holdings.
  const custom = preview?.base === tier ? preview.data : null;
  const orders = custom?.orders ?? tier.orders;
  const projection = custom?.projection ?? tier.projection;
  const orderOf = new Map(orders.lines.map((o) => [o.listingId, o]));
  const tierName = t(`tiers.${tier.tier}`);

  function previewAmount(amountCents: number) {
    const base = tier;
    startPreview(async () => {
      const res = await previewOrdersAction({ tier: base.tier, amountCents });
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      setPreview({ base, data: res.data });
    });
  }

  function buy(line: RecLine) {
    const order = line.inPlan ? orderOf.get(line.listingId) : undefined;
    const units = order && order.orderUnitsE8 > 0 ? order.orderUnitsE8 / UNITS_SCALE : undefined;
    const amountCents =
      units === undefined && order && order.orderCents > 0 ? order.orderCents : undefined;
    onBuy({
      side: "buy",
      instrument: {
        listingId: line.listingId,
        symbol: line.symbol,
        name: line.name,
        currency: line.quoteCurrency,
      },
      fromRecommendation: line.id === null ? undefined : { id: line.id },
      prefill:
        units !== undefined || amountCents !== undefined ? { units, amountCents } : undefined,
    });
  }

  async function dismiss(line: RecLine) {
    const id = line.id;
    if (id === null) return;
    const ok = await confirm({
      title: t("line.dismissTitle", { symbol: line.symbol }),
      description: t("line.dismissBody"),
      confirmLabel: t("line.dismiss"),
      cancelLabel: t("line.keep"),
      danger: true,
    });
    if (!ok) return;
    startBusy(async () => {
      const res = await dismissRecommendationAction(id);
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      toast.success({ title: t("line.dismissed", { symbol: line.symbol }) });
      router.refresh();
    });
  }

  const groups = SLEEVES.flatMap((sleeve) => {
    const lines = tier.lines.filter((l) => l.sleeve === sleeve);
    return lines.length > 0 ? [{ sleeve, lines }] : [];
  });

  return (
    <section
      id={TIER_PANEL_ID}
      role="tabpanel"
      aria-labelledby={`inv-tier-tab-${tier.tier}`}
      className="grid grid-cols-1 gap-4"
    >
      <div className="glass rounded-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-headline">{t("plan.title", { tier: tierName })}</h2>
          <div className="flex flex-wrap gap-1.5">
            {tier.source === "preview" || tier.savedAt === null ? (
              <Badge>{t("plan.preview")}</Badge>
            ) : (
              <Badge>{t("plan.saved", { when: fmtDateTime(tier.savedAt, intlLocale, tz) })}</Badge>
            )}
            <Badge tone={tier.origin === "llm" ? "brand" : "neutral"}>
              {t(`plan.origin.${tier.aiRole === "words" ? "llmWords" : tier.origin}`)}
            </Badge>
          </div>
        </div>
        <p className="mt-1 text-subhead leading-snug text-ink-3">{planNote(t, tier)}</p>
        {tier.summary ? <p className="mt-3 text-subhead leading-relaxed">{tier.summary}</p> : null}
        {tier.continuity ? (
          <p className="mt-2 text-subhead leading-relaxed text-ink-2">
            <span className="font-semibold">{t("plan.continuity")}</span> {tier.continuity}
          </p>
        ) : null}
        {tier.modelNote || tier.missing.length > 0 || tier.lines.length === 0 ? (
          <div className="mt-3 grid gap-2">
            {tier.modelNote ? (
              <Notice tone="warning" icon={<TriangleAlert className="text-warn" />}>
                {t(`plan.modelNote.${tier.modelNote}`)}
              </Notice>
            ) : null}
            {tier.missing.length > 0 ? (
              <Notice tone="warning" icon={<TriangleAlert className="text-warn" />}>
                {t("plan.missing", {
                  sleeves: tier.missing.map((s) => t(`sleeves.${s}`)).join(", "),
                })}
              </Notice>
            ) : null}
            {tier.lines.length === 0 ? (
              <Notice icon={<Info className="text-brand" />}>{t("plan.empty")}</Notice>
            ) : null}
          </div>
        ) : null}
      </div>

      {tier.change ? <ChangeCard change={tier.change} intlLocale={intlLocale} /> : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CompositionCard weights={tier.weights} intlLocale={intlLocale} />
        <ProjectionCard projection={projection} home={home} intlLocale={intlLocale} />
      </div>

      <OrdersCard
        orders={orders}
        lines={tier.lines}
        home={home}
        intlLocale={intlLocale}
        custom={custom !== null}
        pending={previewing}
        onPreview={previewAmount}
        onReset={() => setPreview(null)}
      />

      {groups.map(({ sleeve, lines }) => (
        <div key={sleeve} className="grid grid-cols-1 gap-2">
          <h3 className="flex items-center gap-2 text-caption font-semibold uppercase tracking-[0.08em] text-ink-3">
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: SLEEVE_COLOR[sleeve] }}
            />
            {t(`sleeves.${sleeve}`)} ·{" "}
            {fmtPct(lines.reduce((sum, l) => sum + l.weightBps, 0) / BPS, intlLocale, false)}
          </h3>
          <div className="grid grid-cols-1 gap-3">
            {lines.map((line) => (
              <RecLineCard
                key={line.id ?? `p-${line.listingId}`}
                line={line}
                order={line.inPlan ? (orderOf.get(line.listingId) ?? null) : null}
                newMoneyCents={orders.newMoneyCents}
                home={home}
                intlLocale={intlLocale}
                canWrite={canWrite}
                busy={busy}
                onBuy={buy}
                onDismiss={dismiss}
              />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

function Notes({ view }: { view: RecommendationsView }) {
  const t = useTranslations("investments.ui.recs.notes");
  return (
    <section className="glass rounded-card p-4">
      <h3 className="text-subhead font-semibold">{t("title")}</h3>
      <ul className="mt-2 grid list-disc gap-1.5 pl-4 text-subhead leading-relaxed text-ink-2">
        <li>{t("recomputed")}</li>
        <li>{t("baseline")}</li>
        {view.jurisdiction === "ES" ? (
          <>
            <li>{t("traspasos")}</li>
            <li>{t("accumulating")}</li>
          </>
        ) : null}
      </ul>
    </section>
  );
}
