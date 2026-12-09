import type { Point } from "./path";
import { linearScale } from "./scale";

/**
 * Line charts draw into a 1000-unit-wide viewBox stretched to the container
 * (`preserveAspectRatio="none"`) and exactly `height` units tall, so they
 * fill any width while vertical distances stay true pixels. Strokes use
 * `vector-effect: non-scaling-stroke`, and dots are HTML, so neither stretches.
 */
export const PLOT_WIDTH = 1000;

export interface PlotFrame {
  height: number;
  domain: readonly [number, number];
  /** Space kept above the highest point and below the lowest, in px. */
  padTop?: number;
  padBottom?: number;
}

export function plotY(frame: PlotFrame): (v: number) => number {
  return linearScale(frame.domain, [frame.height - (frame.padBottom ?? 4), frame.padTop ?? 10]);
}

/** x of point `i` of `n`, in viewBox units. */
export function plotX(i: number, n: number): number {
  return n <= 1 ? PLOT_WIDTH / 2 : (i / (n - 1)) * PLOT_WIDTH;
}

/** The same x as a percentage of the width, for HTML overlays. */
export function plotXPercent(i: number, n: number): number {
  return (plotX(i, n) / PLOT_WIDTH) * 100;
}

/** The point index nearest a 0..1 fraction of the width. */
export function indexAtFraction(fraction: number, n: number): number {
  if (n <= 1) return 0;
  return Math.round(Math.min(Math.max(fraction, 0), 1) * (n - 1));
}

export function toPoints(values: readonly number[], frame: PlotFrame): Point[] {
  const y = plotY(frame);
  return values.map((v, i) => [plotX(i, values.length), y(v)]);
}

/**
 * Runs of consecutive non-null values, as points: a dashed comparison line
 * that is missing some days draws as separate pieces, not a false bridge.
 */
export function toSegments(values: readonly (number | null)[], frame: PlotFrame): Point[][] {
  const y = plotY(frame);
  const out: Point[][] = [];
  let run: Point[] = [];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      if (run.length > 0) out.push(run);
      run = [];
    } else {
      run.push([plotX(i, values.length), y(v)]);
    }
  });
  if (run.length > 0) out.push(run);
  return out;
}
