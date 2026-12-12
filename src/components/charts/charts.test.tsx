import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { AreaLine } from "./area-line";
import { Bars } from "./bars";
import { Bullet } from "./bullet";
import { CalendarHeatmap } from "./calendar-heatmap";
import { ChartFrame } from "./chart-frame";
import { Donut } from "./donut";
import { HeroChart, HeroFigure, HeroRangeSelector, HeroScrubProvider } from "./hero-chart";
import { LiquidGauge } from "./liquid-gauge";
import { MultiLine } from "./multi-line";
import { SeriesSummary } from "./series-summary";
import { StackedArea } from "./stacked-area";
import { Timeline } from "./timeline";
import { trendTone } from "./tone";
import { Treemap } from "./treemap";
import { Waterfall } from "./waterfall";

const html = (node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );

describe("ChartFrame", () => {
  it("hides the drawing from screen readers and gives them a summary and a table", () => {
    const out = html(
      <ChartFrame
        title="Net worth"
        summary="From €1 to €2."
        table={{ columns: ["Date", "Value"], rows: [{ key: "a", cells: ["1 Dec", "€1"] }] }}
      >
        <svg />
      </ChartFrame>,
    );
    expect(out).toContain('<figcaption class="sr-only">Net worth</figcaption>');
    expect(out).toContain('<p class="sr-only">From €1 to €2.</p>');
    expect(out).toContain('<div aria-hidden="true"><svg></svg></div>');
    expect(out).toContain("<summary");
    expect(out).toContain("Show data");
    expect(out).toContain('<th scope="row"');
  });

  it("shows the not-enough-data state instead when empty", () => {
    const out = html(
      <ChartFrame title="Net worth" empty>
        <svg data-chart />
      </ChartFrame>,
    );
    expect(out).toContain("Not enough data yet");
    expect(out).not.toContain("data-chart");
  });

  it("leaves readable charts (with links) in the accessibility tree", () => {
    const out = html(
      <ChartFrame title="Top merchants" readable>
        <a href="/x">Shop</a>
      </ChartFrame>,
    );
    expect(out).not.toContain("aria-hidden");
  });
});

describe("SeriesSummary", () => {
  it("names start, end, low and high as amounts", () => {
    const out = html(
      <SeriesSummary values={[100_00, 80_00, 140_00, 120_00]} currency="EUR" intlLocale="en-GB" />,
    );
    // The text between the tags (split, not replaced: nothing is sanitized here).
    const text = out.split(/<[^>]*>/).join("");
    expect(text).toContain("From €100.00");
    expect(text).toContain("to €120.00");
    expect(text).toContain("Lowest €80.00, highest €140.00.");
  });
});

describe("AreaLine", () => {
  it("draws a stretched line with a non-scaling stroke and an end dot", () => {
    const out = html(<AreaLine values={[1, 3, 2, 5]} />);
    expect(out).toContain('preserveAspectRatio="none"');
    expect(out).toContain('vector-effect="non-scaling-stroke"');
    expect(out).toContain("animate-pulse-dot");
  });

  it("draws nothing with fewer than two points", () => {
    expect(html(<AreaLine values={[1]} />)).toBe("");
  });

  it("moves the dot to the scrubbed point and stops pulsing", () => {
    const out = html(<AreaLine values={[1, 3, 2, 5]} activeIndex={1} />);
    expect(out).toContain("left:33.33");
    expect(out).not.toContain("animate-pulse-dot");
  });
});

describe("Bars", () => {
  const bars = (values: number[][]) =>
    html(
      <Bars
        categories={[
          { key: "n", label: "Nov" },
          { key: "d", label: "Dec" },
        ]}
        series={[
          { key: "in", label: "In", tone: "gain" },
          { key: "out", label: "Out", tone: "loss" },
        ]}
        values={values}
      />,
    );
  const zeroLine = (out: string) => {
    const line = out.match(/<span data-zero-line="" class="([^"]*)" style="([^"]*)"/);
    // Hidden with the amounts: its height is their ratio.
    expect(line?.[1] ?? "sensitive-shape").toContain("sensitive-shape");
    return line?.[2];
  };

  it("hatches estimates and makes room for their likely range", () => {
    const out = html(
      <Bars
        categories={[
          { key: "n", label: "Nov" },
          { key: "d", label: "Dec" },
        ]}
        series={[{ key: "out", label: "Out", tone: "hub" }]}
        values={[[100], [100]]}
        projectedFrom={1}
        ranges={[[], [[50, 200]]]}
      />,
    );
    expect(out.match(/repeating-linear-gradient/g)).toHaveLength(1);
    expect(out.match(/data-range=""[^>]*style="([^"]*)"/)?.[1]).toBe("bottom:25%;height:75%");
    expect(out).toContain("bottom:0%;height:50%");
  });

  it("draws a zero line where zero falls when values go negative", () => {
    // Range −300..300: zero sits halfway up.
    expect(
      zeroLine(
        bars([
          [300, -200],
          [100, -300],
        ]),
      ),
    ).toBe("bottom:50%");
    // Range −100..300: zero is a quarter of the way up.
    expect(
      zeroLine(
        bars([
          [300, -100],
          [100, 0],
        ]),
      ),
    ).toBe("bottom:25%");
  });

  it("hides a waterfall's zero line with its bars", () => {
    const steps = [
      { key: "in", label: "In", value: 100 },
      { key: "out", label: "Out", value: -200 },
    ];
    expect(zeroLine(html(<Waterfall steps={steps} />))).toBe("bottom:50%");
  });

  it("has no zero line when nothing is negative", () => {
    expect(
      bars([
        [300, 200],
        [100, 0],
      ]),
    ).not.toContain("data-zero-line");
  });
});

