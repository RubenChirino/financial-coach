import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { daysBetween } from "@/lib/accounts/series";
import { buildInterestView, type RatePeriod } from "@/lib/interest/accrual";
import en from "@/messages/en.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/accounts/manual", () => ({ setAccountInterestAction: async () => ({ ok: true }) }));

const { InterestOverview } = await import("./interest-overview");

const TODAY = "2026-12-12";

function render(
  periods: RatePeriod[],
  catalogKey: string | null,
  readOnly = false,
  knownFrom = "2026-10-01",
) {
  const view = buildInterestView({
    currency: "USD",
    points: daysBetween("2026-10-01", TODAY).map((date) => ({
      date,
      balanceCents: 2_600_000,
      approximate: false,
    })),
    periods,
    balanceCents: 2_600_000,
    knownFrom,
    today: TODAY,
  })!;
  const rate = periods.at(-1)?.rateBps ?? null;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <InterestOverview
        view={view}
        account={{
          id: 1,
          name: "Wise",
          currency: "USD",
          interestRateBps: rate,
          interestCatalogKey: catalogKey,
        }}
        institutionName={null}
        intlLocale="en-GB"
        readOnly={readOnly}
      />
    </NextIntlClientProvider>,
  );
}

describe("InterestOverview", () => {
  it("opens on this month, with a bar per month and the rate's source", () => {
    const out = render([{ from: "2026-10-01", rateBps: 366 }], "wise-usd");
    expect(out).toContain("Returns in December 2026");
    for (const m of ["Oct", "Nov", "Dec", "Jan", "Jun"]) expect(out).toContain(`>${m}<`);
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain("3.66%");
    expect(out).toContain("Wise&#x27;s published rate");
    expect(out).toContain("Next 12 months");
    expect(out).toContain(en.bank.interest.change);
    // Months ahead are drawn hatched, as estimates.
    expect(out).toContain("repeating-linear-gradient");
  });

  it("says a rate the user changed is their own, and hides the button from guests", () => {
    const out = render([{ from: "2026-10-01", rateBps: 400 }], "wise-usd", true);
    expect(out).toContain("Entered by you (Wise)");
    expect(out).not.toContain(en.bank.interest.change);
  });

  it("says from when the balance is known if the rate is older", () => {
    const periods = [{ from: "2026-10-01", rateBps: 366 }];
    const known = "known before 1 December 2026";
    expect(render(periods, null, false, "2026-12-01")).toContain(known);
    expect(render(periods, null)).not.toContain("known before");
  });

  it("keeps a cleared rate's history and expects nothing more", () => {
    const out = render(
      [
        { from: "2026-10-01", rateBps: 366 },
        { from: "2026-12-01", rateBps: null },
      ],
      null,
    );
    expect(out).toContain(en.bank.interest.noRate);
    expect(out).not.toContain("Next 3 months");
    expect(out).toContain(en.bank.interest.set);
  });
});
