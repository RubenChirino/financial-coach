"use client";

import { Coins, Landmark } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatAmount } from "@/lib/format";
import { useDisplayTimeZone } from "@/lib/i18n/use-display-time-zone";
import type { CurrencyExposure } from "@/lib/investments/exposure";
import type { TaxView } from "@/lib/investments/tax";
import { fmtDay, fmtPct } from "./format";
import { Badge } from "./rec-line-card";

/**
 * Two read-only cards: the look-through currency mix (Portfolio tab) and
 * the Spanish tax estimate (History tab). Both are approximations and say so.
 */

const SHADES = [
  "var(--brand-primary)",
  "var(--success)",
  "var(--warning)",
  "#8b5cf6",
  "#0ea5e9",
  "#f97316",
  "var(--text-tertiary)",
];

export function CurrencyExposureCard({
  exposure,
  home,
  intlLocale,
}: {
  exposure: CurrencyExposure;
  home: string;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.currency");
  const name = (c: string) => (c === "other" ? t("other") : c);
  return (
    <section className="coin-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          <Coins className="h-4 w-4 text-[color:var(--brand-primary)]" aria-hidden />
          {t("title")}
        </h3>
        <Badge>
          {t("foreign", { pct: fmtPct(exposure.foreignBps / 10_000, intlLocale, false) })}
        </Badge>
      </div>
      <p className="mt-1 text-[12.5px] leading-snug text-[color:var(--text-tertiary)]">
        {t("intro")}
      </p>
      <div
        className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-[color:var(--surface-app)]"
        role="img"
        aria-label={exposure.shares
          .map((s) => `${name(s.currency)} ${fmtPct(s.bps / 10_000, intlLocale, false)}`)
          .join(", ")}
      >
        {exposure.shares.map((s, i) => (
          <span
            key={s.currency}
            style={{
              width: `${s.bps / 100}%`,
              background: SHADES[Math.min(i, SHADES.length - 1)],
            }}
          />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-3">
        {exposure.shares.map((s, i) => (
          <li key={s.currency} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-2 w-2 rounded-full"
                style={{ background: SHADES[Math.min(i, SHADES.length - 1)] }}
              />
              <span className={s.currency === home ? "font-semibold" : undefined}>
                {name(s.currency)}
              </span>
            </span>
            <span className="tabular-nums text-[color:var(--text-secondary)]">
              {fmtPct(s.bps / 10_000, intlLocale, false)} ·{" "}
              {formatAmount(s.cents, home, intlLocale)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
        {t("method", { asOf: exposure.asOf })}
        {exposure.guessedCents > 0
          ? ` ${t("guessed", { amount: formatAmount(exposure.guessedCents, home, intlLocale) })}`
          : ""}
      </p>
    </section>
  );
}

export function TaxCard({ tax, intlLocale }: { tax: TaxView; intlLocale: string }) {
  const t = useTranslations("investments.ui.tax");
  const tz = useDisplayTimeZone();
  if (tax.status === "not_modelled") return null;
  const eur = (cents: number) => formatAmount(cents, "EUR", intlLocale);
  return (
    <section className="coin-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          <Landmark className="h-4 w-4 text-[color:var(--brand-primary)]" aria-hidden />
          {t("title")}
        </h3>
        <Badge tone="warning">{t("estimate")}</Badge>
      </div>
      {tax.status === "needs_eur" ? (
        <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">
          {t("needsEur", { home: tax.home })}
        </p>
      ) : tax.years.length === 0 ? (
        <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t("empty")}</p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-[12.5px] tabular-nums">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-[color:var(--text-tertiary)]">
                  <th className="py-1 pr-2 font-semibold">{t("year")}</th>
                  <th className="py-1 pr-2 text-right font-semibold">{t("gains")}</th>
                  <th className="py-1 pr-2 text-right font-semibold">{t("losses")}</th>
                  <th className="py-1 pr-2 text-right font-semibold">{t("dividends")}</th>
                  <th className="py-1 pr-2 text-right font-semibold">{t("base")}</th>
                  <th className="py-1 text-right font-semibold">{t("tax")}</th>
                </tr>
              </thead>
              <tbody>
                {[...tax.years].reverse().map((y) => (
                  <tr
                    key={y.year}
                    className="border-t border-[color:var(--border-default)] align-top"
                  >
                    <td className="py-1.5 pr-2 font-semibold">
                      {y.year}
                      {y.scaleAssumed ? (
                        <span className="block text-[11px] font-normal text-[color:var(--text-tertiary)]">
                          {t("scaleAssumed", { year: y.scaleYear })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">{eur(y.gainsCents)}</td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.lossesCents)}
                      {y.deferredCents !== 0 ? (
                        <span className="block text-[11px] text-[color:var(--text-tertiary)]">
                          {t("deferredIn", { amount: eur(Math.abs(y.deferredCents)) })}
                        </span>
                      ) : null}
                      {y.releasedCents !== 0 ? (
                        <span className="block text-[11px] text-[color:var(--text-tertiary)]">
                          {t("releasedIn", { amount: eur(Math.abs(y.releasedCents)) })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.dividendsCents)}
                      {y.withheldCents > 0 ? (
                        <span className="block text-[11px] text-[color:var(--text-tertiary)]">
                          {t("withheld", { amount: eur(y.withheldCents) })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.baseCents)}
                      {y.carriedUsedCents > 0 || y.crossOffsetCents > 0 ? (
                        <span className="block text-[11px] text-[color:var(--text-tertiary)]">
                          {t("offsets", {
                            carried: eur(y.carriedUsedCents),
                            cross: eur(y.crossOffsetCents),
                          })}
                        </span>
                      ) : null}
                      {y.carryOutCents > 0 ? (
                        <span className="block text-[11px] text-[color:var(--text-tertiary)]">
                          {t("carryOut", { amount: eur(y.carryOutCents) })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-right font-semibold">{eur(y.taxCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {tax.deferrals.length > 0 ? (
            <div className="mt-4">
              <h4 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
                {t("washTitle")}
              </h4>
              <ul className="mt-1.5 grid gap-1.5 text-[12.5px] leading-snug">
                {tax.deferrals.map((d) => (
                  <li key={d.sellTxnId}>
                    <span className="font-mono font-semibold">{d.symbol}</span>{" "}
                    {t("washLine", {
                      day: fmtDay(d.at, intlLocale, tz),
                      loss: eur(Math.abs(d.lossCents)),
                      deferred: eur(Math.abs(d.deferredCents)),
                      months: d.windowMonths,
                    })}{" "}
                    <span className="text-[color:var(--text-tertiary)]">
                      {d.pendingCents !== 0
                        ? t("washPending", { amount: eur(Math.abs(d.pendingCents)) })
                        : t("washReleased")}
                      {d.windowGuessed ? ` ${t("windowGuessed")}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
      <p className="mt-3 text-[11.5px] leading-relaxed text-[color:var(--text-tertiary)]">
        {t("disclaimer")}
      </p>
    </section>
  );
}
