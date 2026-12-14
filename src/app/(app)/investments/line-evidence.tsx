"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { toneVar } from "@/components/charts/tone";
import { FACTORS } from "@/lib/investments/analysis/factors";
import type { QuantLine } from "@/lib/investments/analysis/quant";
import { BPS } from "@/lib/investments/types";
import { cn } from "@/lib/utils";

/** The evidence behind a line: how it scores, what the AI made of it, and the risk it brings. */

/** Where a full bar ends: scores are capped at 3 standard deviations. */
const SCALE = 3;

export function LineEvidence({
  quant,
  weightBps,
  intlLocale,
}: {
  quant: QuantLine;
  weightBps: number;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs.evidence");
  const factors = FACTORS.flatMap((f) => {
    const z = quant.z[f];
    return z === undefined ? [] : [{ f, z }];
  });
  const { ai, riskShare } = quant;
  if (factors.length === 0 && !ai && riskShare === null) return null;
  return (
    <div className="mt-3 grid gap-x-6 gap-y-4 rounded-control border border-stroke p-3 sm:grid-cols-2">
      {factors.length > 0 ? (
        <Block title={t("factors")} note={t("factorsNote")} wide={!ai && riskShare === null}>
          <ul className="grid gap-1.5">
            {factors.map(({ f, z }) => (
              <FactorRow key={f} label={t(`names.${f}`)} z={z} intlLocale={intlLocale} />
            ))}
          </ul>
        </Block>
      ) : null}
      {ai || riskShare !== null ? (
        <div className={cn("grid content-start gap-4", factors.length === 0 && "sm:col-span-2")}>
          {ai ? (
            <Block title={t("ai")} note={t("aiNote")}>
              <p className="text-subhead font-medium">{t(`views.${viewKey(ai.view)}`)}</p>
              <p className="text-caption text-ink-3">
                {t("confidence", { value: fmtShare(ai.confidence, intlLocale, 0) })}
              </p>
            </Block>
          ) : null}
          {riskShare !== null ? (
            <Block title={t("risk")} note={t("riskNote")}>
              <div className="grid gap-1.5">
                <ShareRow
                  label={t("ofPlan")}
                  share={weightBps / BPS}
                  color={toneVar("ink")}
                  intlLocale={intlLocale}
                />
                <ShareRow
                  label={t("ofRisk")}
                  share={riskShare}
                  color={toneVar("hub")}
                  intlLocale={intlLocale}
                />
              </div>
            </Block>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const fmtShare = (v: number, locale: string, digits: number) =>
  new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v);

/** The −2 to +2 scale in words. */
export function viewKey(view: number) {
  if (view >= 1.25) return "muchBetter";
  if (view >= 0.25) return "better";
  if (view > -0.25) return "neutral";
  return view > -1.25 ? "worse" : "muchWorse";
}

function Block({
  title,
  note,
  wide = false,
  children,
}: {
  title: string;
  note: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <h5 className="text-caption font-semibold text-ink-2">{title}</h5>
      <div className="mt-1.5">{children}</div>
      <p className="mt-1.5 text-caption leading-snug text-ink-3">{note}</p>
    </div>
  );
}

/** A bar from the middle (average): right is better than its peers, left worse. */
function FactorRow({ label, z, intlLocale }: { label: string; z: number; intlLocale: string }) {
  const half = Math.min(1, Math.abs(z) / SCALE) * 50;
  const above = z >= 0;
  return (
    <li className="grid grid-cols-[minmax(0,10rem)_minmax(3rem,1fr)_2.25rem] items-center gap-2 text-caption">
      <span className="leading-tight text-ink-2">{label}</span>
      <span aria-hidden className="relative h-2 rounded-full bg-nest">
        <span
          className={cn("absolute inset-y-0", above ? "left-1/2 rounded-r" : "right-1/2 rounded-l")}
          style={{ width: `${half}%`, background: toneVar(above ? "hub" : "ink") }}
        />
        <span className="absolute inset-y-[-2px] left-1/2 w-px bg-stroke-strong" />
      </span>
      <span className="text-right font-medium tnum">
        {new Intl.NumberFormat(intlLocale, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
          signDisplay: "exceptZero",
        }).format(z)}
      </span>
    </li>
  );
}

function ShareRow({
  label,
  share,
  color,
  intlLocale,
}: {
  label: string;
  share: number;
  color: string;
  intlLocale: string;
}) {
  // A line that moves against the rest can take risk away: no bar, and its number says so.
  const width = `${Math.min(100, Math.max(0, share * 100))}%`;
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(3rem,1fr)_2.75rem] items-center gap-2 text-caption">
      <span className="text-ink-2">{label}</span>
      <span aria-hidden className="h-2 overflow-hidden rounded-full bg-nest">
        <span className="block h-full rounded-r" style={{ width, background: color }} />
      </span>
      <span className="text-right font-medium tnum">{fmtShare(share, intlLocale, 1)}</span>
    </div>
  );
}
