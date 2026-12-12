import { describe, expect, it } from "vitest";
import {
  type ChatChartPayload,
  chartMarker,
  chartSpecSchema,
  contentFromSteps,
  describeChartMarkers,
  splitChartMarkers,
} from "./chart-spec";

const drawn = (spec: object): ChatChartPayload =>
  ({
    spec,
    currency: "EUR",
    unconverted: [],
    shape: { type: "list", items: [{ key: "1", label: "A", value: 100 }] },
  }) as ChatChartPayload;

describe("chart specs", () => {
  it("rejects a kind it doesn't know and a category that could break the marker", () => {
    expect(chartSpecSchema.safeParse({ kind: "crypto_prices" }).success).toBe(false);
    expect(chartSpecSchema.safeParse({ kind: "category_trend", category: "a]]b" }).success).toBe(
      false,
    );
    expect(chartSpecSchema.safeParse({ kind: "spending_trend", months: 40 }).success).toBe(false);
    expect(
      chartSpecSchema.safeParse({ kind: "category_trend", category: "Cafés", months: 6 }).success,
    ).toBe(true);
  });

  it("splits a stored reply into its text and charts, in order", () => {
    const content = `Look at this.\n\n${chartMarker({ kind: "spending_trend" })}\n\nAnd this:\n\n${chartMarker({ kind: "category_trend", category: "Cafés" })}`;
    expect(splitChartMarkers(content)).toEqual([
      { type: "text", text: "Look at this.\n\n" },
      { type: "chart", spec: { kind: "spending_trend" } },
      { type: "text", text: "\n\nAnd this:\n\n" },
      { type: "chart", spec: { kind: "category_trend", category: "Cafés" } },
    ]);
  });

  it("drops a marker whose spec is not valid, and keeps plain text whole", () => {
    expect(splitChartMarkers('Hi [[fc-chart:{"kind":"nope"}]] there')).toEqual([
      { type: "text", text: "Hi " },
      { type: "text", text: " there" },
    ]);
    expect(splitChartMarkers("No charts [[here]].")).toEqual([
      { type: "text", text: "No charts [[here]]." },
    ]);
  });

  it("tells the model in the history which chart was shown, without its data", () => {
    const content = `Here.\n\n${chartMarker({ kind: "category_trend", category: "Cafés" })}`;
    expect(describeChartMarkers(content)).toBe("Here.\n\n(chart shown: category_trend, Cafés)");
  });
});

describe("contentFromSteps", () => {
  it("stores the text with a marker where a drawn chart was shown", () => {
    const spec = { kind: "subscriptions" };
    const content = contentFromSteps([
      {
        content: [
          { type: "text", text: "Your subscriptions:" },
          { type: "tool-call", toolName: "show_chart", toolCallId: "c1", input: spec },
        ],
        toolResults: [{ toolName: "show_chart", toolCallId: "c1", output: drawn(spec) }],
      },
      { content: [{ type: "text", text: "Gym is the biggest." }] },
    ]);
    expect(content).toBe(
      `Your subscriptions:\n\n${chartMarker({ kind: "subscriptions" })}\n\nGym is the biggest.`,
    );
  });

  it("leaves no marker for a chart that had nothing to draw or was refused", () => {
    const spec = { kind: "goal_progress" };
    const empty = { ...drawn(spec), shape: null };
    const content = contentFromSteps([
      {
        content: [
          { type: "tool-call", toolName: "show_chart", toolCallId: "c1", input: spec },
          {
            type: "tool-call",
            toolName: "show_chart",
            toolCallId: "c2",
            input: { kind: "net_worth" },
          },
        ],
        toolResults: [
          { toolName: "show_chart", toolCallId: "c1", output: empty },
          {
            toolName: "show_chart",
            toolCallId: "c2",
            output: { ...drawn({ kind: "net_worth" }), shape: null, refused: "limit" },
          },
        ],
      },
      { content: [{ type: "text", text: "You have no goals yet." }] },
    ]);
    expect(content).toBe("You have no goals yet.");
  });

  it("matches each call to its own result: of three identical calls, the refused one leaves none", () => {
    const spec = { kind: "net_worth" };
    const call = (id: string) => ({
      type: "tool-call",
      toolName: "show_chart",
      toolCallId: id,
      input: spec,
    });
    const content = contentFromSteps([
      {
        content: [call("a"), call("b"), call("c")],
        toolResults: [
          { toolName: "show_chart", toolCallId: "a", output: drawn(spec) },
          { toolName: "show_chart", toolCallId: "b", output: drawn(spec) },
          {
            toolName: "show_chart",
            toolCallId: "c",
            output: { ...drawn(spec), shape: null, refused: "limit" },
          },
        ],
      },
    ]);
    expect(splitChartMarkers(content).filter((p) => p.type === "chart")).toHaveLength(2);
  });

  it("puts each chart where it was called, whatever order the results came in", () => {
    const call = (id: string, spec: { kind: string }) => ({
      type: "tool-call",
      toolName: "show_chart",
      toolCallId: id,
      input: spec,
    });
    const [subs, goals, worth] = [
      { kind: "subscriptions" },
      { kind: "goal_progress" },
      { kind: "net_worth" },
    ] as const;
    const content = contentFromSteps([
      {
        content: [
          { type: "text", text: "Subscriptions:" },
          call("a", subs),
          { type: "text", text: "Goals:" },
          call("b", goals),
          { type: "text", text: "Net worth:" },
          call("c", worth),
        ],
        toolResults: [
          { toolName: "show_chart", toolCallId: "c", output: drawn(worth) },
          { toolName: "show_chart", toolCallId: "a", output: drawn(subs) },
          {
            toolName: "show_chart",
            toolCallId: "b",
            output: { ...drawn(goals), shape: null, refused: "limit" },
          },
        ],
      },
    ]);
    const parts = splitChartMarkers(content).map((p) =>
      p.type === "text" ? p.text.trim().replace(/\s+/g, " ") : p.spec.kind,
    );
    expect(parts).toEqual(["Subscriptions:", "subscriptions", "Goals:Net worth:", "net_worth"]);
  });

  it("keeps marker text split across parts and steps as text", () => {
    const marker = chartMarker({ kind: "net_worth" });
    const cut = marker.indexOf("fc-chart:");
    const refused = { kind: "subscriptions" } as const;
    const content = contentFromSteps([
      {
        content: [
          { type: "text", text: `Quoted: ${marker.slice(0, cut)}` },
          { type: "tool-call", toolName: "show_chart", toolCallId: "x", input: refused },
        ],
        toolResults: [
          {
            toolName: "show_chart",
            toolCallId: "x",
            output: { ...drawn(refused), shape: null, refused: "limit" },
          },
        ],
      },
      { content: [{ type: "text", text: `${marker.slice(cut)} done.` }] },
    ]);
    expect(splitChartMarkers(content)).toEqual([{ type: "text", text: `Quoted: ${marker} done.` }]);
  });

  it("keeps marker text the model wrote as text, never a chart", () => {
    const quoted = `A marker looks like ${chartMarker({ kind: "net_worth" })}.`;
    const content = contentFromSteps([{ content: [{ type: "text", text: quoted }] }]);
    expect(splitChartMarkers(content)).toEqual([{ type: "text", text: quoted }]);
    expect(describeChartMarkers(content)).not.toContain("chart shown");
  });
});
