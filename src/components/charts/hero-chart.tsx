"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChangeLine } from "@/components/money/change-line";
import { HeroAmount } from "@/components/money/hero-amount";
import { joinParts, useMoneyParts } from "@/components/money/money";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { indexAtFraction } from "@/lib/charts/plot";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";
import { AreaLine, areaLineDomain, END_DOT_INSET } from "./area-line";
import type { Tone } from "./tone";

export const RANGE_KEYS = ["1W", "1M", "3M", "YTD", "1Y", "ALL"] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

export interface HeroSeries {
  /** Oldest first; the last point is "now" and should equal the hero figure. */
  points: readonly { date: string; value: number }[];
  /** A dashed second line, e.g. money put in. */
  compare?: readonly (number | null)[];
  /**
   * The range's change when it isn't last less first: a portfolio's leaves
   * out the money put in. While scrubbing, a point then shows its date only.
   * Null means it can't be worked out, so no change is shown at all; leave
   * it out to use last less first.
   */
  change?: { cents: number; ratio: number | null } | null;
}

interface HeroScrubState {
  ranges: Partial<Record<RangeKey, HeroSeries>>;
  available: RangeKey[];
  range: RangeKey;
  setRange: (r: RangeKey) => void;
  series: HeroSeries | undefined;
  index: number | null;
  setIndex: (i: number | null) => void;
  currency: string;
  intlLocale: string;
}

const HeroScrubContext = createContext<HeroScrubState | null>(null);

export function useHeroScrub(): HeroScrubState {
  const ctx = useContext(HeroScrubContext);
  if (!ctx) throw new Error("useHeroScrub must be used inside <HeroScrubProvider>");
  return ctx;
}

/**
 * Shares one hero's state between its figure, chart and range picker: which
 * range is showing and which point the user is scrubbing. Every range is
 * loaded up front, so switching is instant. Ranges with fewer than two
 * points are left out of the picker.
 */
export function HeroScrubProvider({
  ranges,
  defaultRange = "1M",
  currency,
  intlLocale,
  children,
}: {
  ranges: Partial<Record<RangeKey, HeroSeries>>;
  defaultRange?: RangeKey;
  /** The currency the values are in (the user's home currency). */
  currency: string;
  intlLocale: string;
  children: ReactNode;
}) {
  const available = useMemo(
    () => RANGE_KEYS.filter((k) => (ranges[k]?.points.length ?? 0) >= 2),
    [ranges],
  );
  const [chosen, setChosen] = useState<RangeKey>(defaultRange);
  const range = available.includes(chosen) ? chosen : (available[available.length - 1] ?? chosen);
  const [index, setIndex] = useState<number | null>(null);
  const setRange = useCallback((r: RangeKey) => {
    setChosen(r);
    setIndex(null);
  }, []);
  const value = useMemo(
    () => ({
      ranges,
      available,
      range,
      setRange,
      series: ranges[range],
      index,
      setIndex,
      currency,
      intlLocale,
    }),
    [ranges, available, range, setRange, index, currency, intlLocale],
  );
  return <HeroScrubContext.Provider value={value}>{children}</HeroScrubContext.Provider>;
}

function useDateLabel(intlLocale: string) {
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    return (iso: string) => fmt.format(Date.parse(`${iso}T00:00:00Z`));
  }, [intlLocale]);
}

/**
 * The big number and its change for the range. While scrubbing it shows the
 * value on that day, and the change from the range's start to it. At rest it
 * shows the range's last point, or `current` when no range has data yet; with
 * `pinCurrent`, always `current` (for a figure today's point can't hold, such
 * as a portfolio with an unpriced holding).
 */
export function HeroFigure({
  current,
  pinCurrent = false,
  className,
}: {
  current: number;
  pinCurrent?: boolean;
  className?: string;
}) {
  const { series, index, range, currency, intlLocale } = useHeroScrub();
  const t = useTranslations("charts");
  const dateLabel = useDateLabel(intlLocale);
  const points = series?.points ?? [];
  const at = index !== null ? points[index] : points[points.length - 1];
  const scrubbing = index !== null && at !== undefined;
  const value = pinCurrent && !scrubbing ? current : (at?.value ?? current);
  const base = points[0]?.value;
  const given = series?.change;
  // `given` set (even to null) means last less first would be wrong.
  const overridden = given !== undefined;
  const change = overridden ? (given?.cents ?? null) : base === undefined ? null : value - base;
  const ratio = overridden
    ? (given?.ratio ?? null)
    : base === undefined || base === 0
      ? null
      : (value - base) / Math.abs(base);
  return (
    <div className={cn("space-y-1", className)}>
      <HeroAmount cents={value} currency={currency} intlLocale={intlLocale} />
      {overridden && scrubbing ? (
        <p className="text-callout text-ink-3">{dateLabel(at.date)}</p>
      ) : change !== null ? (
        <ChangeLine
          cents={change}
          ratio={ratio}
          currency={currency}
          intlLocale={intlLocale}
          period={index !== null && at ? dateLabel(at.date) : t(`rangesLong.${range}`)}
        />
      ) : null}
    </div>
  );
}

