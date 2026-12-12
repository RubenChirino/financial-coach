import "server-only";
import Link from "next/link";
import { MAP_BINS, mapBins } from "@/lib/charts/map-bins";
import { cn } from "@/lib/utils";
import { WORLD_SHAPES, WORLD_VIEWBOX } from "./world-map-data";

export interface MapCountry {
  /** ISO 3166-1 alpha-2. */
  code: string;
  value: number;
  /** Tooltip, e.g. "Portugal · 3 trips · 12 days". */
  title: string;
  href?: string;
  /** Replaces the history entry, for a link that opens a panel on this page. */
  replace?: boolean;
}

function countryPath(
  s: (typeof WORLD_SHAPES)[number],
  c: (MapCountry & { bin: number }) | undefined,
) {
  const shaded = c !== undefined && c.bin > 0;
  return (
    <path
      d={s.d}
      fill={shaded ? "var(--hub-accent)" : "var(--glass-3)"}
      fillOpacity={shaded ? fillOpacity(c.bin) : 1}
      stroke="var(--stroke)"
      strokeWidth={0.5}
      vectorEffect="non-scaling-stroke"
      className={cn(c?.href && "transition-opacity hover:opacity-80")}
    >
      <title>{c?.title ?? s.name}</title>
    </path>
  );
}

/** Shade n of `MAP_BINS`: the hub colour, lighter for fewer. */
const fillOpacity = (bin: number) => 0.25 + ((bin - 1) / (MAP_BINS - 1)) * 0.75;

/**
 * A choropleth of the world: each country shaded by its value in five steps,
 * with a link and a tooltip, and the home country outlined. Server-only: the
 * outlines (about 23 KB) never reach a client bundle. The SVG is hidden from
 * screen readers; wrap it in a `ChartFrame` with a table of the same values.
 */
export function WorldMap({
  countries,
  home,
  homeLabel,
  legend,
  className,
}: {
  countries: readonly MapCountry[];
  home?: string | null;
  homeLabel?: string;
  /** Words for the two ends of the legend, e.g. ["Fewer trips", "More"]. */
  legend?: readonly [string, string];
  className?: string;
}) {
  const bins = mapBins(countries.map((c) => c.value));
  const byCode = new Map(
    countries.map((c, i) => [c.code.toUpperCase(), { ...c, bin: bins[i] ?? 0 }]),
  );
  const homeCode = home?.toUpperCase() ?? null;
  const homeShape = homeCode ? WORLD_SHAPES.find((s) => s.code === homeCode) : undefined;
  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${WORLD_VIEWBOX.width} ${WORLD_VIEWBOX.height}`}
        className="block h-auto w-full"
        aria-hidden="true"
        focusable="false"
      >
        {WORLD_SHAPES.map((s, i) => {
          const c = s.code ? byCode.get(s.code) : undefined;
          const shape = countryPath(s, c);
          const key = s.code ?? `${s.name}-${i}`;
          return c?.href ? (
            <Link key={key} href={c.href} scroll={false} replace={c.replace} tabIndex={-1}>
              {shape}
            </Link>
          ) : (
            <g key={key}>{shape}</g>
          );
        })}
        {homeShape ? (
          <path
            d={homeShape.d}
            fill="none"
            stroke="var(--ink-1)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        ) : null}
      </svg>
      {legend || homeShape ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-caption text-ink-3">
          {legend ? (
            <span className="flex items-center gap-2">
              {legend[0]}
              <span aria-hidden className="flex gap-0.5">
                {Array.from({ length: MAP_BINS }, (_, i) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed swatches in order
                    key={i}
                    className="h-2.5 w-5 rounded-xs bg-hub-accent"
                    style={{ opacity: fillOpacity(i + 1) }}
                  />
                ))}
              </span>
              {legend[1]}
            </span>
          ) : null}
          {homeShape && homeLabel ? (
            <span className="flex items-center gap-2">
              <span aria-hidden className="h-2.5 w-5 rounded-xs border-[1.5px] border-ink-1" />
              {homeLabel}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
