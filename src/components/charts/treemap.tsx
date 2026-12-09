import Link from "next/link";
import type { ReactNode } from "react";
import { squarify } from "@/lib/charts/squarify";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

export interface TreemapItem {
  key: string;
  label: string;
  value: number;
  tone: Tone;
  display?: ReactNode;
  href?: string;
}

/**
 * Holdings as tiles sized by value. Tiles too small for text show none, but
 * keep their name and figure for screen readers, so with `readable` on the
 * frame every holding is still identified.
 */
export function Treemap({
  items,
  aspect = 16 / 10,
  className,
}: {
  items: readonly TreemapItem[];
  /** Width ÷ height of the whole map. */
  aspect?: number;
  className?: string;
}) {
  const W = aspect * 100;
  const tiles = squarify(items, { x: 0, y: 0, w: W, h: 100 });
  return (
    <div className={cn("relative w-full", className)} style={{ aspectRatio: aspect }}>
      {tiles.map((t) => {
        if (t.rect.w <= 0 || t.rect.h <= 0) return null;
        const wPct = (t.rect.w / W) * 100;
        const labelled = wPct >= 14 && t.rect.h >= 16;
        const inner = (
          <>
            {labelled ? (
              <>
                <span className="block truncate text-caption font-semibold">{t.label}</span>
                {t.display !== undefined ? (
                  <span className="block truncate text-subhead font-semibold tnum">
                    {t.display}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="sr-only">
                {t.label}
                {t.display !== undefined ? <> {t.display}</> : null}
              </span>
            )}
          </>
        );
        const tile = "absolute inset-0.5 overflow-hidden rounded-chip p-2 text-abyss";
        return (
          <div
            key={t.key}
            className="absolute"
            style={{
              left: `${(t.rect.x / W) * 100}%`,
              top: `${t.rect.y}%`,
              width: `${wPct}%`,
              height: `${t.rect.h}%`,
            }}
          >
            {t.href ? (
              <Link
                href={t.href}
                className={cn(
                  tile,
                  "transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ink-1",
                )}
                style={{ background: toneVar(t.tone) }}
              >
                {inner}
              </Link>
            ) : (
              <div className={tile} style={{ background: toneVar(t.tone) }}>
                {inner}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
