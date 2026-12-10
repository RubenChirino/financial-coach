/**
 * Where a month's money came from and went: the three-column flow the Sankey
 * chart draws. Pure, so it is tested directly and can run on the client.
 */

import type { SankeyLinkIn, SankeyNodeIn } from "@/lib/charts/sankey";
import { topNWithOther } from "@/lib/charts/top-n";

export interface FlowItem {
  key: string;
  label: string;
  /** Positive, in the home currency. */
  cents: number;
}

export type FlowNodeKind = "income" | "hub" | "expense" | "saved" | "drawdown";

export interface FlowNode extends SankeyNodeIn {
  label: string;
  kind: FlowNodeKind;
  /** Series colour 1..8 (8 = "Other"); 0 for the hub, saved and drawdown nodes. */
  tone: number;
  cents: number;
}

export interface MoneyFlow {
  nodes: FlowNode[];
  links: SankeyLinkIn[];
  incomeCents: number;
  expenseCents: number;
  /** Income minus spending: negative when the month ate into savings. */
  savedCents: number;
}

export interface FlowLabels {
  hub: string;
  other: string;
  saved: string;
  /** Spending paid from savings, when it exceeds income. */
  drawdown: string;
}

/**
 * Income sources (left) flow into one hub (middle), which flows out to
 * spending categories and what was saved (right). When spending exceeds
 * income, the gap enters the hub as a "from savings" source instead, so both
 * sides of the hub always balance. The largest `top` items on each side keep
 * their own node; the rest fold into "Other".
 */
export function buildMoneyFlow(input: {
  incomes: readonly FlowItem[];
  expenses: readonly FlowItem[];
  labels: FlowLabels;
  top?: number;
}): MoneyFlow {
  const top = input.top ?? 5;
  const fold = (items: readonly FlowItem[]) =>
    topNWithOther(
      items.map((i) => ({ key: i.key, label: i.label, value: i.cents })),
      top,
      input.labels.other,
    );
  const incomes = fold(input.incomes);
  const expenses = fold(input.expenses);
  const incomeCents = incomes.reduce((s, i) => s + i.value, 0);
  const expenseCents = expenses.reduce((s, i) => s + i.value, 0);
  const savedCents = incomeCents - expenseCents;

  const nodes: FlowNode[] = [];
  const links: SankeyLinkIn[] = [];
  if (incomeCents === 0 && expenseCents === 0) {
    return { nodes, links, incomeCents, expenseCents, savedCents };
  }
  // The folded remainder keeps OTHER_KEY ("__other__") in its id, so it never
  // collides with a real category whose slug is "other".
  const id = (side: "in" | "out", key: string) => `${side}:${key}`;

  for (const s of incomes) {
    nodes.push({
      id: id("in", s.key),
      column: 0,
      label: s.label,
      kind: "income",
      tone: s.tone,
      cents: s.value,
    });
    links.push({ source: id("in", s.key), target: "hub", value: s.value });
  }
  if (savedCents < 0) {
    nodes.push({
      id: "drawdown",
      column: 0,
      label: input.labels.drawdown,
      kind: "drawdown",
      tone: 0,
      cents: -savedCents,
    });
    links.push({ source: "drawdown", target: "hub", value: -savedCents });
  }
  nodes.push({
    id: "hub",
    column: 1,
    label: input.labels.hub,
    kind: "hub",
    tone: 0,
    cents: Math.max(incomeCents, expenseCents),
  });
  for (const s of expenses) {
    nodes.push({
      id: id("out", s.key),
      column: 2,
      label: s.label,
      kind: "expense",
      tone: s.tone,
      cents: s.value,
    });
    links.push({ source: "hub", target: id("out", s.key), value: s.value });
  }
  if (savedCents > 0) {
    nodes.push({
      id: "saved",
      column: 2,
      label: input.labels.saved,
      kind: "saved",
      tone: 0,
      cents: savedCents,
    });
    links.push({ source: "hub", target: "saved", value: savedCents });
  }
  return { nodes, links, incomeCents, expenseCents, savedCents };
}

/**
 * Running totals for each day of a month: `daily` maps day of month (1-based)
 * to that day's amount; the result has one entry per day up to `upToDay`.
 */
export function cumulativeByDay(daily: ReadonlyMap<number, number>, upToDay: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let d = 1; d <= upToDay; d++) {
    sum += daily.get(d) ?? 0;
    out.push(sum);
  }
  return out;
}