/** 1W · 1M · 3M · YTD · 1Y · All, showing only ranges with data. */
export function HeroRangeSelector({ className }: { className?: string }) {
  const { available, range, setRange } = useHeroScrub();
  const t = useTranslations("charts");
  if (available.length < 2) return null;
  return (
    <SegmentedControl
      label={t("rangeLabel")}
      size="sm"
      value={range}
      onChange={setRange}
      className={className}
      options={available.map((k) => ({
        value: k,
        label: t(`ranges.${k}`),
        spokenLabel: t(`rangesLong.${k}`),
      }))}
    />
  );
}

/**
 * The hero's full-bleed line. Scrub with a mouse by hovering; on touch,
 * drag sideways or press and hold (vertical drags still scroll the page). It
 * is also a slider: focus it and use ←/→ (Shift for bigger steps), Home and
 * End; Escape returns to today.
 */
export function HeroChart({
  title,
  tone = "hub",
  height = 180,
  className,
}: {
  title: string;
  tone?: Tone;
  height?: number;
  className?: string;
}) {
  const { series, index, setIndex, range, currency, intlLocale } = useHeroScrub();
  const t = useTranslations("charts");
  const tA11y = useTranslations("common.a11y");
  const [hidden] = usePrivacy();
  const dateLabel = useDateLabel(intlLocale);
  const ref = useRef<HTMLDivElement>(null);
  // Where the touch started (fixed until it becomes a scrub or a scroll, so
  // many small moves still add up) and where the finger is now.
  const gesture = useRef<{
    x: number;
    y: number;
    lastX: number;
    scrubbing: boolean;
    timer: number;
  } | null>(null);

  const points = series?.points ?? [];
  const n = points.length;
  const values = useMemo(() => points.map((p) => p.value), [points]);
  const domain = useMemo(
    () => areaLineDomain({ values, compare: series?.compare }),
    [values, series?.compare],
  );
  const shown = index ?? n - 1;
  const amount = joinParts(
    useMoneyParts({ cents: points[shown]?.value ?? 0, currency, intlLocale }),
  );

  useEffect(() => () => window.clearTimeout(gesture.current?.timer), []);

  const indexAt = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    const width = (box?.width ?? 0) - END_DOT_INSET;
    if (!box || width <= 0) return n - 1;
    return indexAtFraction((clientX - box.left) / width, n);
  };

  // Keep following the finger outside the chart. Capturing throws when the
  // pointer has already lifted (a quick tap racing the hold timer): harmless.
  const capture = (pointerId: number) => {
    try {
      if (ref.current?.hasPointerCapture(pointerId) === false)
        ref.current.setPointerCapture(pointerId);
    } catch {
      // The pointer is gone; there is nothing to follow.
    }
  };

  const begin = (e: PointerEvent<HTMLDivElement>, x: number) => {
    const g = gesture.current;
    if (!g) return;
    window.clearTimeout(g.timer);
    g.scrubbing = true;
    capture(e.pointerId);
    setIndex(indexAt(x));
  };

  const end = () => {
    window.clearTimeout(gesture.current?.timer);
    gesture.current = null;
    setIndex(null);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    const { clientX: x, clientY: y } = e;
    const pointerId = e.pointerId;
    gesture.current = {
      x,
      y,
      lastX: x,
      scrubbing: false,
      // Press and hold starts scrubbing without moving.
      timer: window.setTimeout(() => {
        const g = gesture.current;
        if (!g || g.scrubbing) return;
        g.scrubbing = true;
        capture(pointerId);
        setIndex(indexAt(g.lastX));
      }, 260),
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") {
      setIndex(indexAt(e.clientX));
      return;
    }
    const g = gesture.current;
    if (!g) return;
    if (g.scrubbing) {
      setIndex(indexAt(e.clientX));
      return;
    }
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
      // A vertical drag: the page scrolls; this was never a scrub.
      window.clearTimeout(g.timer);
      gesture.current = null;
    } else if (Math.abs(dx) > 8) {
      begin(e, e.clientX);
    } else {
      g.lastX = e.clientX;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (n < 2) return;
    const step = e.shiftKey ? Math.max(1, Math.round(n / 10)) : 1;
    const from = index ?? n - 1;
    let next: number | null = from;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, from - step);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(n - 1, from + step);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") next = null;
    else return;
    e.preventDefault();
    // The last point stays a point: with a pinned figure, rest (null, after
    // Escape, blur or the pointer leaving) shows something else.
    setIndex(next);
  };

  if (n < 2) return null;
  const point = points[shown];
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={t("scrubLabel", { title })}
      aria-valuemin={0}
      aria-valuemax={n - 1}
      aria-valuenow={shown}
      aria-valuetext={
        point
          ? t("scrubValue", {
              date: dateLabel(point.date),
              amount: hidden ? tA11y("hiddenAmount") : amount,
            })
          : undefined
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setIndex(null);
      }}
      onKeyDown={onKeyDown}
      onBlur={() => setIndex(null)}
      className={cn(
        "relative cursor-crosshair touch-pan-y select-none rounded-control outline-none focus-visible:ring-2 focus-visible:ring-brand",
        className,
      )}
    >
      {/* Keyed by range, so a new range draws in from the left. */}
      <AreaLine
        key={range}
        values={values}
        compare={series?.compare}
        domain={domain}
        tone={tone}
        height={height}
        activeIndex={index}
      />
    </div>
  );
}
