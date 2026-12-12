"use client";

import {
  BellOff,
  ExternalLink,
  HandCoins,
  Loader2,
  RefreshCw,
  Scale,
  TrendingDown,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Bullet } from "@/components/charts/bullet";
import { useToast } from "@/components/toaster";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { formatAmount } from "@/lib/format";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { dismissAlertAction, runReviewAction } from "@/lib/investments/alert-actions";
import type { AlertFact, AlertView } from "@/lib/investments/alerts";
import type { BaseRate } from "@/lib/investments/base-rates";
import type { HoldingView } from "@/lib/investments/portfolio";
import { cn } from "@/lib/utils";
import type { DividendPrefill } from "./cash-dialog";
import { ActionButton, Notice, useErrorText } from "./fields";
import { fmtDay, fmtNumber, fmtPct, fmtPrice, fmtUnits } from "./format";
import { Badge, useStatText } from "./rec-line-card";

/**
 * The Alerts tab: what the monitor found in the holdings, why, the numbers
 * and headlines behind it, and what to do. Open alerts first (most severe on
 * top), then the last 90 days of dismissed, acted-on and resolved ones.
 */

interface Props {
  alerts: { open: AlertView[]; past: AlertView[] } | null;
  holdings: HoldingView[];
  home: string;
  intlLocale: string;
  canWrite: boolean;
  onSell: (holding: HoldingView, alertId: number) => void;
  onDividend: (prefill: DividendPrefill) => void;
  onShowPlan: () => void;
}

