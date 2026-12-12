"use client";

import { Coins, Landmark } from "lucide-react";
import { useTranslations } from "next-intl";
import { Donut } from "@/components/charts/donut";
import { Money } from "@/components/money/money";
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
    <section aria-labelledby="currency-mix" className="glass rounded-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="currency-mix" className="flex items-center gap-2 text-headline text-ink-1">
          <Coins className="size-4 text-brand" aria-hidden />
          {t("title")}
        </h3>
        <Badge>
          {t("foreign", { pct: fmtPct(exposure.foreignBps / 10_000, intlLocale, false) })}
        </Badge>
      </div>
      <p className="mt-1 text-subhead text-ink-2">{t("intro")}</p>
      <Donut
        className="mt-4"
        intlLocale={intlLocale}
        size={132}
        segments={exposure.shares.map((s, i) => ({
          key: s.currency,
          label: name(s.currency),
          value: s.bps,
          tone: s.currency === "other" ? "ink" : i + 1,
          display: <Money cents={s.cents} currency={home} intlLocale={intlLocale} round />,
        }))}
        center={<span className="text-micro font-semibold text-ink-2">{home}</span>}
      />
      <p className="mt-4 text-caption text-ink-3">
        {t("method", { asOf: exposure.asOf })}
        {exposure.guessedCents > 0 ? (
          <>
            {" "}
            {t.rich("guessed", {
              amount: () => (
                <Money cents={exposure.guessedCents} currency={home} intlLocale={intlLocale} />
              ),
            })}
          </>
        ) : null}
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
    <section className="glass rounded-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-headline">
          <Landmark className="h-4 w-4 text-brand" aria-hidden />
          {t("title")}
        </h3>
        <Badge tone="warning">{t("estimate")}</Badge>
      </div>
      {tax.status === "needs_eur" ? (
        <p className="mt-2 text-subhead text-ink-2">{t("needsEur", { home: tax.home })}</p>
      ) : tax.years.length === 0 ? (
        <p className="mt-2 text-subhead text-ink-2">{t("empty")}</p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-subhead tnum">
              <thead>
                <tr className="text-left text-micro uppercase tracking-[0.06em] text-ink-3">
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
                  <tr key={y.year} className="border-t border-stroke align-top">
                    <td className="py-1.5 pr-2 font-semibold">
                      {y.year}
                      {y.scaleAssumed ? (
                        <span className="block text-micro font-normal text-ink-3">
                          {t("scaleAssumed", { year: y.scaleYear })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">{eur(y.gainsCents)}</td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.lossesCents)}
                      {y.deferredCents !== 0 ? (
                        <span className="block text-micro text-ink-3">
                          {t("deferredIn", { amount: eur(Math.abs(y.deferredCents)) })}
                        </span>
                      ) : null}
                      {y.releasedCents !== 0 ? (
                        <span className="block text-micro text-ink-3">
                          {t("releasedIn", { amount: eur(Math.abs(y.releasedCents)) })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.dividendsCents)}
                      {y.withheldCents > 0 ? (
                        <span className="block text-micro text-ink-3">
                          {t("withheld", { amount: eur(y.withheldCents) })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right">
                      {eur(y.baseCents)}
                      {y.carriedUsedCents > 0 || y.crossOffsetCents > 0 ? (
                        <span className="block text-micro text-ink-3">
                          {t("offsets", {
                            carried: eur(y.carriedUsedCents),
                            cross: eur(y.crossOffsetCents),
                          })}
                        </span>
                      ) : null}
                      {y.carryOutCents > 0 ? (
                        <span className="block text-micro text-ink-3">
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
              <h4 className="text-caption font-semibold uppercase tracking-[0.08em] text-ink-3">
                {t("washTitle")}
              </h4>
              <ul className="mt-1.5 grid gap-1.5 text-subhead leading-snug">
                {tax.deferrals.map((d) => (
                  <li key={d.sellTxnId}>
                    <span className="font-mono font-semibold">{d.symbol}</span>{" "}
                    {t("washLine", {
                      day: fmtDay(d.at, intlLocale, tz),
                      loss: eur(Math.abs(d.lossCents)),
                      deferred: eur(Math.abs(d.deferredCents)),
                      months: d.windowMonths,
                    })}{" "}
                    <span className="text-ink-3">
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
      <p className="mt-3 text-caption leading-relaxed text-ink-3">{t("disclaimer")}</p>
    </section>
  );
}
