import type { ReactNode } from "react";
import { PLOT_WIDTH } from "@/lib/charts/plot";
import { type SankeyLinkIn, sankeyLayout } from "@/lib/charts/sankey";
import { cn } from "@/lib/utils";
import { type Tone, toneVar } from "./tone";

export interface SankeyNodeDatum {
  id: string;
  column: number;
  label: string;
  tone: Tone;
  display?: ReactNode;
}

/**
 * Money flow, left to right: income sources, then where it went (spent,
 * saved, invested), then categories. Ribbons take their source's colour.
 * Labels are HTML, so amounts are `Money`; nodes too thin to label are still
 * in the chart frame's data table.
 */
export function Sankey({
  nodes,
  links,
  height = 280,
  nodeWidth = 10,
  className,
}: {
  nodes: readonly SankeyNodeDatum[];
  links: readonly SankeyLinkIn[];
  height?: number;
  nodeWidth?: number;
  className?: string;
}) {
  const layout = sankeyLayout(nodes, links, { width: PLOT_WIDTH, height, nodeWidth, gap: 12 });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lastColumn = Math.max(0, ...layout.nodes.map((n) => n.column));
  const pct = (x: number) => `${(x / PLOT_WIDTH) * 100}%`;
  return (
    <div className={cn("relative w-full", className)} style={{ height }}>
      <svg
        viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden="true"
        focusable="false"
      >
        {layout.links.map((l) => (
          <path
            key={`${l.source}>${l.target}`}
            d={l.path}
            fill={toneVar(byId.get(l.source)?.tone ?? "hub")}
            fillOpacity={0.28}
          />
        ))}
        {layout.nodes.map((n) => (
          <rect
            key={n.id}
            x={n.x0}
            y={n.y0}
            width={n.x1 - n.x0}
            height={Math.max(1, n.y1 - n.y0)}
            fill={toneVar(byId.get(n.id)?.tone ?? "hub")}
          />
        ))}
      </svg>
      {layout.nodes.map((n) => {
        const datum = byId.get(n.id);
        if (!datum || n.y1 - n.y0 < 16) return null;
        const last = n.column === lastColumn && lastColumn > 0;
        const middle = !last && n.column > 0;
        return (
          <div
            key={n.id}
            className={cn(
              "absolute max-w-[40%] -translate-y-1/2 px-1.5 text-caption leading-tight",
              middle && "rounded-chip bg-chip py-0.5",
              last && "text-right",
            )}
            style={{
              top: (n.y0 + n.y1) / 2,
              ...(last ? { right: pct(PLOT_WIDTH - n.x0) } : { left: pct(n.x1) }),
            }}
          >
            <div className="truncate font-medium text-ink-2">{datum.label}</div>
            {datum.display !== undefined ? (
              <div className="truncate font-semibold text-ink-1 tnum">{datum.display}</div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
