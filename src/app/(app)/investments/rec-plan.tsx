"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseCents, toInputNumber } from "@/lib/investments/input";
import type { RecLine, TierOrders, TierProjection } from "@/lib/investments/recommendations";
import type { SleeveWeights } from "@/lib/investments/tiers";
import { BPS, SLEEVES, type Sleeve } from "@/lib/investments/types";
import { Field, FormError, useErrorText } from "./fields";
import { fmtPct, fmtUnits } from "./format";

/** The plan as a whole: its mix, today's orders and where it could go. */

export const SLEEVE_COLOR: Readonly<Record<Sleeve, string>> = {
  core_equity: "var(--brand-primary)",
  satellite: "var(--creative-pink)",
  fixed_income: "var(--success)",
  real_assets: "var(--warning)",
  cash: "var(--border-strong)",
};

function CardTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <h3 className="text-[13px] font-semibold">{children}</h3>
      {sub ? (
        <p className="mt-0.5 text-[12px] leading-snug text-[color:var(--text-tertiary)]">{sub}</p>
      ) : null}
    </div>
  );
}

export function CompositionCard({
  weights,
  intlLocale,
}: {
  weights: SleeveWeights;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs");
  const label = SLEEVES.map(
    (s) => `${t(`sleeves.${s}`)} ${fmtPct(weights[s] / BPS, intlLocale, false)}`,
  ).join(", ");
  return (
    <section className="coin-card p-4">
      <CardTitle sub={t("composition.sub")}>{t("composition.title")}</CardTitle>
      <div
        role="img"
        aria-label={label}
        className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full bg-[color:var(--surface-app)]"
      >
        {SLEEVES.filter((s) => weights[s] > 0).map((s) => (
          <div
            key={s}
            className="h-full"
            style={{ width: `${(weights[s] / BPS) * 100}%`, background: SLEEVE_COLOR[s] }}
          />
        ))}
      </div>
      <ul className="mt-3 grid gap-1.5">
        {SLEEVES.map((s) => (
          <li key={s} className="flex items-center justify-between gap-3 text-[13px]">
            <span className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: SLEEVE_COLOR[s] }}
              />
              <span className="truncate">{t(`sleeves.${s}`)}</span>
            </span>
            <span className="font-medium tabular-nums">
              {fmtPct(weights[s] / BPS, intlLocale, false)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface OrdersProps {
  orders: TierOrders;
  lines: readonly RecLine[];
  home: string;
  intlLocale: string;
  /** True while showing a typed amount instead of the sizing's. */
  custom: boolean;
  pending: boolean;
  onPreview: (amountCents: number) => void;
  onReset: () => void;
}

export function OrdersCard({
  orders,
  lines,
  home,
  intlLocale,
  custom,
  pending,
  onPreview,
  onReset,
}: OrdersProps) {
  const t = useTranslations("investments.ui.recs.orders");
  const errorText = useErrorText();
  // Outside a custom preview the field shows the suggested amount, so going
  // back to it (or a refresh dropping the preview) resets what was typed.
  const suggested = custom ? null : toInputNumber(orders.newMoneyCents / 100, 2, intlLocale);
  const [amount, setAmount] = useState(suggested ?? "");
  const [synced, setSynced] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  if (suggested !== synced) {
    setSynced(suggested);
    if (suggested !== null) {
      setAmount(suggested);
      setError(null);
    }
  }
  const symbols = new Map(lines.map((l) => [l.listingId, l.symbol]));
  const extraSells = orders.sells.filter((s) => !symbols.has(s.listingId));
  const money = (cents: number) => (
    <ConvertedAmount cents={cents} currency={home} intlLocale={intlLocale} />
  );
  const units = (unitsE8: number) => (
    <PrivacyAmount value={fmtUnits(Math.abs(unitsE8), intlLocale)} />
  );

  function submit() {
    const cents = parseCents(amount);
    if (cents === undefined || cents < 0) {
      setError("invalid_number");
      return;
    }
    setError(null);
    onPreview(cents);
  }

  return (
    <section className="coin-card p-4">
      <CardTitle
        sub={t.rich("sub", {
          fresh: () => money(orders.newMoneyCents),
          held: () => money(orders.currentCents),
        })}
      >
        {t("title")}
      </CardTitle>

      {orders.lines.length === 0 ? (
        <p className="mt-3 text-[13px] text-[color:var(--text-secondary)]">{t("noLines")}</p>
      ) : orders.totalCents === 0 ? (
        <p className="mt-3 text-[13px] text-[color:var(--text-secondary)]">{t("nothing")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
                <th className="pb-1.5 font-semibold">{t("instrument")}</th>
                <th className="pb-1.5 text-right font-semibold">{t("target")}</th>
                <th className="pb-1.5 text-right font-semibold">{t("held")}</th>
                <th className="pb-1.5 text-right font-semibold">{t("order")}</th>
              </tr>
            </thead>
            <tbody>
              {orders.lines.map((o) => (
                <tr key={o.listingId} className="border-t border-[color:var(--border-default)]">
                  <td className="py-2 font-mono text-[12.5px]">
                    {symbols.get(o.listingId) ?? `#${o.listingId}`}
                  </td>
                  <td className="py-2 text-right tabular-nums">{money(o.targetCents)}</td>
                  <td className="py-2 text-right tabular-nums">{money(o.currentCents)}</td>
                  <td className="py-2 text-right">
                    {o.orderUnitsE8 > 0 ? (
                      <span className="font-medium text-[color:var(--success)]">
                        {t.rich("buy", {
                          units: () => units(o.orderUnitsE8),
                          amount: () => money(o.orderCents),
                        })}
                      </span>
                    ) : o.orderUnitsE8 < 0 ? (
                      <span className="font-medium text-[color:var(--error)]">
                        {t.rich("sell", {
                          units: () => units(o.orderUnitsE8),
                          amount: () => money(-o.orderCents),
                        })}
                      </span>
                    ) : o.dropped ? (
                      <span className="text-[12px] text-[color:var(--text-tertiary)]">
                        {t(`dropped.${o.dropped}`)}
                      </span>
                    ) : (
                      <span className="text-[color:var(--text-tertiary)]">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {extraSells.map((s) => (
                <tr
                  key={`sell-${s.listingId}`}
                  className="border-t border-[color:var(--border-default)]"
                >
                  <td className="py-2 font-mono text-[12.5px]">{s.symbol}</td>
                  <td className="py-2 text-right tabular-nums">—</td>
                  <td className="py-2 text-right tabular-nums">—</td>
                  <td className="py-2 text-right font-medium text-[color:var(--error)]">
                    {t.rich("sell", {
                      units: () => units(s.unitsE8),
                      amount: () => money(s.cents),
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <dl className="mt-3 grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-2">
        <SummaryRow label={t("buys")}>{money(orders.buysCents)}</SummaryRow>
        {orders.sellsCents > 0 ? (
          <SummaryRow label={t("sells")}>{money(orders.sellsCents)}</SummaryRow>
        ) : null}
        <SummaryRow label={t("cash")}>{money(orders.cashCents)}</SummaryRow>
        {orders.outsidePlanCents > 0 ? (
          <SummaryRow label={t("outside")}>{money(orders.outsidePlanCents)}</SummaryRow>
        ) : null}
      </dl>
      <p className="mt-2 text-[12px] leading-snug text-[color:var(--text-tertiary)]">
        {t("cashHint")}
      </p>

      <form
        className="mt-4 flex flex-wrap items-end gap-2 border-t border-[color:var(--border-default)] pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field id="inv-recs-amount" label={t("tryAmount", { currency: home })} className="w-44">
          <Input
            id="inv-recs-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null}
          {t("recalculate")}
        </Button>
        {custom ? (
          <Button type="button" variant="ghost" onClick={onReset} disabled={pending}>
            {t("reset")}
          </Button>
        ) : null}
        <div className="basis-full">
          <FormError message={error ? errorText(error) : null} />
        </div>
      </form>
    </section>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[color:var(--text-tertiary)]">{label}</dt>
      <dd className="font-medium tabular-nums">{children}</dd>
    </div>
  );
}

export function ProjectionCard({
  projection: p,
  home,
  intlLocale,
}: {
  projection: TierProjection;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs.projection");
  const money = (cents: number) => (
    <ConvertedAmount cents={cents} currency={home} intlLocale={intlLocale} round />
  );
  const pct = (v: number, signed = false) => fmtPct(v, intlLocale, signed);
  const sub = p.illustrative
    ? t.rich("illustrative", { start: () => money(p.startCents) })
    : p.monthlyCents > 0
      ? t.rich("startMonthly", {
          start: () => money(p.startCents),
          monthly: () => money(p.monthlyCents),
        })
      : t.rich("start", { start: () => money(p.startCents) });
  return (
    <section className="coin-card p-4">
      <CardTitle sub={sub}>{t("title", { years: p.years })}</CardTitle>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
              <th className="pb-1.5 text-left font-semibold">
                <span className="sr-only">{t("case")}</span>
              </th>
              <th className="pb-1.5 text-right font-semibold">{t("p10")}</th>
              <th className="pb-1.5 text-right font-semibold">{t("p50")}</th>
              <th className="pb-1.5 text-right font-semibold">{t("p90")}</th>
            </tr>
          </thead>
          <tbody>
            {(["nominal", "real"] as const).map((k) => (
              <tr key={k} className="border-t border-[color:var(--border-default)]">
                <th
                  scope="row"
                  className="py-2 text-left font-normal text-[color:var(--text-secondary)]"
                >
                  {t(k)}
                </th>
                <td className="py-2 text-right tabular-nums">{money(p[k].p10)}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{money(p[k].p50)}</td>
                <td className="py-2 text-right tabular-nums">{money(p[k].p90)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-2">
        <SummaryRow label={t("contributed")}>{money(p.contributedCents)}</SummaryRow>
        <SummaryRow label={t("loss")}>{pct(p.lossProbability)}</SummaryRow>
        <SummaryRow label={t("realLoss")}>{pct(p.realLossProbability)}</SummaryRow>
        <SummaryRow label={t("drawdown")}>{pct(-p.typicalWorstDrawdown, true)}</SummaryRow>
        <SummaryRow label={t("expected")}>
          {t("perYear", { value: pct(p.expectedReturn) })}
        </SummaryRow>
        <SummaryRow label={t("volatility")}>
          {t("perYear", { value: pct(p.volatility) })}
        </SummaryRow>
      </dl>
      <p className="mt-3 text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
        {t("footnote")}
      </p>
    </section>
  );
}
