"use client";

import { Check, History, LineChart, Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { MultiLine } from "@/components/charts/multi-line";
import { type Tone, toneVar } from "@/components/charts/tone";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { type Calibration, MIN_VIEWS } from "@/lib/investments/analysis/calibration";
import { type MemoryEvent, memoryForDisplay } from "@/lib/investments/memory-digest";
import type { ProposalView } from "@/lib/investments/proposals";
import { confirmProposalAction, rejectProposalAction } from "@/lib/investments/recommend-actions";
import type { Attribution, TierTrack, TrackSeries } from "@/lib/investments/track-record-data";
import type { Tier } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { FormError, useErrorText } from "./fields";
import { fmtDay, fmtPct, pnlColor } from "./format";
import { Badge } from "./rec-line-card";

/**
 * What the advisor remembers and how it has done: the track record of the
 * selected tier, the memory of recent decisions, and instruments the model
 * proposed that wait for a check.
 */

const dayMs = (day: string) => Date.parse(`${day}T12:00:00Z`);
const fmtIsoDay = (day: string, locale: string) => fmtDay(dayMs(day), locale, "UTC");

// ---------------------------------------------------------------------------
// Track record
// ---------------------------------------------------------------------------

const LINE_TONES = {
  recommended: "hub",
  baseline: "ink",
  holdings: 3,
} as const satisfies Record<string, Tone>;

function Stat({
  label,
  value,
  color,
  sub,
}: {
  label: string;
  value: string;
  color?: string;
  sub?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">
        {color ? (
          <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
        ) : null}
        {label}
      </div>
      <div className="mt-0.5 text-headline font-bold tnum">{value}</div>
      {sub ? <div className="text-caption text-ink-3">{sub}</div> : null}
    </div>
  );
}

/** The returns side by side, and how they got there. */
function TrackFigures({
  track,
  holdings,
  intlLocale,
}: {
  track: TierTrack | null;
  holdings: TrackSeries | null;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.track");
  const pct = (v: number) => fmtPct(v, intlLocale, true);
  const rec = track?.recommended ?? null;
  const base = track?.baseline ?? null;
  const lines = [
    ...(rec ? [{ key: "recommended" as const, s: rec }] : []),
    ...(base ? [{ key: "baseline" as const, s: base }] : []),
    ...(holdings ? [{ key: "holdings" as const, s: holdings }] : []),
  ];
  return (
    <>
      {/* The card sits in a half-width column, so two stats per row. */}
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        <Stat
          label={t("recommended")}
          value={rec ? pct(rec.twr) : "—"}
          color={toneVar(LINE_TONES.recommended)}
        />
        <Stat
          label={t("baseline")}
          value={base ? pct(base.twr) : "—"}
          color={toneVar(LINE_TONES.baseline)}
          sub={t("baselineSub")}
        />
        <Stat
          label={t("excess")}
          value={track?.excess != null ? pct(track.excess) : "—"}
          sub={t("excessSub")}
        />
        <Stat
          label={t("holdings")}
          value={holdings ? pct(holdings.twr) : "—"}
          color={toneVar(LINE_TONES.holdings)}
          sub={
            track?.holdingsExcess != null
              ? t("holdingsVs", { value: pct(track.holdingsExcess) })
              : undefined
          }
        />
      </div>
      <ChartFrame
        title={t("chartLabel")}
        table={{
          columns: [t("line"), t("from"), t("return")],
          rows: lines.map(({ key, s }) => ({
            key,
            cells: [t(key), fmtIsoDay(s.startDay, intlLocale), pct(s.twr)],
          })),
        }}
      >
        <MultiLine
          className="mt-4"
          height={96}
          reference={1}
          series={lines.map(({ key, s }) => ({
            key,
            label: t(key),
            tone: LINE_TONES[key],
            dashed: key === "baseline",
            points: s.points.map((p) => ({ x: dayMs(p.day), y: p.value })),
          }))}
        />
      </ChartFrame>
    </>
  );
}

export function TrackRecordCard({
  track,
  holdings,
  calibration,
  intlLocale,
}: {
  track: TierTrack | null;
  holdings: TrackSeries | null;
  calibration: Calibration | null;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.track");
  const tr = useTranslations("investments.ui.recs");
  const pct = (v: number) => fmtPct(v, intlLocale, true);
  const rec = track?.recommended ?? null;
  const base = track?.baseline ?? null;
  return (
    <section className="glass rounded-card min-w-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-headline">
          <LineChart className="h-4 w-4 text-brand" aria-hidden />
          {t("title")}
        </h3>
        {rec ? <Badge>{t("since", { day: fmtIsoDay(rec.startDay, intlLocale) })}</Badge> : null}
      </div>
      {!rec && !base ? (
        <p className="mt-2 text-subhead text-ink-2">{t("empty")}</p>
      ) : (
        <TrackFigures track={track} holdings={holdings} intlLocale={intlLocale} />
      )}
      {track?.attribution ? (
        <AttributionList attribution={track.attribution} intlLocale={intlLocale} />
      ) : null}
      {calibration ? <CalibrationNote calibration={calibration} intlLocale={intlLocale} /> : null}
      {track && track.lines.length > 0 ? (
        <div className="mt-4">
          <h4 className="text-caption font-semibold uppercase tracking-[0.08em] text-ink-3">
            {t("sinceRec")}
          </h4>
          <ul className="mt-1.5 grid gap-1 text-subhead">
            {track.lines.map((l) => (
              <li
                key={l.recommendationId}
                className="flex min-w-0 items-baseline justify-between gap-3"
              >
                <span className="min-w-0 truncate">
                  <span className="font-mono font-semibold">{l.symbol}</span>{" "}
                  <span className="text-ink-3">
                    {tr(`sleeves.${l.sleeve}`)}
                    {/* The status before the day, so truncation cuts the day. */}
                    {l.status === "dismissed" || l.status === "superseded"
                      ? ` · ${t(`status.${l.status}`)}`
                      : ""}
                    {` · ${fmtIsoDay(l.day, intlLocale)}`}
                  </span>
                </span>
                <span className="shrink-0 tnum" style={{ color: pnlColor(l.returnSince) }}>
                  {l.returnSince !== null ? pct(l.returnSince) : t("noBarYet")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-3 text-caption leading-relaxed text-ink-3">{t("method")}</p>
    </section>
  );
}

/** Where the result came from: the rules, the optimizer, the AI, and not changing the plan. */
function AttributionList({
  attribution: a,
  intlLocale,
}: {
  attribution: Attribution;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.track.attribution");
  const rows = [
    { key: "baseline", value: a.baseline },
    { key: "optimizer", value: a.optimizer },
    { key: "ai", value: a.ai },
    { key: "patience", value: a.patience },
  ] as const;
  return (
    <div className="mt-4">
      <h4 className="text-caption font-semibold uppercase tracking-[0.08em] text-ink-3">
        {t("title")}
      </h4>
      <dl className="mt-1.5 grid gap-1 text-subhead">
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0 text-ink-2">{t(r.key)}</dt>
            <dd className="shrink-0 tnum" style={{ color: pnlColor(r.value) }}>
              {fmtPct(r.value, intlLocale, true)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-caption leading-snug text-ink-3">
        {t("note", { day: fmtIsoDay(a.startDay, intlLocale) })}
      </p>
    </div>
  );
}

/** How often the AI was right, and what that does to its weight. */
function CalibrationNote({
  calibration: c,
  intlLocale,
}: {
  calibration: Calibration;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.track.calibration");
  const judged = c.horizons.filter((h) => h.views > 0);
  const whole = new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 0 });
  return (
    <div className="mt-4">
      <h4 className="text-caption font-semibold uppercase tracking-[0.08em] text-ink-3">
        {t("title")}
      </h4>
      {judged.length > 0 ? (
        <ul className="mt-1.5 grid gap-1 text-subhead text-ink-2">
          {judged.map((h) => (
            <li key={h.months}>
              {t("horizon", { months: h.months, hits: h.hits, views: h.views })}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-1 text-caption leading-snug text-ink-3">
        {c.measured
          ? t("measured", { factor: whole.format(c.factor) })
          : t("waiting", { min: MIN_VIEWS })}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export function MemoryCard({
  events,
  tier,
  intlLocale,
}: {
  events: MemoryEvent[];
  tier: Tier;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.memory");
  const tz = useDisplayTimeZone();
  const tt = useTranslations("investments.ui.alerts.triggers");
  const shown = memoryForDisplay(events, tier, 20);
  const detail = (e: MemoryEvent): string => {
    if (!e.detail) return "";
    if (e.kind === "plan_changed")
      return t.has(`reasons.${e.detail}`) ? t(`reasons.${e.detail}`) : "";
    if (e.kind === "review_hold") {
      return e.detail
        .split(",")
        .map((c) => (tt.has(c) ? tt(c) : c))
        .join(", ");
    }
    if (e.kind === "alert_acted" || e.kind === "alert_dismissed") {
      return t.has(`alertKinds.${e.detail}`) ? t(`alertKinds.${e.detail}`) : "";
    }
    return "";
  };
  return (
    <section className="glass rounded-card p-4">
      <h3 className="flex items-center gap-2 text-headline">
        <History className="h-4 w-4 text-brand" aria-hidden />
        {t("title")}
      </h3>
      <p className="mt-1 text-subhead leading-snug text-ink-3">{t("intro")}</p>
      {shown.length === 0 ? (
        <p className="mt-2 text-subhead text-ink-2">{t("empty")}</p>
      ) : (
        <ol className="mt-3 grid gap-1.5 border-l border-stroke pl-3 text-subhead">
          {shown.map((e) => (
            <li key={e.key} className="leading-snug">
              <span className="tnum text-ink-3">{fmtDay(e.at, intlLocale, tz)}</span>{" "}
              {t(`kinds.${e.kind}`, { symbol: e.symbol ?? "—", detail: detail(e) || "none" })}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

export function ProposalsCard({
  proposals,
  canWrite,
  intlLocale,
}: {
  proposals: ProposalView[];
  canWrite: boolean;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.proposals");
  if (proposals.length === 0) return null;
  return (
    <section className="glass rounded-card p-4">
      <h3 className="flex items-center gap-2 text-headline">
        <Sparkles className="h-4 w-4 text-brand" aria-hidden />
        {t("title")}
      </h3>
      <p className="mt-1 text-subhead leading-snug text-ink-3">{t("intro")}</p>
      <ul className="mt-3 grid gap-3">
        {proposals.map((p) => (
          <ProposalRow key={p.listingId} proposal={p} canWrite={canWrite} intlLocale={intlLocale} />
        ))}
      </ul>
    </section>
  );
}

function ProposalRow({
  proposal: p,
  canWrite,
  intlLocale,
}: {
  proposal: ProposalView;
  canWrite: boolean;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.proposals");
  const tz = useDisplayTimeZone();
  const tiers = useTranslations("investments.ui.recs.tiers");
  const vehicles = useTranslations("investments.ui.vehicles");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const [isin, setIsin] = useState(p.isin ?? "");
  const [ucits, setUcits] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: done });
      router.refresh();
    });
  }

  const inputId = `inv-proposal-isin-${p.listingId}`;
  return (
    <li className="rounded-control border border-stroke p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-subhead font-semibold">{p.symbol}</span>
        <span className="text-subhead">{p.name}</span>
        <span className="text-caption text-ink-3">
          {vehicles(p.vehicle)} · {p.exchange} · {p.currency}
          {p.tier ? ` · ${tiers(p.tier)}` : ""} · {fmtDay(p.proposedAt, intlLocale, tz)}
        </span>
      </div>
      {p.reason ? (
        <p className="mt-1.5 text-subhead leading-relaxed text-ink-2">
          <span className="font-semibold">{t("reason")}</span> {p.reason}
        </p>
      ) : null}
      {canWrite ? (
        <div className="mt-2 grid gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <label htmlFor={inputId} className="text-caption font-medium">
                {t("isin")}
              </label>
              <Input
                id={inputId}
                className="w-44 font-mono uppercase"
                maxLength={12}
                autoComplete="off"
                spellCheck={false}
                value={isin}
                onChange={(e) => setIsin(e.target.value.toUpperCase())}
              />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={isPending || isin.trim().length !== 12 || (p.needsUcits && !ucits)}
              onClick={() =>
                run(
                  () => confirmProposalAction({ listingId: p.listingId, isin: isin.trim(), ucits }),
                  t("confirmed", { symbol: p.symbol }),
                )
              }
            >
              <Check aria-hidden />
              {t("confirm")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() =>
                run(() => rejectProposalAction(p.listingId), t("rejected", { symbol: p.symbol }))
              }
            >
              <X aria-hidden />
              {t("reject")}
            </Button>
          </div>
          {p.needsUcits ? (
            <label className={cn("flex items-start gap-2.5 text-subhead")}>
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand"
                checked={ucits}
                onChange={(e) => setUcits(e.target.checked)}
              />
              <span>{t("ucits")}</span>
            </label>
          ) : null}
          <p className="text-caption leading-snug text-ink-3">{t("hint")}</p>
          <FormError message={error ? errorText(error) : null} />
        </div>
      ) : null}
    </li>
  );
}
