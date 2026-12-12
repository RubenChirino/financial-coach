import type { InsightView } from "./engine";

/**
 * What the bell shows of an insight, and all it gets: the numbers behind it
 * (exact balances, ids, rates) are for the Home stories' charts, which are
 * drawn on the server, so they have no business in the browser's payload.
 */
export type BellInsight = Pick<
  InsightView,
  "key" | "severity" | "title" | "body" | "actionLabel" | "actionHref" | "currency"
>;

export function bellInsight(i: InsightView): BellInsight {
  return {
    key: i.key,
    severity: i.severity,
    title: i.title,
    body: i.body,
    actionLabel: i.actionLabel,
    actionHref: i.actionHref,
    currency: i.currency,
  };
}
