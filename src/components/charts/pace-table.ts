import type { ReactNode } from "react";
import type { ChartTable } from "./chart-frame";

/** The figures behind `PaceLines`: each day's running total in both months. */
export function paceTable(p: {
  /** Day, this month, month before. */
  columns: readonly [string, string, string];
  current: readonly number[];
  previous: readonly number[];
  money: (cents: number) => ReactNode;
}): ChartTable {
  const cell = (cents: number | undefined) => (cents === undefined ? "" : p.money(cents));
  return {
    columns: p.columns,
    rows: Array.from({ length: Math.max(p.current.length, p.previous.length) }, (_, i) => ({
      key: String(i + 1),
      cells: [i + 1, cell(p.current[i]), cell(p.previous[i])],
    })),
  };
}
