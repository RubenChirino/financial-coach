import { z } from "zod";

/**
 * The coach's charts: what the model may ask for (`ChartSpec`), what the
 * client draws (`ChatChartPayload`), and how a reply stores the charts it
 * showed. Client-safe and pure.
 *
 * The model picks a kind and, for some, a period or a category; every figure
 * comes from the user's own data on the server (`chat-charts.ts`), never from
 * the model. A stored reply keeps only the spec, in a marker, and the chart is
 * drawn again from current data when the conversation is opened.
 */

export const CHART_KINDS = [
  "spending_trend",
  "category_breakdown",
  "category_trend",
  "budget_status",
  "subscriptions",
  "forecast",
  "goal_progress",
  "net_worth",
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** No brackets or braces: the spec is stored inside `[[fc-chart:{…}]]`. */
const SAFE_TEXT = /^[^[\]{}]*$/;

export const chartSpecSchema = z.object({
  kind: z
    .enum(CHART_KINDS)
    .describe(
      "spending_trend: income and spending per month. category_breakdown: this month's spending by category. category_trend: one category's spending per month (needs category). budget_status: each budget against what was spent this month. subscriptions: recurring charges by monthly cost. forecast: projected income and spending for the coming months. goal_progress: each savings goal against its target. net_worth: net worth over time.",
    ),
  months: z
    .number()
    .int()
    .min(2)
    .max(12)
    .optional()
    .describe("How many months back for spending_trend, category_trend and net_worth."),
  category: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(SAFE_TEXT)
    .optional()
    .describe("The category's name, in the user's language, for category_trend."),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;

/** One of four shapes the client knows how to draw. */
export type ChartShape =
  | {
      type: "bars";
      /** `YYYY-MM` keys; the client names the months. */
      months: string[];
      series: ("in" | "out" | "spent")[];
      values: number[][];
      /** From this month on the bars are estimates. */
      projectedFrom?: number;
    }
  | { type: "list"; items: { key: string; label: string; value: number }[] }
  | { type: "bullets"; items: { key: string; label: string; value: number; target: number }[] }
  | { type: "line"; points: { date: string; value: number }[] };

export interface ChatChartPayload {
  spec: ChartSpec;
  /** The home currency every amount is in. */
  currency: string;
  /** Null when there is nothing to draw (no data, or the category wasn't found). */
  shape: ChartShape | null;
  /** Currencies left out for lack of a rate: the chart says it is partial. */
  unconverted: string[];
  /** Net worth: some past balances are worked out from transactions, not records. */
  estimated?: boolean;
  /** Drawn again from today's data when an old conversation was opened. */
  redrawn?: boolean;
  /** Set when the turn already showed as many charts as it may. */
  refused?: "limit";
}

/** How many charts one reply may show. */
export const MAX_CHARTS_PER_TURN = 2;

const PREFIX = "[[fc-chart:";
const MARKER = /\[\[fc-chart:(\{[^[\]]*\})\]\]/g;

export function chartMarker(spec: ChartSpec): string {
  return `${PREFIX}${JSON.stringify(spec)}]]`;
}

/**
 * Marker text the model wrote itself (quoting one, say) is not a chart: a word
 * joiner between the brackets keeps it from ever parsing as one. It is
 * invisible, and taken out again when the text is shown.
 */
const LITERAL = "[\u2060[fc-chart:";
const escapeLiteralMarkers = (text: string) => text.replaceAll(PREFIX, LITERAL);
const unescapeLiteralMarkers = (text: string) => text.replaceAll(LITERAL, PREFIX);

/** A message's parts as the page hands them to the chat. */
export type ChatPart = { type: "text"; text: string } | { type: "chart"; chart: ChatChartPayload };

export type StoredPart = { type: "text"; text: string } | { type: "chart"; spec: ChartSpec };

/** A stored reply as text and the charts between it; a malformed marker is dropped. */
export function splitChartMarkers(content: string): StoredPart[] {
  const parts: StoredPart[] = [];
  let at = 0;
  for (const m of content.matchAll(MARKER)) {
    const index = m.index ?? 0;
    const text = unescapeLiteralMarkers(content.slice(at, index));
    if (text.trim()) parts.push({ type: "text", text });
    at = index + m[0].length;
    const spec = parseSpec(m[1] ?? "");
    if (spec) parts.push({ type: "chart", spec });
  }
  const rest = unescapeLiteralMarkers(content.slice(at));
  if (rest.trim() || parts.length === 0) parts.push({ type: "text", text: rest });
  return parts;
}

/** The reply as the model reads it in the history: each chart as a short note. */
export function describeChartMarkers(content: string): string {
  return content.replace(MARKER, (_, json: string) => {
    const spec = parseSpec(json);
    return spec ? `(chart shown: ${spec.kind}${spec.category ? `, ${spec.category}` : ""})` : "";
  });
}

function parseSpec(json: string): ChartSpec | null {
  try {
    const parsed = chartSpecSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** How many things the chart shows, for the model's summary of it. */
export function shapeSize(shape: ChartShape | null): number {
  if (!shape) return 0;
  switch (shape.type) {
    case "bars":
      return shape.months.length;
    case "line":
      return shape.points.length;
    default:
      return shape.items.length;
  }
}

/**
 * A reply as stored: each step's text, and a marker where it showed a chart.
 * Only `show_chart` calls whose own result drew a chart leave a marker (matched
 * by call id: two identical calls can have one drawn and one refused). Marker
 * text in the model's own words is escaped, so it never turns into a chart.
 */
export function contentFromSteps(
  steps: readonly {
    content: readonly {
      type: string;
      text?: string;
      toolName?: string;
      toolCallId?: string;
      input?: unknown;
    }[];
    toolResults?: readonly { toolName?: string; toolCallId?: string; output?: unknown }[];
  }[],
): string {
  let out = "";
  // The model's text since the last chart, escaped as one run: a marker it
  // wrote split across parts (or steps) is caught as a whole.
  let text = "";
  const flush = () => {
    out += escapeLiteralMarkers(text);
    text = "";
  };
  for (const step of steps) {
    // By call id, not by input: three identical calls with the third refused
    // share an input, but only two were drawn.
    const drawn = new Set(
      (step.toolResults ?? [])
        .filter((r) => r.toolName === "show_chart" && (r.output as ChatChartPayload)?.shape)
        .map((r) => r.toolCallId),
    );
    for (const part of step.content) {
      if (part.type === "text" && part.text) text += part.text;
      else if (part.type === "tool-call" && part.toolName === "show_chart") {
        const spec = chartSpecSchema.safeParse(part.input);
        if (spec.success && part.toolCallId !== undefined && drawn.has(part.toolCallId)) {
          flush();
          out += `${out && !out.endsWith("\n") ? "\n\n" : ""}${chartMarker(spec.data)}\n\n`;
        }
      }
    }
  }
  flush();
  return out.trim();
}
