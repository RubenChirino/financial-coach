"use client";

import { Check, History, LineChart, Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { type MemoryEvent, memoryForDisplay } from "@/lib/investments/memory-digest";
import type { ProposalView } from "@/lib/investments/proposals";
import { confirmProposalAction, rejectProposalAction } from "@/lib/investments/recommend-actions";
import type { TierTrack, TrackSeries } from "@/lib/investments/track-record-data";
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

const LINE_COLORS = {
  recommended: "var(--brand-primary)",
  baseline: "var(--text-tertiary)",
  holdings: "var(--success)",
} as const;

function Sparkline({
  series,
  label,
}: {
  series: { key: keyof typeof LINE_COLORS; s: TrackSeries }[];
  label: string;
}) {
  const all = series.flatMap(({ s }) => s.points);
  if (all.length < 2) return null;
  const xs = all.map((p) => dayMs(p.day));
  const ys = all.map((p) => p.value);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys, 1), Math.max(...ys, 1)];
  const W = 320;
  const H = 72;
  const x = (day: string) => (x1 === x0 ? 0 : ((dayMs(day) - x0) / (x1 - x0)) * W);
  const y = (v: number) => (y1 === y0 ? H / 2 : H - ((v - y0) / (y1 - y0)) * H);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-3 h-[72px] w-full overflow-visible"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <line
        x1={0}
        x2={W}
        y1={y(1)}
        y2={y(1)}
        stroke="var(--border-default)"
        strokeDasharray="3 3"
        vectorEffect="non-scaling-stroke"
      />
      {series.map(({ key, s }) => (
        <polyline
          key={key}
          fill="none"
          stroke={LINE_COLORS[key]}
          strokeWidth={key === "baseline" ? 1.25 : 1.75}
          strokeDasharray={key === "baseline" ? "4 3" : undefined}
          vectorEffect="non-scaling-stroke"
          points={s.points.map((p) => `${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")}
        />
      ))}
    </svg>
  );
}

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
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
        {color ? (
          <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
        ) : null}
        {label}
      </div>
      <div className="mt-0.5 text-[16px] font-bold tabular-nums">{value}</div>
      {sub ? <div className="text-[11.5px] text-[color:var(--text-tertiary)]">{sub}</div> : null}
    </div>
  );
}

export function TrackRecordCard({
  track,
  holdings,
  intlLocale,
}: {
  track: TierTrack | null;
  holdings: TrackSeries | null;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.track");
  const tr = useTranslations("investments.ui.recs");
  const pct = (v: number) => fmtPct(v, intlLocale, true);
  const rec = track?.recommended ?? null;
  const base = track?.baseline ?? null;
  const lines = [
    ...(rec ? [{ key: "recommended" as const, s: rec }] : []),
    ...(base ? [{ key: "baseline" as const, s: base }] : []),
    ...(holdings ? [{ key: "holdings" as const, s: holdings }] : []),
  ];
  return (
    <section className="coin-card min-w-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          <LineChart className="h-4 w-4 text-[color:var(--brand-primary)]" aria-hidden />
          {t("title")}
        </h3>
        {rec ? <Badge>{t("since", { day: fmtIsoDay(rec.startDay, intlLocale) })}</Badge> : null}
      </div>
      {!rec && !base ? (
        <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t("empty")}</p>
      ) : (
        <>
          {/* The card sits in a half-width column, so two stats per row. */}
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat
              label={t("recommended")}
              value={rec ? pct(rec.twr) : "—"}
              color={LINE_COLORS.recommended}
            />
            <Stat
              label={t("baseline")}
              value={base ? pct(base.twr) : "—"}
              color={LINE_COLORS.baseline}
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
              color={LINE_COLORS.holdings}
              sub={
                track?.holdingsExcess != null
                  ? t("holdingsVs", { value: pct(track.holdingsExcess) })
                  : undefined
              }
            />
          </div>
          <Sparkline series={lines} label={t("chartLabel")} />
        </>
      )}
      {track && track.lines.length > 0 ? (
        <div className="mt-4">
          <h4 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
            {t("sinceRec")}
          </h4>
          <ul className="mt-1.5 grid gap-1 text-[12.5px]">
            {track.lines.map((l) => (
              <li
                key={l.recommendationId}
                className="flex min-w-0 items-baseline justify-between gap-3"
              >
                <span className="min-w-0 truncate">
                  <span className="font-mono font-semibold">{l.symbol}</span>{" "}
                  <span className="text-[color:var(--text-tertiary)]">
                    {tr(`sleeves.${l.sleeve}`)}
                    {/* The status before the day, so truncation cuts the day. */}
                    {l.status === "dismissed" || l.status === "superseded"
                      ? ` · ${t(`status.${l.status}`)}`
                      : ""}
                    {` · ${fmtIsoDay(l.day, intlLocale)}`}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums" style={{ color: pnlColor(l.returnSince) }}>
                  {l.returnSince !== null ? pct(l.returnSince) : t("noBarYet")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-3 text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
        {t("method")}
      </p>
    </section>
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
    <section className="coin-card p-4">
      <h3 className="flex items-center gap-2 text-[14px] font-semibold">
        <History className="h-4 w-4 text-[color:var(--brand-primary)]" aria-hidden />
        {t("title")}
      </h3>
      <p className="mt-1 text-[12.5px] leading-snug text-[color:var(--text-tertiary)]">
        {t("intro")}
      </p>
      {shown.length === 0 ? (
        <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t("empty")}</p>
      ) : (
        <ol className="mt-3 grid gap-1.5 border-l border-[color:var(--border-default)] pl-3 text-[12.5px]">
          {shown.map((e) => (
            <li key={e.key} className="leading-snug">
              <span className="tabular-nums text-[color:var(--text-tertiary)]">
                {fmtDay(e.at, intlLocale, tz)}
              </span>{" "}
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
    <section className="coin-card p-4">
      <h3 className="flex items-center gap-2 text-[14px] font-semibold">
        <Sparkles className="h-4 w-4 text-[color:var(--brand-primary)]" aria-hidden />
        {t("title")}
      </h3>
      <p className="mt-1 text-[12.5px] leading-snug text-[color:var(--text-tertiary)]">
        {t("intro")}
      </p>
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
    <li className="rounded-lg border border-[color:var(--border-default)] p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-[13px] font-semibold">{p.symbol}</span>
        <span className="text-[13px]">{p.name}</span>
        <span className="text-[12px] text-[color:var(--text-tertiary)]">
          {vehicles(p.vehicle)} · {p.exchange} · {p.currency}
          {p.tier ? ` · ${tiers(p.tier)}` : ""} · {fmtDay(p.proposedAt, intlLocale, tz)}
        </span>
      </div>
      {p.reason ? (
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--text-secondary)]">
          <span className="font-semibold">{t("reason")}</span> {p.reason}
        </p>
      ) : null}
      {canWrite ? (
        <div className="mt-2 grid gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <label htmlFor={inputId} className="text-[12px] font-medium">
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
            <label className={cn("flex items-start gap-2.5 text-[12.5px]")}>
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[color:var(--brand-primary)]"
                checked={ucits}
                onChange={(e) => setUcits(e.target.checked)}
              />
              <span>{t("ucits")}</span>
            </label>
          ) : null}
          <p className="text-[11.5px] leading-snug text-[color:var(--text-tertiary)]">
            {t("hint")}
          </p>
          <FormError message={error ? errorText(error) : null} />
        </div>
      ) : null}
    </li>
  );
}
