import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DebtPlanView } from "@/lib/debts/data";
import { simulatePayoff } from "@/lib/debts/payoff";
import en from "@/messages/en.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/debts/actions", () => ({ setDebtPlanMonthlyAction: async () => ({ ok: true }) }));
vi.mock("@/components/toaster", () => ({ useToast: () => ({}) }));

const { DebtPlanCard } = await import("./debt-plan-card");

const debt = (id: number, name: string, balanceCents: number, rateBps: number | null) => ({
  id,
  name,
  balanceCents,
  rateBps,
  minPaymentCents: null,
  currency: "EUR",
  expensive: (rateBps ?? 10_000) >= 600,
});

function render(over: Partial<DebtPlanView> = {}, monthlyCents = 50_000, readOnly = false) {
  const debts = over.debts ?? [debt(1, "Car", 600_000, 400), debt(2, "Card", 100_000, 2_000)];
  const view: DebtPlanView = {
    home: "EUR",
    debts,
    totalCents: debts.reduce((s, d) => s + d.balanceCents, 0),
    expensiveCents: 100_000,
    unconverted: 0,
    monthsOfData: 6,
    monthlySurplusCents: 100_000,
    suggestion: { cents: monthlyCents, minimumsCents: 0, source: "surplus" },
    chosenCents: null,
    plan: simulatePayoff(debts, monthlyCents),
    ...over,
  };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DebtPlanCard view={view} intlLocale="en-GB" readOnly={readOnly} />
    </NextIntlClientProvider>,
  );
}

describe("DebtPlanCard", () => {
  it("keeps the anchor other screens link to, and lists the debts as they are paid", () => {
    const out = render();
    expect(out).toContain('id="debt-plan"');
    const order = out.slice(out.indexOf("<ol"), out.indexOf("</ol>"));
    expect(order).toContain("Card");
    expect(order).toContain("Car<");
    expect(order.indexOf("Card")).toBeLessThan(order.indexOf("Car<"));
    expect(out).toContain(en.debts.timelineLabel);
    expect(out).toContain(en.debts.chartLabel);
  });

  it("draws no payoff for an amount that never gets there", () => {
    const out = render({}, 100);
    expect(out).toContain(en.debts.neverEnds);
    expect(out).not.toContain(en.debts.chartLabel);
    expect(out).not.toContain(en.debts.timelineLabel);
  });

  it("doesn't call the rest cheap when a debt is left out", () => {
    const cheap = { debts: [debt(1, "Car", 600_000, 400)], expensiveCents: 0 };
    const says = en.debts.cheapOnly.slice(0, 20);
    expect(render(cheap)).toContain(says);
    expect(render({ ...cheap, unconverted: 1 })).not.toContain(says);
  });

  it("leaves a guest nothing to save", () => {
    expect(render({}, 50_000, true)).not.toContain('type="submit"');
  });
});
