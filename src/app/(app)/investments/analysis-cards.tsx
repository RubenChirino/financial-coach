"use client";

import { ArrowRight, ExternalLink, GitCompareArrows, Newspaper } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { toneVar } from "@/components/charts/tone";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import type { BriefSource, PlanChange } from "@/lib/investments/last-run";
import type { FactValue } from "@/lib/investments/macro/lines";
import type { AnalysisData, RecommendationsView } from "@/lib/investments/recommendations";
import { BPS } from "@/lib/investments/types";
import { fmtDay, fmtNumber, fmtPct } from "./format";
import { Badge, useStatText } from "./rec-line-card";

/**
 * What the last run saw and did: the market as the AI read it, how complete
 * the data was, and what changed in the plan.
 */

// ---------------------------------------------------------------------------
// The market brief
// ---------------------------------------------------------------------------

const REGIME_TONE = { supportive: "success", mixed: "neutral", stressed: "warning" } as const;

type HeadlineSource = Extract<BriefSource, { kind: "headline" }>;
type DataSource = Exclude<BriefSource, HeadlineSource>;

const isHeadline = (s: BriefSource): s is HeadlineSource => s.kind === "headline";
const isData = (s: BriefSource): s is DataSource => s.kind !== "headline";

export function MarketBriefCard({
  brief,
  intlLocale,
}: {
  brief: NonNullable<RecommendationsView["brief"]>;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs.brief");
  const tz = useDisplayTimeZone();
  const { view, at } = brief;
  return (
    <section className="glass rounded-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-headline">
          <Newspaper className="h-4 w-4 text-brand" aria-hidden />
          {t("title")}
        </h2>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={REGIME_TONE[view.regime]}>{t(`regimes.${view.regime}`)}</Badge>
          {at !== null ? <Badge>{fmtDay(at, intlLocale, tz)}</Badge> : null}
        </div>
      </div>
      <ul className="mt-3 grid gap-3">
        {view.drivers.map((d) => (
          <li key={d.text} className="border-l-2 border-stroke pl-3">
            <p className="text-subhead leading-relaxed">{d.text}</p>
            <Sources sources={d.sources} intlLocale={intlLocale} />
          </li>
        ))}
      </ul>
      <p className="mt-3 text-caption leading-relaxed text-ink-3">{t("note")}</p>
    </section>
  );
}

function Sources({ sources, intlLocale }: { sources: BriefSource[]; intlLocale: string }) {
  const t = useTranslations("investments.ui.recs.brief");
  const tz = useDisplayTimeZone();
  const data = sources.filter(isData);
  const headlines = sources.filter(isHeadline);
  return (
    <>
      {data.length > 0 ? (
        <ul aria-label={t("data")} className="mt-1.5 flex flex-wrap gap-1.5">
          {data.map((s) => (
            <li key={s.id} className="rounded-chip bg-nest px-2 py-1 text-caption leading-tight">
              <DataText source={s} intlLocale={intlLocale} />
            </li>
          ))}
        </ul>
      ) : null}
      {headlines.length > 0 ? (
        <ul aria-label={t("headlines")} className="mt-1.5 grid gap-1">
          {headlines.map((s) => (
            <li key={s.id} className="text-caption leading-snug">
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
      ) : null}
    </>
  );
}

function DataText({ source: s, intlLocale }: { source: DataSource; intlLocale: string }) {
  const t = useTranslations("investments.ui.recs.brief");
  const tr = useTranslations("investments.ui.recs");
  const statText = useStatText(intlLocale);
  const chip = (label: string, value?: string | null) => (
    <>
      <span className="text-ink-3">{label}</span>
      {value ? <span className="font-medium tnum"> {value}</span> : null}
    </>
  );
  switch (s.kind) {
    case "market": {
      const key = `facts.${s.key}`;
      return chip(
        t.has(key) ? t(key) : t("facts.other"),
        s.value ? factText(s.value, intlLocale, t("points")) : null,
      );
    }
    case "stat":
      return chip(`${s.symbol} · ${tr(`stats.${s.stat.key}`)}`, statText(s.stat));
    case "score":
      return chip(t("score", { symbol: s.symbol }));
    case "assumption":
      return chip(t("assumption", { sleeve: tr(`sleeves.${s.sleeve}`) }));
  }
}

function factText(v: FactValue, locale: string, points: string): string {
  if (v.format === "number") return fmtNumber(v.value, locale, 2);
  if (v.format === "points") return `${fmtNumber(v.value, locale, 2)} ${points}`;
  return fmtPct(v.value, locale, v.format === "change");
}

// ---------------------------------------------------------------------------
// Data completeness and quota
// ---------------------------------------------------------------------------

/** A share of a whole: one hue on its own track, always with its numbers beside it. */
function Meter({ label, value, share }: { label: string; value: string; share: number }) {
  const pct = `${Math.min(100, Math.max(0, share * 100))}%`;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 text-caption">
        <span className="text-ink-3">{label}</span>
        <span className="shrink-0 font-medium tnum">{value}</span>
      </div>
      <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-nest">
        <div className="h-full rounded-full" style={{ width: pct, background: toneVar("hub") }} />
      </div>
    </div>
  );
}

/** How current the last run's prices were, and what it spent of the day's data calls. */
export function DataMeters({ data }: { data: AnalysisData }) {
  const t = useTranslations("investments.ui.recs.data");
  const { calls } = data;
  const available = calls ? calls.used + calls.left : 0;
  return (
    <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      <div className="min-w-0">
        <Meter
          label={t("prices")}
          value={t("of", { part: data.fresh, whole: data.total })}
          share={data.fresh / data.total}
        />
        {data.fresh < data.total ? (
          <p className="mt-1 text-caption leading-snug text-ink-3">
            {data.stale.length > 0
              ? t("stale", {
                  symbols: data.stale.slice(0, 6).join(", "),
                  more: Math.max(0, data.total - data.fresh - 6),
                })
              : t("staleUnnamed")}
          </p>
        ) : null}
      </div>
      {calls ? (
        <div className="min-w-0">
          <Meter
            label={t("calls")}
            value={t("of", { part: calls.used, whole: available })}
            share={available > 0 ? calls.used / available : 1}
          />
          <p className="mt-1 text-caption leading-snug text-ink-3">
            {t(available > 0 ? "callsHint" : "callsNone")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// What changed
// ---------------------------------------------------------------------------

const CASH = "CASH";

export function ChangeCard({ change, intlLocale }: { change: PlanChange; intlLocale: string }) {
  const t = useTranslations("investments.ui.recs.change");
  const { decision, reason, worth, lines } = change;
  // A first plan has nothing before it to compare with.
  const first = reason === "first";
  const shown = first ? [] : (lines ?? []);
  const points = (bps: number) => fmtPct(bps / BPS, intlLocale, false);
  let text: ReactNode;
  if (decision === "replace") text = t(reason ? `replaced.${reason}` : "replacedPlain");
  else if (worth) {
    text = t("keptCost", {
      gain: points(Math.max(0, worth.gainBps)),
      cost: points(worth.costBps),
    });
  } else if (lines?.length === 0) text = t("keptSame");
  else text = t("kept");
  return (
    <section className="glass rounded-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-subhead font-semibold">
          <GitCompareArrows className="h-4 w-4 text-brand" aria-hidden />
          {t("title")}
        </h3>
        <Badge tone={decision === "replace" ? "brand" : "neutral"}>
          {t(`decision.${decision}`)}
        </Badge>
      </div>
      <p className="mt-1.5 text-subhead leading-relaxed text-ink-2">{text}</p>
      {shown.length > 0 ? (
        <>
          <h4 className="mt-3 text-caption font-semibold text-ink-3">
            {t(decision === "replace" ? "moved" : "wouldMove")}
          </h4>
          <ul className="mt-1.5 grid gap-x-6 gap-y-1 text-subhead sm:grid-cols-2">
            {shown.map((l) => (
              <li key={l.symbol} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-mono">
                  {l.symbol === CASH ? t("cash") : l.symbol}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 tnum">
                  <span className="text-ink-3">{points(l.beforeBps)}</span>
                  <ArrowRight className="h-3 w-3 text-ink-3" aria-label={t("to")} />
                  <span className="font-medium">{points(l.afterBps)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