describe("Timeline", () => {
  it("keeps a full-range item's name inside its bar, bounded by it", () => {
    const out = html(
      <Timeline
        intlLocale="en-GB"
        from="2026-01-01"
        to="2026-12-31"
        items={[
          { key: "a", label: "Year abroad", start: "2026-01-01", end: "2026-12-31", tone: 1 },
        ]}
      />,
    );
    expect(out).toContain("text-abyss");
    expect(out).toContain("left:calc(0% + 0.5rem);max-width:calc(100% - 1rem)");
  });

  it("puts a short item's name after its bar, and near the end before it", () => {
    const out = html(
      <Timeline
        intlLocale="en-GB"
        from="2026-01-01"
        to="2026-12-31"
        items={[
          { key: "a", label: "Lisbon", start: "2026-02-12", end: "2026-02-16", tone: 1 },
          { key: "b", label: "Paris", start: "2026-12-18", end: "2026-12-23", tone: 2 },
        ]}
      />,
    );
    expect(out).toMatch(/left:calc\(max\(12\.\d+%, [\d.]+% \+ 0\.75rem\) \+ 0\.5rem\)/);
    expect(out).toMatch(/right:calc\(3\.8\d*% \+ 0\.5rem\)/);
  });
});

describe("Timeline ticks", () => {
  const labels = (from: string, to: string) =>
    [
      ...html(<Timeline intlLocale="en-GB" from={from} to={to} items={[]} />).matchAll(
        /text-ink-3[^>]*>([^<]+)</g,
      ),
    ].map((m) => m[1]);

  it("names every month of a year, and fewer on a long range", () => {
    expect(labels("2026-01-01", "2026-12-31")).toHaveLength(11);
    expect(labels("2026-12-01", "2028-12-01")).toEqual([
      "2027",
      "Apr",
      "Jul",
      "Oct",
      "2028",
      "Apr",
      "Jul",
      "Oct",
    ]);
    expect(labels("2026-12-01", "2046-12-01")).toEqual(["2030", "2035", "2040", "2045"]);
  });
});

describe("StackedArea", () => {
  it("stacks the series from zero on one time scale", () => {
    const out = html(
      <StackedArea
        height={104}
        tones={[1, 2]}
        points={[
          { x: 0, values: [60, 40] },
          { x: 1, values: [60, 0] },
          { x: 4, values: [0, 0] },
        ]}
      />,
    );
    // Total 100 at the top (y 4), 60 under it, both meeting once the second is paid.
    expect(out).toContain('d="M0,44L250,44L1000,104"');
    expect(out).toContain('d="M0,4L250,44L1000,104"');
  });

  it("draws nothing from a single moment", () => {
    expect(html(<StackedArea tones={[1]} points={[{ x: 0, values: [5] }]} />)).toBe("");
  });
});

describe("Treemap", () => {
  it("keeps names and figures of tiles too small to label for screen readers", () => {
    const out = html(
      <Treemap
        items={[
          { key: "big", label: "MSCI World", value: 1000, tone: 1 },
          { key: "tiny", label: "Apple", value: 5, tone: 2, display: "€0.05" },
        ]}
      />,
    );
    expect(out).toContain('<span class="sr-only">Apple €0.05</span>');
    expect(out).toContain(">MSCI World</span>");
  });
});

describe("Donut", () => {
  it("lists each share as a percentage", () => {
    const out = html(
      <Donut
        intlLocale="en-GB"
        segments={[
          { key: "a", label: "Rent", value: 75, tone: 1 },
          { key: "b", label: "Food", value: 25, tone: 2 },
        ]}
      />,
    );
    expect(out).toContain("75%");
    expect(out).toContain("25%");
  });
});

describe("Bullet", () => {
  const fill = (out: string) => out.match(/background:var\(--(\w+)\)/)?.[1];
  it("is coral over budget, amber ahead of pace, mint otherwise", () => {
    expect(fill(html(<Bullet value={120} target={100} />))).toBe("loss");
    expect(fill(html(<Bullet value={60} target={100} pace={50} />))).toBe("warn");
    expect(fill(html(<Bullet value={40} target={100} pace={50} />))).toBe("gain");
  });
});

describe("LiquidGauge", () => {
  it("clips the water to the vessel and clamps the value", () => {
    const out = html(<LiquidGauge value={1.4} />);
    expect(out).toContain("<clipPath");
    // Full: the level sits at the top (2) and the water is flat.
    expect(out).toContain("M0,2.00Q12.5,2.00");
  });
});

