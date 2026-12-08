"use client";

import { ChevronDown, ChevronRight, Lightbulb, Link2, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { FEES_CHECKED } from "@/lib/investments/broker-catalog";
import type { BrokerGroup, BrokerSummary, FeeAdvice } from "@/lib/investments/broker-summary";
import { useFeeText } from "./broker-select";
import { ActionButton } from "./fields";
import { fmtPct, fmtUnits, pnlColor } from "./format";
import { PriceReturn } from "./price-return";

interface Props {
  summary: BrokerSummary;
  advice: FeeAdvice[];
  home: string;
  intlLocale: string;
  canWrite: boolean;
  /** Opens the dialog that sets a broker on rows recorded without one. */
  onAssign: () => void;
}

/** The portfolio split by broker, with what each one costs and where it could cost less. */
export function BrokersCard({ summary, advice, home, intlLocale, canWrite, onAssign }: Props) {
  const t = useTranslations("investments.ui.byBroker");
  const { groups, unassigned } = summary;
  if (groups.length === 0 && unassigned.length === 0) return null;

  return (
    <section className="coin-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">{t("title")}</h3>
          <p className="mt-0.5 text-[12px] text-[color:var(--text-tertiary)]">{t("subtitle")}</p>
        </div>
      </div>

      {unassigned.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-[color:var(--warning)]/40 bg-[color:var(--warning-soft)] px-3 py-2.5 text-[13px] sm:flex-row sm:items-center">
          <TriangleAlert className="h-4 w-4 shrink-0 text-[color:var(--warning)]" />
          <span className="min-w-0 flex-1">{t("unassigned", { count: unassigned.length })}</span>
          {canWrite ? (
            <ActionButton icon={<Link2 />} onClick={onAssign}>
              {t("assign")}
            </ActionButton>
          ) : null}
        </div>
      ) : null}

      <ul className="mt-3 divide-y divide-[color:var(--border-default)]">
        {groups.map((g) => (
          <BrokerRow key={g.brokerId ?? "none"} group={g} home={home} intlLocale={intlLocale} />
        ))}
      </ul>

      {advice.length > 0 ? (
        <div className="mt-4 grid gap-2">
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Lightbulb className="h-4 w-4 text-[color:var(--brand-primary)]" />
            {t("adviceTitle")}
          </h4>
          {advice.map((a) => (
            <AdviceRow key={a.brokerId} advice={a} intlLocale={intlLocale} />
          ))}
          <p className="text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
            {t("adviceNote", { checked: FEES_CHECKED })}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function BrokerRow({
  group: g,
  home,
  intlLocale,
}: {
  group: BrokerGroup;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.byBroker");
  const feeText = useFeeText(intlLocale);
  const [open, setOpen] = useState(false);
  const money = (cents: number, signed = false) => (
    <ConvertedAmount
      cents={cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={signed ? "exceptZero" : undefined}
    />
  );
  const feesPaid = g.orderFeesCents + g.otherFeesCents;
  const name = g.brokerId === null ? t("noBroker") : g.name || t("unknownBroker");

  return (
    <li className="py-2.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={g.positions.length === 0}
        className="flex w-full items-start gap-2 text-left disabled:cursor-default"
      >
        <span className="mt-0.5 text-[color:var(--text-tertiary)]">
          {g.positions.length === 0 ? (
            <span className="inline-block h-4 w-4" />
          ) : open ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={
                g.brokerId === null
                  ? "text-[13px] font-medium italic text-[color:var(--text-secondary)]"
                  : "text-[13px] font-semibold"
              }
            >
              {name}
            </span>
            {g.archived && g.brokerId !== null ? (
              <span className="text-[11px] text-[color:var(--text-tertiary)]">{t("archived")}</span>
            ) : null}
          </span>
          <span className="mt-0.5 block text-[12px] text-[color:var(--text-tertiary)]">
            {[
              t("holdings", { count: g.positions.length }),
              g.orders > 0 ? t("orders", { count: g.orders }) : null,
              g.catalog ? feeText(g.catalog.fees) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {g.share !== null && g.positions.length > 0 ? (
            <span className="mt-1.5 block h-1.5 w-full max-w-[260px] overflow-hidden rounded-full bg-[color:var(--surface-app)]">
              <span
                className="block h-full rounded-full bg-[color:var(--brand-primary)]"
                style={{ width: `${Math.max(2, Math.round(g.share * 100))}%` }}
              />
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[13.5px] font-semibold tabular-nums">
            {g.valueCents !== null ? money(g.valueCents) : "—"}
          </span>
          <span className="block text-[12px] tabular-nums text-[color:var(--text-tertiary)]">
            {g.share !== null && g.positions.length > 0 ? (
              <>{fmtPct(g.share, intlLocale, false)} · </>
            ) : null}
            {g.unrealizedCents !== null && g.positions.length > 0 ? (
              <span style={{ color: pnlColor(g.unrealizedCents) }}>
                {money(g.unrealizedCents, true)}
              </span>
            ) : (
              <>
                {t("invested")} {money(g.costCents)}
              </>
            )}
          </span>
          {feesPaid > 0 ? (
            <span className="block text-[11.5px] tabular-nums text-[color:var(--text-tertiary)]">
              {t("feesPaid")} {money(feesPaid)}
            </span>
          ) : null}
          {g.unconverted > 0 ? (
            <span className="block text-[11.5px] text-[color:var(--text-tertiary)]">
              {t("unconverted", { count: g.unconverted })}
            </span>
          ) : null}
        </span>
      </button>

      {open ? (
        <ul className="ml-6 mt-2 grid gap-1 border-l border-[color:var(--border-default)] pl-3">
          {g.positions.map((p) => (
            <li key={p.key} className="flex items-center justify-between gap-3 text-[12.5px]">
              <span className="min-w-0">
                <span className="block truncate">{p.name}</span>
                <span className="block text-[11.5px] text-[color:var(--text-tertiary)]">
                  {p.symbol} · <PrivacyAmount value={fmtUnits(p.unitsE8, intlLocale)} />
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                {p.valueCents !== null ? money(p.valueCents) : money(p.costCents)}
                {p.valueCents !== null ? (
                  <span
                    className="block text-[11.5px]"
                    style={{ color: pnlColor(p.valueCents - p.costCents) }}
                  >
                    {money(p.valueCents - p.costCents, true)}
                    {p.costCents > 0
                      ? ` (${fmtPct((p.valueCents - p.costCents) / p.costCents, intlLocale)})`
                      : null}
                  </span>
                ) : null}
                <PriceReturn
                  pct={p.priceReturnPct}
                  currency={p.quoteCurrency}
                  home={home}
                  intlLocale={intlLocale}
                  className="text-[11px]"
                />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function AdviceRow({ advice: a, intlLocale }: { advice: FeeAdvice; intlLocale: string }) {
  const t = useTranslations("investments.ui.byBroker");
  const feeText = useFeeText(intlLocale);
  // The advice is in EUR (see `adviseFees`), whatever the home currency.
  const money = (cents: number) => (
    <ConvertedAmount cents={cents} currency="EUR" intlLocale={intlLocale} />
  );
  const paidPct = a.tradedCents > 0 ? fmtPct(a.paidCents / a.tradedCents, intlLocale, false) : null;
  return (
    <div className="rounded-xl border border-[color:var(--brand-primary-border)] bg-[color:var(--brand-primary-soft)] px-3 py-2.5 text-[13px] leading-relaxed">
      <p>
        {t.rich("advice", {
          broker: a.brokerName,
          orders: a.orders,
          alternative: a.alternative.name,
          paid: () => money(a.paidCents),
          estimate: () => money(a.estimateCents),
          savings: () => <strong>{money(a.savingsCents)}</strong>,
          b: (chunks) => <strong>{chunks}</strong>,
        })}
        {paidPct ? (
          <span className="text-[color:var(--text-secondary)]">
            {" "}
            {t("paidShare", { pct: paidPct })}
          </span>
        ) : null}
      </p>
      <p className="mt-1 text-[12px] text-[color:var(--text-secondary)]">
        {a.alternative.name}: {feeText(a.alternative.fees)} ·{" "}
        <a
          href={a.alternative.pricingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[color:var(--brand-primary)] hover:underline"
        >
          {t("pricing")}
        </a>
      </p>
    </div>
  );
}
