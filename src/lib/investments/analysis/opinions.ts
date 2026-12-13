/**
 * Turning several answers to the same question into one opinion. Pure.
 *
 * A model asked twice can answer differently, and one answer doesn't show
 * how sure it is. So the question is asked `SAMPLES` times: the middle view
 * counts, and the more the answers spread, or the fewer arrived, the less it
 * weighs.
 */

export const SAMPLES = 3;
export const MAX_VIEW = 2;
/** Answers this far apart cancel out: one says better, another says worse. */
const FULL_SPREAD = 2;

export interface Opinion {
  /** −2 to +2 against the fund that anchors its sleeve. */
  view: number;
  /** 0–1. */
  confidence: number;
  text: string;
  risks: string;
  /** Ids of the facts behind it, all of them in the registry. */
  cites: string[];
}

export interface Consensus extends Opinion {
  /** Usable answers behind it. */
  samples: number;
  /** Highest view minus lowest. */
  spread: number;
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** One opinion from the usable answers; null without any. */
export function consensus(opinions: readonly Opinion[]): Consensus | null {
  if (opinions.length === 0) return null;
  const views = opinions.map((o) => o.view);
  const view = median(views);
  const spread = Math.max(...views) - Math.min(...views);
  const agreement = Math.max(0, 1 - spread / FULL_SPREAD);
  const answered = Math.min(1, opinions.length / SAMPLES);
  const stated = opinions.reduce((s, o) => s + o.confidence, 0) / opinions.length;
  // The words come from the answer closest to the one that counts.
  const closest = [...opinions].sort(
    (a, b) => Math.abs(a.view - view) - Math.abs(b.view - view) || b.confidence - a.confidence,
  )[0] as Opinion;
  return {
    ...closest,
    view,
    confidence: stated * agreement * answered,
    samples: opinions.length,
    spread,
  };
}

export interface Rating {
  view: number;
  confidence: number;
}

/**
 * One rating for a fund from the research on it and the brief's view of its
 * exposure, each counting by its confidence. They share the same market, so
 * two that agree are no surer than the average of them.
 */
export function blend(a: Rating | null, b: Rating | null): Rating | null {
  if (!a || !b) return a ?? b;
  const total = a.confidence + b.confidence;
  if (total <= 0) return null;
  return {
    view: (a.view * a.confidence + b.view * b.confidence) / total,
    confidence: total / 2,
  };
}
