import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Progress } from "@/components/ui/progress";
import en from "@/messages/en.json";
import { Delta } from "./delta";
import { HeroAmount } from "./hero-amount";
import { joinParts, Money, moneyValueParts } from "./money";

function html(node: ReactNode): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

/** The text a screen reader gets: everything outside aria-hidden subtrees. */
function spoken(markup: string): string {
  const tokens = markup.split(/(<[^>]+>)/);
  let out = "";
  // Depth of open tags, and the depth at which an aria-hidden subtree began.
  let depth = 0;
  let hiddenAt = Number.POSITIVE_INFINITY;
  for (const token of tokens) {
    const isClose = token.startsWith("</");
    const isOpen = !isClose && token.startsWith("<") && !token.endsWith("/>");
    if (isOpen) {
      depth++;
      if (depth < hiddenAt && token.includes('aria-hidden="true"')) hiddenAt = depth;
    } else if (isClose) {
      if (depth === hiddenAt) hiddenAt = Number.POSITIVE_INFINITY;
      depth--;
    } else if (!token.startsWith("<") && depth < hiddenAt) {
      out += token;
    }
  }
  return out.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

describe("Delta", () => {
  it("draws a gain as ▲ and mint, and says it in words", () => {
    const out = html(<Delta ratio={0.089} intlLocale="en-GB" />);
    expect(out).toContain("text-gain");
    expect(out).toContain("<svg");
    expect(out).not.toContain("rotate-180");
    expect(spoken(out)).toBe("up 8.9%");
  });

  it("draws a loss as ▼ and coral", () => {
    const out = html(<Delta ratio={-0.024} intlLocale="en-GB" />);
    expect(out).toContain("text-loss");
    expect(out).toContain("rotate-180");
    expect(spoken(out)).toBe("down 2.4%");
  });

  it("is grey with no arrow when the change rounds to zero", () => {
    const out = html(<Delta ratio={0.0001} intlLocale="en-GB" />);
    expect(out).toContain("text-ink-3");
    expect(out).not.toContain("<svg");
    expect(spoken(out)).toBe("no change");
  });

  it("renders nothing for an unknown change", () => {
    expect(html(<Delta ratio={null} intlLocale="en-GB" />)).toBe("");
  });
});

describe("Money", () => {
  it("formats in its own currency until rates are loaded, marked sensitive", () => {
    const out = html(<Money cents={104_430} currency="EUR" intlLocale="es-ES" />);
    expect(out).toContain("sensitive");
    expect(spoken(out)).toBe("1044,30 €");
  });

  it("draws decimals and a trailing currency small with `minor`", () => {
    const out = html(<Money cents={104_430} currency="EUR" intlLocale="es-ES" minor />);
    expect(out).toMatch(/1044<span class="money-minor">,30 €<\/span>/);
  });

  it("keeps a prefix and suffix inside the blurred span", () => {
    const out = html(
      <Money cents={9_900} currency="EUR" intlLocale="en-GB" prefix="≈ " suffix="/mo" />,
    );
    expect(spoken(out)).toBe("≈ €99.00/mo");
  });
});

describe("moneyValueParts", () => {
  const usd = (cents: number, rate: number, round = false) =>
    joinParts(
      moneyValueParts({ cents, currency: "EUR", intlLocale: "en-US", round }, "USD", { USD: rate }),
    );

  it("rounds a converted amount once, to the precision shown", () => {
    // €1.00 at 1.496 is $1.496: whole dollars give $1, not $2 via 150 cents.
    expect(usd(100, 1.496, true)).toBe("$1");
    expect(usd(100, 1.496)).toBe("$1.50");
  });

  it("rounds a negative half cent away from zero, as Intl does", () => {
    expect(usd(-100, 1.125)).toBe("-$1.13");
  });

  it("keeps the stored currency when the rate is unknown", () => {
    const parts = moneyValueParts({ cents: 100, currency: "GBP", intlLocale: "en-GB" }, "USD", {});
    expect(joinParts(parts)).toBe("£1.00");
  });
});

describe("Progress", () => {
  it("keeps aria-valuenow in range and reads the real figure out", () => {
    const over = renderToStaticMarkup(<Progress value={1.2} label="Food" />);
    expect(over).toContain('aria-valuenow="100"');
    expect(over).toContain('aria-valuetext="120%"');
    const under = renderToStaticMarkup(<Progress value={-0.1} label="Food" />);
    expect(under).toContain('aria-valuenow="0"');
    expect(under).toContain('aria-valuetext="-10%"');
  });

  it("leaves aria-valuetext to the caller or out when in range", () => {
    expect(renderToStaticMarkup(<Progress value={0.5} label="Food" />)).not.toContain(
      "aria-valuetext",
    );
    expect(
      renderToStaticMarkup(<Progress value={1.2} label="Food" valueText="€1,200 of €1,000" />),
    ).toContain('aria-valuetext="€1,200 of €1,000"');
  });
});

describe("HeroAmount", () => {
  it("rolls each digit in its own column but reads the amount once", () => {
    const out = html(<HeroAmount cents={1_204_430} currency="EUR" intlLocale="es-ES" />);
    // 5 whole digits, each a column of 0–9.
    expect(out.match(/translate:0 -\d+em/g)).toHaveLength(5);
    expect(out).toContain("translate:0 -4em");
    expect(spoken(out)).toBe("12.044,30 €");
  });
});
