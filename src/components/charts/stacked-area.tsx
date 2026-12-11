import { bandPath, linePath, type Point } from "@/lib/charts/path";
import { PLOT_WIDTH, plotY } from "@/lib/charts/plot";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

/**
 * Several amounts that add up to one total, as bands stacked from zero: each
 * debt in what is still owed. `points` share one x scale (months, days), so
 * unevenly spaced samples keep their distance. The first series sits at the
 * bottom. Renders nothing with fewer than two points.
 */
export function StackedArea({
  points,
  tones,
  height = 160,
  className,
}: {
  points: readonly { x: number; values: readonly number[] }[];
  /** One per series, in the order of `values`. */
  tones: readonly Tone[];
  height?: number;
  className?: string;
}) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || first.x === last.x) return null;
  // edges[k] is the line under series k; the last one is the total.
  const sums = points.map((p) => {
    const edges = [0];
    for (const v of p.values) edges.push((edges[edges.length - 1] as number) + Math.max(0, v));
    return edges;
  });
  const top = Math.max(1, ...sums.map((e) => e[e.length - 1] as number));
  const y = plotY({ height, domain: [0, top], padTop: 4, padBottom: 0 });
  const x = (v: number) => ((v - first.x) / (last.x - first.x)) * PLOT_WIDTH;
  const edge = (k: number): Point[] =>
    points.map((p, i) => [x(p.x), y((sums[i] as number[])[k] as number)]);
  return (
    <svg
      viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
      preserveAspectRatio="none"
      className={cn("block w-full", className)}
      style={{ height }}
      aria-hidden="true"
      focusable="false"
    >
      <g className="animate-reveal-x">
        {tones.map((tone, k) => {
          const color = toneVar(tone);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: series are positional
            <g key={k}>
              <path d={bandPath(edge(k + 1), edge(k))} fill={color} fillOpacity={0.45} />
              <path
                d={linePath(edge(k + 1))}
                fill="none"
                stroke={color}
                strokeWidth={1.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
