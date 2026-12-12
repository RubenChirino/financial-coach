import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AlertView } from "@/lib/investments/alerts";
import en from "@/messages/en.json";
import { AlertCard } from "./alerts-tab";

const drift: AlertView = {
  id: 1,
  kind: "rebalance",
  action: "rebalance",
  severity: "critical",
  origin: "rules",
  status: "open",
  securityId: null,
  symbol: null,
  name: null,
  sleeve: null,
  facts: [{ code: "drift", group: "equity", currentBps: 7200, targetBps: 6000, off: true }],
  stats: [],
  baseRates: [],
  sources: [],
  rationale: null,
  counterpoint: null,
  createdAt: 0,
  updatedAt: 0,
  statusAt: null,
};

function render(alert: AlertView) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <AlertCard alert={alert} home="EUR" intlLocale="en-GB" actions={null} />
    </NextIntlClientProvider>,
  );
}

describe("AlertCard", () => {
  it("marks a critical alert in red and draws each drift against its target", () => {
    const html = render(drift);
    expect(html).toContain("border-loss/40");
    expect(html).toContain("bg-loss-soft");
    // The bullet bar: current share filled, the target as a tick.
    expect(html).toContain("--warn");
    expect(html).toContain("width:72%");
    expect(html).toContain("left:60%");
  });

  it("draws each drift fact from its own figures", () => {
    const html = render({
      ...drift,
      facts: [
        { code: "drift", group: "equity", currentBps: 7200, targetBps: 6000, off: true },
        { code: "drift", group: "fixed_income", currentBps: 2500, targetBps: 4000, off: true },
      ],
    });
    expect(html).toContain("width:25%");
    expect(html).toContain("left:40%");
  });

  it("keeps an info alert neutral", () => {
    const html = render({ ...drift, severity: "info", facts: [] });
    expect(html).not.toContain("border-loss/40");
    expect(html).not.toContain("bg-loss-soft");
  });
});