describe("Hero", () => {
  const ranges = {
    "1W": {
      points: [
        { date: "2026-12-02", value: 100_00 },
        { date: "2026-12-09", value: 110_00 },
      ],
    },
    "1M": {
      points: [
        { date: "2026-11-09", value: 80_00 },
        { date: "2026-12-09", value: 110_00 },
      ],
    },
    "1Y": { points: [{ date: "2026-12-09", value: 110_00 }] },
  };
  const hero = (node: ReactNode) =>
    html(
      <HeroScrubProvider ranges={ranges} defaultRange="1M" currency="EUR" intlLocale="en-GB">
        {node}
      </HeroScrubProvider>,
    );

  it("offers only ranges with at least two points, with spoken names", () => {
    const out = hero(<HeroRangeSelector />);
    expect(out).toContain('value="1W"');
    expect(out).toContain('value="1M"');
    expect(out).not.toContain('value="1Y"');
    expect(out).toContain('aria-label="Past week"');
  });

  it("shows the latest value and the change over the range", () => {
    const text = hero(<HeroFigure current={0} />).replace(/<[^>]+>/g, " ");
    expect(text).toContain("€110.00");
    expect(text).toContain("+€30.00");
    expect(text).toContain("Past month");
  });

  it("can pin today's figure at rest, when the chart's last day isn't today", () => {
    const text = hero(<HeroFigure current={123_00} pinCurrent />).replace(/<[^>]+>/g, " ");
    expect(text).toContain("€123.00");
    expect(text).not.toContain("€110.00");
  });

  it("shows no change when the range's return is unavailable", () => {
    const text = html(
      <HeroScrubProvider
        ranges={{ "1M": { ...ranges["1M"], points: ranges["1M"]?.points ?? [], change: null } }}
        defaultRange="1M"
        currency="EUR"
        intlLocale="en-GB"
      >
        <HeroFigure current={0} />
      </HeroScrubProvider>,
    ).replace(/<[^>]+>/g, " ");
    expect(text).toContain("€110.00");
    expect(text).not.toContain("+€30.00");
  });

  it("is a keyboard slider that reads the date and amount", () => {
    const out = hero(<HeroChart title="Net worth" />);
    expect(out).toContain('role="slider"');
    expect(out).toContain('aria-valuenow="1"');
    expect(out).toContain('aria-valuetext="9 Dec 2026: €110.00"');
  });
});

describe("CalendarHeatmap", () => {
  const labels = (weekStartsOn: 0 | 1) =>
    [
      ...html(
        <CalendarHeatmap
          from="2026-12-01"
          to="2026-12-09"
          levels={{ "2026-12-02": 3, "2026-12-03": -2 }}
          intlLocale="en-GB"
          weekStartsOn={weekStartsOn}
        />,
      ).matchAll(/leading-none">([^<]*)</g),
    ].map((m) => m[1]);

  it("labels the rows from the day the week starts on", () => {
    expect(labels(1)).toEqual(["M", "", "W", "", "F", "", "S"]);
    expect(labels(0)).toEqual(["S", "", "T", "", "T", "", "S"]);
  });

  it("colours saved days mint and overspent days coral", () => {
    const out = html(
      <CalendarHeatmap
        from="2026-12-01"
        to="2026-12-09"
        levels={{ "2026-12-02": 3, "2026-12-03": -2 }}
        intlLocale="en-GB"
      />,
    );
    expect(out).toMatch(/data-day="2026-12-02" class="[^"]*bg-gain\/70/);
    expect(out).toMatch(/data-day="2026-12-03" class="[^"]*bg-loss\/45/);
  });
});

describe("trendTone", () => {
  it("is gain when a series ends at or above its start", () => {
    expect(trendTone([5, 3, 5])).toBe("gain");
    expect(trendTone([5, 8, 4])).toBe("loss");
  });
});

describe("MultiLine", () => {
  it("draws a line per series with two points, a reference and a legend", () => {
    const html = renderToStaticMarkup(
      <MultiLine
        reference={1}
        series={[
          {
            key: "a",
            label: "Plan",
            tone: "hub",
            points: [
              { x: 0, y: 1 },
              { x: 10, y: 1.2 },
            ],
          },
          {
            key: "b",
            label: "Index",
            tone: "ink",
            dashed: true,
            points: [
              { x: 5, y: 1 },
              { x: 10, y: 1.1 },
            ],
          },
          { key: "c", label: "Lonely", tone: "gain", points: [{ x: 5, y: 1 }] },
        ]}
      />,
    );
    expect(html.match(/<path /g)).toHaveLength(2);
    expect(html).toContain("<line");
    expect(html).toContain("Plan");
    expect(html).not.toContain("Lonely");
  });

  it("renders nothing without a line to draw", () => {
    expect(
      renderToStaticMarkup(
        <MultiLine series={[{ key: "a", label: "x", tone: "hub", points: [] }]} />,
      ),
    ).toBe("");
  });
});
