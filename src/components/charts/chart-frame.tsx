import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { NotEnoughData } from "@/components/ui/not-enough-data";
import { cn } from "@/lib/utils";

export interface ChartTable {
  columns: readonly string[];
  rows: readonly { key: string; cells: readonly ReactNode[] }[];
}

/**
 * The accessible wrapper every chart sits in. The drawing itself is hidden
 * from screen readers; instead they get the title, a one-sentence `summary`
 * and, behind "Show data", the figures as a real table (amounts as `Money`,
 * so the privacy switch and display currency apply there too). Uses
 * `<details>`, so it works without JavaScript on server-rendered pages.
 *
 * `empty` swaps the drawing for the "not enough data" state. Set `readable`
 * when the chart holds links or text worth reaching (a BarList, a linked
 * Treemap or Timeline): it is then left in the accessibility tree, since a
 * focusable element must never sit inside an aria-hidden one.
 */
export function ChartFrame({
  title,
  showTitle = false,
  summary,
  table,
  empty = false,
  emptyText,
  readable = false,
  className,
  children,
}: {
  title: string;
  /** Show the title above the chart; otherwise it is for screen readers only. */
  showTitle?: boolean;
  summary?: ReactNode;
  table?: ChartTable;
  empty?: boolean;
  emptyText?: { title?: string; description?: string };
  readable?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("charts");
  return (
    <figure className={cn("m-0 min-w-0", className)}>
      <figcaption className={showTitle ? "mb-2 text-callout font-semibold text-ink-2" : "sr-only"}>
        {title}
      </figcaption>
      {empty ? (
        <NotEnoughData title={emptyText?.title} description={emptyText?.description} />
      ) : (
        <>
          {summary ? <p className="sr-only">{summary}</p> : null}
          {readable ? children : <div aria-hidden="true">{children}</div>}
          {table && table.rows.length > 0 ? (
            <details className="group mt-2">
              <summary className="w-fit cursor-pointer list-none rounded-full text-caption font-semibold text-ink-3 hover:text-ink-1 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
                {t("showData")}
              </summary>
              <div className="mt-2 max-h-72 overflow-auto rounded-control border border-stroke">
                <table className="w-full border-collapse text-left text-subhead">
                  <caption className="sr-only">{title}</caption>
                  <thead className="sticky top-0 bg-glass-solid-2 text-caption text-ink-3">
                    <tr>
                      {table.columns.map((c, i) => (
                        <th
                          key={c}
                          scope="col"
                          className={cn("px-3 py-2 font-semibold", i > 0 && "text-right")}
                        >
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row) => (
                      <tr key={row.key} className="border-t border-stroke">
                        {row.cells.map((cell, i) =>
                          i === 0 ? (
                            <th key={0} scope="row" className="px-3 py-1.5 font-medium text-ink-2">
                              {cell}
                            </th>
                          ) : (
                            // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional columns
                            <td key={i} className="px-3 py-1.5 text-right text-ink-1 tnum">
                              {cell}
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </>
      )}
    </figure>
  );
}
