import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { QuantLine } from "@/lib/investments/analysis/quant";
import { REPLACE_REASONS } from "@/lib/investments/analysis/stability";
import type { PlanChange } from "@/lib/investments/last-run";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { ChangeCard, DataMeters, MarketBriefCard } from "./analysis-cards";
import { LineEvidence, viewKey } from "./line-evidence";

function render(node: ReactNode, locale: "en" | "es" = "en") {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : es} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

describe("MarketBriefCard", () => {
  const brief = {
    at: Date.UTC(2026, 10, 20),
    view: {
      regime: "stressed" as const,
      drivers: [
        {
          text: "Swings are larger than usual.",
          sources: [
            {
              kind: "market" as const,
              id: "M:us_hy_spread",
              key: "us_hy_spread",
              value: { value: 3.1, format: "points" as const },
            },
            { kind: "market" as const, id: "M:new", key: "new", value: null },
            {
              kind: "headline" as const,
              id: "N1",
              title: "Markets fall",
              url: "https://news.example.com/a",
              publisher: "Example",
              publishedAt: Date.UTC(2026, 10, 19),
            },
          ],
        },
      ],
    },
  };

  it("shows each statement with its data and headlines, labelled in the page's language", () => {
    const html = render(<MarketBriefCard brief={brief} intlLocale="es-ES" />, "es");
    expect(html).toContain("En tensión");
    expect(html).toContain("3,1 puntos");
    // A fact this version has no name for still shows.
    expect(html).toContain("Dato de mercado");
    expect(html).toContain('href="https://news.example.com/a"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

describe("DataMeters", () => {
  it("says how much of the data was current and what it cost of the day's calls", () => {
    const data = { total: 10, fresh: 8, stale: ["AAA", "BBB"], calls: { used: 12, left: 4 } };
    const html = render(<DataMeters data={data} />);
    expect(html).toContain("width:80%");
    expect(html).toContain("8 of 10");
    expect(html).toContain("AAA, BBB.");
    expect(html).toContain("width:75%");
    expect(html).toContain("12 of 16");
  });

  it("says so when the day's calls were already spent", () => {
    const data = { total: 10, fresh: 10, stale: [], calls: { used: 0, left: 0 } };
    expect(render(<DataMeters data={data} />)).toContain("No calls were left that day");
  });

  it("counts every instrument left out, named or not", () => {
    const stale = ["A", "B", "C", "D", "E", "F", "G"];
    const html = render(<DataMeters data={{ total: 40, fresh: 30, stale, calls: null }} />);
    expect(html).toContain("A, B, C, D, E, F and 4 more.");
    expect(html).not.toContain("calls");
  });
});

describe("ChangeCard", () => {
  const change = (over: Partial<PlanChange>): PlanChange => ({
    decision: "replace",
    reason: "sleeve_moved",
    worth: null,
    lines: [{ symbol: "CASH", beforeBps: 0, afterBps: 600 }],
    ...over,
  });
  const card = (over: Partial<PlanChange>) =>
    render(<ChangeCard change={change(over)} intlLocale="en-GB" />);

  it("gives a reason for every kind of change", () => {
    for (const reason of REPLACE_REASONS) {
      expect(card({ reason })).toContain(
        en.investments.ui.recs.change.replaced[reason].replaceAll("'", "&#x27;"),
      );
    }
  });

  it("has no before and after for a first plan", () => {
    expect(card({})).toContain("6.0%");
    expect(card({ reason: "first" })).not.toContain("6.0%");
  });

  it("says why a change wasn't made", () => {
    const html = card({ decision: "keep", reason: null, worth: { gainBps: 4, costBps: 12 } });
    expect(html).toContain("0.04%");
    expect(html).toContain("0.12%");
    expect(html).toContain("What it would have moved");
    expect(card({ decision: "keep", reason: null, lines: [] })).toContain("the same plan");
  });
});

describe("LineEvidence", () => {
  const quant = (over: Partial<QuantLine>): QuantLine => ({
    score: null,
    factors: [],
    z: {},
    ai: null,
    riskShare: null,
    ...over,
  });
  const block = (over: Partial<QuantLine>) =>
    render(<LineEvidence quant={quant(over)} weightBps={500} intlLocale="en-GB" />);

  it("draws a score above average to the right and one below to the left", () => {
    const html = block({ z: { momentum: 1.5, trend: -0.6 } });
    expect(html).toMatch(/left-1\/2 rounded-r" style="width:25%/);
    expect(html).toMatch(/right-1\/2 rounded-l" style="width:10%/);
    expect(html).toContain("+1.5");
    expect(html).toContain("-0.6");
  });

  it("puts the share of risk next to the share of the plan", () => {
    const html = block({ riskShare: 0.12 });
    expect(html).toContain("5.0%");
    expect(html).toContain("12.0%");
  });

  it("draws no bar for a line that takes risk away", () => {
    const html = block({ riskShare: -0.02 });
    expect(html).toContain("width:0%");
    expect(html).toContain("-2.0%");
  });

  it("shows the AI's view with its confidence, and nothing without evidence", () => {
    const html = block({ ai: { view: 1, confidence: 0.6 } });
    expect(html).toContain("Somewhat favourable");
    expect(html).toContain("Confidence 60%");
    expect(block({})).toBe("");
  });

  it("puts the scale in words", () => {
    expect([-2, -1, 0, 1, 2].map(viewKey)).toEqual([
      "muchWorse",
      "worse",
      "neutral",
      "better",
      "muchBetter",
    ]);
  });
});