export function AlertsTab({
  alerts,
  holdings,
  home,
  intlLocale,
  canWrite,
  onSell,
  onDividend,
  onShowPlan,
}: Props) {
  const t = useTranslations("investments.ui.alerts");
  const tz = useDisplayTimeZone();
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const confirm = useConfirm();
  const [checking, setChecking] = useState(false);

  if (!alerts) {
    return (
      <Notice tone="error" icon={<BellOff className="text-loss" />}>
        {t("loadError")}
      </Notice>
    );
  }

  function check() {
    setChecking(true);
    startTransition(async () => {
      const res = await runReviewAction();
      setChecking(false);
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      const { raised, resolved, llm } = res.data;
      toast.success({
        title: t("checked", { raised, resolved }),
        description: llm === "used" || llm === "not_needed" ? undefined : t(`llm.${llm}`),
      });
      router.refresh();
    });
  }

  async function dismiss(alert: AlertView) {
    const ok = await confirm({
      title: t("dismissTitle"),
      description: t("dismissBody"),
      confirmLabel: t("dismiss"),
      cancelLabel: t("keep"),
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await dismissAlertAction(alert.id);
      if (!res.ok) {
        toast.error({ title: errorText(res.error) });
        return;
      }
      toast.success({ title: t("dismissed") });
      router.refresh();
    });
  }

  const holdingFor = (securityId: number | null) =>
    securityId === null
      ? undefined
      : [...holdings]
          .filter((h) => h.securityId === securityId && h.unitsE8 > 0)
          .sort((a, b) => b.unitsE8 - a.unitsE8)[0];

  return (
    <div className="grid gap-4">
      <section className="glass rounded-card flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-headline">{t("title")}</h3>
          <p className="mt-1 text-subhead leading-relaxed text-ink-2">{t("intro")}</p>
        </div>
        {canWrite ? (
          <ActionButton
            icon={checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            onClick={check}
            disabled={isPending}
          >
            {checking ? t("checking") : t("check")}
          </ActionButton>
        ) : null}
      </section>

      {alerts.open.length === 0 ? (
        <EmptyState className="glass rounded-card" Icon={BellOff} title={t("empty")} compact />
      ) : (
        alerts.open.map((a) => {
          const holding = holdingFor(a.securityId);
          return (
            <AlertCard
              key={a.id}
              alert={a}
              home={home}
              intlLocale={intlLocale}
              actions={
                canWrite ? (
                  <>
                    <ActionButton icon={<X />} onClick={() => void dismiss(a)} disabled={isPending}>
                      {t("dismiss")}
                    </ActionButton>
                    {a.kind === "exit" && holding ? (
                      <ActionButton
                        primary
                        icon={<TrendingDown />}
                        onClick={() => onSell(holding, a.id)}
                        disabled={isPending}
                      >
                        {t("recordSale")}
                      </ActionButton>
                    ) : null}
                    {a.kind === "dividend" ? (
                      <DividendButton alert={a} onDividend={onDividend} disabled={isPending} />
                    ) : null}
                    {a.kind === "rebalance" && a.securityId === null ? (
                      <ActionButton icon={<Scale />} onClick={onShowPlan}>
                        {t("seePlan")}
                      </ActionButton>
                    ) : null}
                  </>
                ) : null
              }
            />
          );
        })
      )}

      {alerts.past.length > 0 ? (
        <section className="glass rounded-card p-5">
          <h3 className="text-subhead font-semibold uppercase tracking-[0.08em] text-ink-3">
            {t("past")}
          </h3>
          <ul className="mt-2 divide-y divide-stroke">
            {alerts.past.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <div className="min-w-0 text-subhead">
                  {a.symbol ? <span className="font-mono font-semibold">{a.symbol}</span> : null}{" "}
                  <span className="text-ink-2">{titleOf(t, a)}</span>
                </div>
                <div className="flex items-center gap-2 text-caption text-ink-3">
                  <Badge tone={a.status === "acted" ? "success" : "neutral"}>
                    {t(`status.${a.status}`)}
                  </Badge>
                  {fmtDay(a.statusAt ?? a.updatedAt, intlLocale, tz)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

type T = ReturnType<typeof useTranslations<"investments.ui.alerts">>;

const isMarket = (a: AlertView) => a.facts.some((f) => f.code === "market_event");

/** The rules text key: drift and market events are portfolio-wide rebalance alerts. */
function rulesKey(a: AlertView): string {
  if (isMarket(a)) return "market";
  if (a.kind === "rebalance" && a.securityId === null) return "drift";
  return a.kind;
}

function titleOf(t: T, a: AlertView): string {
  if (a.kind === "exit") return t(`titles.exit_${a.action === "close" ? "close" : "consider"}`);
  return t(`titles.${rulesKey(a)}`);
}

function DividendButton({
  alert,
  onDividend,
  disabled,
}: {
  alert: AlertView;
  onDividend: (prefill: DividendPrefill) => void;
  disabled: boolean;
}) {
  const t = useTranslations("investments.ui.alerts");
  const fact = alert.facts.find((f) => f.code === "dividend");
  if (fact?.code !== "dividend") return null;
  return (
    <ActionButton
      primary
      icon={<HandCoins />}
      onClick={() =>
        onDividend({ alertId: alert.id, listingId: fact.listingId, grossCents: fact.grossCents })
      }
      disabled={disabled}
    >
      {t("recordDividend")}
    </ActionButton>
  );
}

export function AlertCard({
  alert: a,
  home,
  intlLocale,
  actions,
}: {
  alert: AlertView;
  home: string;
  intlLocale: string;
  actions: React.ReactNode;
}) {
  const t = useTranslations("investments.ui.alerts");
  const tz = useDisplayTimeZone();
  const ts = useTranslations("investments.ui.recs.stats");
  const statText = useStatText(intlLocale);
  const tone =
    a.severity === "critical" ? "danger" : a.severity === "warning" ? "warning" : "neutral";

  return (
    <article
      className={cn(
        "glass rounded-card p-4",
        a.severity === "critical" && "border border-loss/40",
        a.severity === "warning" && "border border-warn/40",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {a.symbol ? <span className="font-mono text-subhead font-semibold">{a.symbol}</span> : null}
        <Badge tone={tone}>{t(`severity.${a.severity}`)}</Badge>
        <Badge tone={a.origin === "ai" ? "brand" : "neutral"}>{t(`origin.${a.origin}`)}</Badge>
      </div>
      <h4 className="mt-1 text-callout font-medium leading-snug">
        {titleOf(t, a)}
        {a.name ? <span className="text-ink-2"> · {a.name}</span> : null}
      </h4>

      <p className="mt-2 text-subhead leading-relaxed text-ink-2">
        {a.rationale ?? t(`rules.${rulesKey(a)}`)}
      </p>

      {a.facts.length > 0 ? (
        <ul className="mt-2 grid gap-1 text-subhead leading-snug">
          {a.facts.map((f) => (
            <li key={factKey(f)} className="flex gap-2">
              <span aria-hidden className="text-ink-3">
                •
              </span>
              <span className="min-w-0 flex-1">
                <FactText fact={f} home={home} intlLocale={intlLocale} />
                {f.code === "drift" ? (
                  <Bullet
                    className="mt-1.5 max-w-xs"
                    value={f.currentBps / 10_000}
                    target={f.targetBps / 10_000}
                    max={Math.max(1, f.currentBps / 10_000)}
                    tone={f.off ? "warn" : "gain"}
                  />
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {a.counterpoint ? (
        <p className="mt-2 text-subhead leading-relaxed text-ink-2">
          <span className="font-medium text-ink-1">{t("counterpoint")}</span> {a.counterpoint}
        </p>
      ) : null}

      {a.baseRates.length > 0 ? (
        <div className="mt-3">
          <div className="text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">
            {t("baseRates.title")}
          </div>
          <ul className="mt-1 grid gap-1 text-subhead leading-snug">
            {a.baseRates.map((b) => (
              <li key={b.trigger}>
                <BaseRateText rate={b} intlLocale={intlLocale} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {a.stats.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {a.stats.map((s) => (
            <li key={s.key} className="rounded-chip bg-nest px-2 py-1 text-caption leading-none">
              <span className="text-ink-3">{ts(s.key)}</span>{" "}
              <span className="font-medium tnum">{statText(s)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {a.sources.length > 0 ? (
        <div className="mt-3">
          <div className="text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">
            {t("sources")}
          </div>
          <ul className="mt-1 grid gap-1">
            {a.sources.map((s) => (
              <li key={s.id} className="text-subhead leading-snug">
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-start gap-1 text-brand hover:underline"
                >
                  <span>{s.title}</span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                </a>
                <span className="text-ink-3">
                  {[s.publisher, s.publishedAt > 0 ? fmtDay(s.publishedAt, intlLocale, tz) : null]
                    .filter(Boolean)
                    .map((x) => ` · ${x}`)
                    .join("")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-3 flex flex-col gap-3 border-t border-stroke pt-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-caption text-ink-3">
          {a.updatedAt > a.createdAt + 60_000
            ? t("raisedUpdated", {
                raised: fmtDay(a.createdAt, intlLocale, tz),
                updated: fmtDay(a.updatedAt, intlLocale, tz),
              })
            : t("raised", { raised: fmtDay(a.createdAt, intlLocale, tz) })}
        </p>
        {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
      </div>
    </article>
  );
}

/** Facts are unique per alert by code, except drift lines (one per group). */
function factKey(f: AlertFact): string {
  if (f.code === "drift") return `drift:${f.group}`;
  if (f.code === "dividend") return `dividend:${f.exDate}`;
  return f.code;
}

function day(value: string | null, intlLocale: string): string | null {
  if (!value) return null;
  const ms = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(ms) ? fmtDay(ms, intlLocale, "UTC") : null;
}

function FactText({
  fact: f,
  home,
  intlLocale,
}: {
  fact: AlertFact;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.alerts.facts");
  const pct = (v: number, signed = true) => fmtPct(v, intlLocale, signed);
  switch (f.code) {
    case "drift":
      return (
        <span className={cn(f.off && "font-medium")}>
          {t("drift", {
            group: t(`groups.${f.group}`),
            current: pct(f.currentBps / 10_000, false),
            target: pct(f.targetBps / 10_000, false),
          })}
        </span>
      );
    case "market_event": {
      const parts = [
        ...(f.reasons.includes("vix_high") && f.vix !== null
          ? [t("marketVix", { value: fmtNumber(f.vix, intlLocale, 1) })]
          : []),
        ...(f.reasons.includes("bench_fall") && f.benchM1 !== null
          ? [t("marketBench", { symbol: f.benchSymbol ?? "", value: pct(f.benchM1) })]
          : []),
      ];
      return <span className="font-medium">{parts.join(" ")}</span>;
    }
    case "new_money":
      return (
        <>
          {f.groups.length > 0
            ? t("newMoney", { groups: f.groups.map((g) => t(`groups.${g}`)).join(", ") })
            : t("newMoneyNone")}
        </>
      );
    case "dividend":
      return (
        <>
          {t("dividend", {
            exDate: day(f.exDate, intlLocale) ?? f.exDate,
            amount: fmtPrice(f.amountPerUnit, f.currency, intlLocale),
            units: fmtUnits(f.unitsE8, intlLocale),
          })}
          {f.grossCents !== null
            ? ` ${t("dividendGross", { gross: formatAmount(f.grossCents, home, intlLocale) })}`
            : null}
        </>
      );
    default: {
      const since = day(f.since, intlLocale);
      const values: Record<string, string | number> = {
        value: pct(f.value),
        threshold: pct(f.threshold),
      };
      if (f.code === "vol_spike") {
        values.value = fmtNumber(f.value, intlLocale, 1);
        values.threshold = fmtNumber(f.threshold, intlLocale, 1);
      } else if (f.code === "big_move") {
        values.threshold = fmtNumber(Math.abs(f.threshold), intlLocale, 1);
      } else if (f.code === "news_risk" || f.code === "stale") {
        values.value = f.value;
        values.threshold = f.threshold;
      } else if (f.code === "take_profit") {
        values.value = pct(f.value, false);
        values.threshold = pct(f.threshold, false);
      }
      return (
        <>
          {t(f.code, values)}
          {since && f.code !== "stale" ? ` ${t("since", { day: since })}` : null}
        </>
      );
    }
  }
}

function BaseRateText({ rate: b, intlLocale }: { rate: BaseRate; intlLocale: string }) {
  const t = useTranslations("investments.ui.alerts.baseRates");
  const tt = useTranslations("investments.ui.alerts.triggers");
  const pct = (v: number) => fmtPct(v, intlLocale, true);
  if (b.events === 0) return <>{t("none", { trigger: tt(b.trigger) })}</>;
  const parts = [
    t("events", { trigger: tt(b.trigger), count: b.events }),
    ...(b.m3 !== null ? [t("m3", { value: pct(b.m3) })] : []),
    ...(b.m6 !== null ? [t("m6", { value: pct(b.m6) })] : []),
    ...(b.m12 !== null ? [t("m12", { value: pct(b.m12) })] : []),
    ...(b.events12 > 0 ? [t("up12", { up: b.up12, count: b.events12 })] : []),
  ];
  return <>{parts.join(" · ")}</>;
}
