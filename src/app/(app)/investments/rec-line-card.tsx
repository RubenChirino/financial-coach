"use client";

import { ExternalLink, ShoppingCart, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import { STAT_FORMAT, type StatValue } from "@/lib/investments/analysis/stat-keys";
import type { OrderLineView, RecLine } from "@/lib/investments/recommendations";
import { BPS } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { ActionButton } from "./fields";
import { fmtDay, fmtPct, fmtPrice, fmtUnits, pnlColor } from "./format";

/** One recommended instrument: why, the numbers behind it, and today's order. */

type Tone = "neutral" | "brand" | "success" | "warning";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  const tones: Record<Tone, string> = {
    neutral:
      "border-[color:var(--border-default)] bg-[color:var(--surface-app)] text-[color:var(--text-secondary)]",
    brand:
      "border-[color:var(--brand-primary-border)] bg-[color:var(--brand-primary-soft)] text-[color:var(--text-primary)]",
    success:
      "border-[color:var(--success)]/40 bg-[color:var(--success-soft)] text-[color:var(--text-primary)]",
    warning:
      "border-[color:var(--warning)]/40 bg-[color:var(--warning-soft)] text-[color:var(--text-primary)]",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

/** A stat as shown on a chip: signed for returns, per year for annualized ones. */
export function useStatText(intlLocale: string): (stat: StatValue) => string {
  const t = useTranslations("investments.ui.recs.stats");
  return (stat) => {
    const format = STAT_FORMAT[stat.key];
    if (format === "ratio") {
      return new Intl.NumberFormat(intlLocale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(stat.value);
    }
    const signed = stat.key.startsWith("ret") || stat.key === "sma200gap";
    const pct = fmtPct(stat.value, intlLocale, signed);
    return format === "pct_year" ? t("perYear", { value: pct }) : pct;
  };
}

interface Props {
  line: RecLine;
  /** The order for the amount on screen; null when the line isn't in the plan. */
  order: OrderLineView | null;
  /** The new money those orders place. */
  newMoneyCents: number;
  home: string;
  intlLocale: string;
  canWrite: boolean;
  busy: boolean;
  onBuy: (line: RecLine) => void;
  onDismiss: (line: RecLine) => void;
}

export function RecLineCard({
  line,
  order,
  newMoneyCents,
  home,
  intlLocale,
  canWrite,
  busy,
  onBuy,
  onDismiss,
}: Props) {
  const t = useTranslations("investments.ui.recs");
  const tz = useDisplayTimeZone();
  const tv = useTranslations("investments.ui.vehicles");
  const statText = useStatText(intlLocale);

  const facts = [
    tv(line.vehicle),
    ...(line.distribution ? [t(`line.distribution.${line.distribution}`)] : []),
    ...(line.terBps !== null
      ? [t("line.ter", { value: fmtPct(line.terBps / BPS, intlLocale, false) })]
      : []),
    t(`line.horizon.${line.horizon}`),
    ...(line.isin ? [line.isin] : []),
  ];

  const reason =
    line.rationale ??
    (line.pick.length > 0
      ? t("line.picked", {
          reasons: line.pick.map((p) => t(`pick.${p}`, { currency: home })).join(", "),
        })
      : null);

  return (
    <article className={cn("coin-card p-4", !line.inPlan && "opacity-75")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[13px] font-semibold">{line.symbol}</span>
            <StatusBadges line={line} />
          </div>
          <h4 className="mt-1 text-[14px] font-medium leading-snug">{line.name}</h4>
          <p className="mt-0.5 text-[12px] text-[color:var(--text-tertiary)]">
            {facts.join(" · ")}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[18px] font-bold tabular-nums">
            {fmtPct(line.weightBps / BPS, intlLocale, false)}
          </div>
          <div className="text-[11px] text-[color:var(--text-tertiary)]">{t("line.weight")}</div>
        </div>
      </div>

      {reason ? (
        <p className="mt-3 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
          {reason}
        </p>
      ) : null}

      {line.stats.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {line.stats.map((s) => (
            <li
              key={s.key}
              className="rounded-md bg-[color:var(--surface-app)] px-2 py-1 text-[12px] leading-none"
            >
              <span className="text-[color:var(--text-tertiary)]">{t(`stats.${s.key}`)}</span>{" "}
              <span className="font-medium tabular-nums">{statText(s)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {line.sources.length > 0 ? (
        <div className="mt-3">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
            {t("line.sources")}
          </div>
          <ul className="mt-1 grid gap-1">
            {line.sources.map((s) => (
              <li key={s.id} className="text-[12.5px] leading-snug">
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-start gap-1 text-[color:var(--brand-primary)] hover:underline"
                >
                  <span>{s.title}</span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                </a>
                <span className="text-[color:var(--text-tertiary)]">
                  {[s.publisher, s.publishedAt > 0 ? fmtDay(s.publishedAt, intlLocale, tz) : null]
                    .filter(Boolean)
                    .map((x) => ` · ${x}`)
                    .join("")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <PriceRow line={line} intlLocale={intlLocale} />

      <div className="mt-3 flex flex-col gap-3 border-t border-[color:var(--border-default)] pt-3 sm:flex-row sm:items-center sm:justify-between">
        <OrderText
          line={line}
          order={order}
          newMoneyCents={newMoneyCents}
          home={home}
          intlLocale={intlLocale}
        />
        {canWrite ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            {line.status === "active" && line.id !== null ? (
              <ActionButton icon={<X />} onClick={() => onDismiss(line)} disabled={busy}>
                {t("line.dismiss")}
              </ActionButton>
            ) : null}
            {line.blocked === null ? (
              <ActionButton
                primary
                icon={<ShoppingCart />}
                onClick={() => onBuy(line)}
                disabled={busy}
              >
                {t("line.bought")}
              </ActionButton>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function StatusBadges({ line }: { line: RecLine }) {
  const t = useTranslations("investments.ui.recs");
  return (
    <>
      {line.status === "accepted" ? <Badge tone="success">{t("status.accepted")}</Badge> : null}
      {line.status === "dismissed" ? <Badge>{t("status.dismissed")}</Badge> : null}
      {line.status === "superseded" ? <Badge>{t("status.superseded")}</Badge> : null}
      {line.held && line.status !== "accepted" ? <Badge>{t("status.held")}</Badge> : null}
      {line.replaces ? (
        <Badge tone="brand">{t("status.replaces", { symbol: line.replaces.symbol })}</Badge>
      ) : null}
      {line.blocked ? (
        <Badge tone="warning">
          {t("status.blocked", { reason: t(`blocked.${line.blocked}`) })}
        </Badge>
      ) : null}
    </>
  );
}

function PriceRow({ line, intlLocale }: { line: RecLine; intlLocale: string }) {
  const t = useTranslations("investments.ui.recs.line");
  if (line.price === null) {
    return <p className="mt-3 text-[12px] text-[color:var(--text-tertiary)]">{t("noPrice")}</p>;
  }
  const price = fmtPrice(line.price, line.quoteCurrency, intlLocale);
  return (
    <p className="mt-3 text-[12px] text-[color:var(--text-tertiary)]">
      {line.priceDay
        ? t("priceOn", {
            price,
            day: fmtDay(Date.parse(`${line.priceDay}T12:00:00Z`), intlLocale, "UTC"),
          })
        : t("price", { price })}
      {line.changeSinceRec !== null && line.priceAtRec !== null ? (
        <>
          {" · "}
          <span style={{ color: pnlColor(line.changeSinceRec) }} className="font-medium">
            {fmtPct(line.changeSinceRec, intlLocale)}
          </span>{" "}
          {t("sinceRec", { price: fmtPrice(line.priceAtRec, line.quoteCurrency, intlLocale) })}
        </>
      ) : null}
    </p>
  );
}

/**
 * Why a line in the plan has no order: new money is split over every gap, so
 * an underweight line gets nothing only when there is no new money, or when
 * other holdings of its sleeve already fill the sleeve.
 */
function noOrderKey(order: OrderLineView, newMoneyCents: number) {
  if (order.targetCents === 0 && order.currentCents === 0) return "noOrder";
  if (order.currentCents >= order.targetCents) return "onTarget";
  return newMoneyCents > 0 ? "sleeveFull" : "noMoney";
}

function OrderText({
  line,
  order,
  newMoneyCents,
  home,
  intlLocale,
}: {
  line: RecLine;
  order: OrderLineView | null;
  newMoneyCents: number;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs.line");
  const money = (cents: number) => (
    <ConvertedAmount cents={Math.abs(cents)} currency={home} intlLocale={intlLocale} />
  );
  if (!line.inPlan || !order) {
    return (
      <p className="text-[12.5px] text-[color:var(--text-tertiary)]">
        {line.status === "dismissed" ? t("outDismissed") : t("outBlocked")}
      </p>
    );
  }
  const units = <PrivacyAmount value={fmtUnits(Math.abs(order.orderUnitsE8), intlLocale)} />;
  let main: ReactNode;
  if (order.orderUnitsE8 > 0)
    main = t.rich("buy", { units: () => units, amount: () => money(order.orderCents) });
  else if (order.orderUnitsE8 < 0)
    main = t.rich("sell", { units: () => units, amount: () => money(order.orderCents) });
  else if (order.dropped) main = t(`dropped.${order.dropped}`);
  else main = t(noOrderKey(order, newMoneyCents));
  return (
    <div className="min-w-0 text-[13px]">
      <div className="font-medium">{main}</div>
      <div className="mt-0.5 text-[12px] text-[color:var(--text-tertiary)]">
        {t.rich("targetVsHeld", {
          target: () => money(order.targetCents),
          held: () => money(order.currentCents),
        })}
      </div>
    </div>
  );
}
