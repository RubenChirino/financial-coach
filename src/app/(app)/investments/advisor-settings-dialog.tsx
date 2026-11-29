"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { parseDecimal, toInputNumber } from "@/lib/investments/input";
import { saveAdvisorSettingsAction } from "@/lib/investments/recommend-actions";
import { JURISDICTIONS, type Jurisdiction, SLEEVES, type Sleeve } from "@/lib/investments/types";
import { Field, FormError, Select, useErrorText } from "./fields";
import type { AdvisorSettingsView } from "./view-types";

/**
 * Advisor settings: the tax jurisdiction, background analyses and reviews,
 * and the capital market assumptions projections use. Empty fields keep the
 * defaults.
 */

export function AdvisorSettingsDialog({
  open,
  onClose,
  settings,
  intlLocale,
  onManageBrokers,
}: {
  open: boolean;
  onClose: () => void;
  settings: AdvisorSettingsView;
  intlLocale: string;
  onManageBrokers: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        {open ? (
          <SettingsForm
            settings={settings}
            intlLocale={intlLocale}
            onDone={onClose}
            onManageBrokers={onManageBrokers}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const pct = (bps: number | null, locale: string) =>
  bps === null ? "" : toInputNumber(bps / 100, 2, locale);

/** A typed percentage as bps within bounds; empty is null, invalid is undefined. */
function parsePct(raw: string, min: number, max: number): number | null | undefined {
  if (!raw.trim()) return null;
  const n = parseDecimal(raw);
  if (n === undefined || n < min || n > max) return undefined;
  return Math.round(n * 100);
}

type CmaDraft = Record<Sleeve, { ret: string; vol: string }>;

function SettingsForm({
  settings,
  intlLocale,
  onDone,
  onManageBrokers,
}: {
  settings: AdvisorSettingsView;
  intlLocale: string;
  onDone: () => void;
  onManageBrokers: () => void;
}) {
  const t = useTranslations("investments.ui.settings");
  const ts = useTranslations("investments.ui.recs.sleeves");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>(settings.jurisdiction);
  const [autoAnalysis, setAutoAnalysis] = useState(settings.autoAnalysis);
  const [autoReview, setAutoReview] = useState(settings.autoReview);
  const [inflation, setInflation] = useState(pct(settings.inflationBps, intlLocale));
  const [cma, setCma] = useState<CmaDraft>(
    () =>
      Object.fromEntries(
        SLEEVES.map((s) => [
          s,
          {
            ret: pct(settings.cma[s].returnBps, intlLocale),
            vol: pct(settings.cma[s].volBps, intlLocale),
          },
        ]),
      ) as CmaDraft,
  );
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const inflationBps = parsePct(inflation, 0, 15);
    const parsed: Partial<Record<Sleeve, { returnBps: number | null; volBps: number | null }>> = {};
    let bad = inflationBps === undefined;
    for (const s of SLEEVES) {
      const returnBps = parsePct(cma[s].ret, -20, 30);
      const volBps = parsePct(cma[s].vol, 0, 80);
      if (returnBps === undefined || volBps === undefined) bad = true;
      else parsed[s] = { returnBps, volBps };
    }
    if (bad || inflationBps === undefined) {
      setError("invalid_input");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await saveAdvisorSettingsAction({
        jurisdiction,
        autoAnalysis,
        autoReview,
        inflationBps,
        cma: parsed,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: t("saved") });
      onDone();
      router.refresh();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>
      <div className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1">
        <Field id="inv-set-jurisdiction" label={t("jurisdiction")} hint={t("jurisdictionHint")}>
          <Select
            id="inv-set-jurisdiction"
            value={jurisdiction}
            onChange={(e) => setJurisdiction(e.target.value as Jurisdiction)}
          >
            {JURISDICTIONS.map((j) => (
              <option key={j} value={j}>
                {t(`jurisdictions.${j}`)}
              </option>
            ))}
          </Select>
        </Field>

        <fieldset className="grid gap-2">
          <legend className="text-[13px] font-medium">{t("background")}</legend>
          <label className="flex items-start gap-2.5 text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[color:var(--brand-primary)]"
              checked={autoAnalysis}
              onChange={(e) => setAutoAnalysis(e.target.checked)}
            />
            <span>{t("autoAnalysis")}</span>
          </label>
          <label className="flex items-start gap-2.5 text-[13px]">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[color:var(--brand-primary)]"
              checked={autoReview}
              onChange={(e) => setAutoReview(e.target.checked)}
            />
            <span>{t("autoReview")}</span>
          </label>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-[13px] font-medium">{t("cma")}</legend>
          <p className="text-[12px] leading-snug text-[color:var(--text-tertiary)]">
            {t("cmaHint")}
          </p>
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-2 text-[13px]">
            <span />
            <span className="text-[11.5px] font-semibold text-[color:var(--text-tertiary)]">
              {t("expectedReturn")}
            </span>
            <span className="text-[11.5px] font-semibold text-[color:var(--text-tertiary)]">
              {t("volatility")}
            </span>
            {SLEEVES.map((s) => (
              <SleeveRow
                key={s}
                label={ts(s)}
                sleeve={s}
                draft={cma[s]}
                defaults={settings.defaults[s]}
                intlLocale={intlLocale}
                onChange={(next) => setCma((prev) => ({ ...prev, [s]: next }))}
                labels={{ ret: t("expectedReturn"), vol: t("volatility") }}
              />
            ))}
          </div>
          <Field
            id="inv-set-inflation"
            label={t("inflation")}
            hint={t("inflationHint", {
              pct: toInputNumber(settings.defaultInflationBps / 100, 2, intlLocale),
            })}
          >
            <Input
              id="inv-set-inflation"
              inputMode="decimal"
              autoComplete="off"
              className="max-w-[8rem]"
              placeholder={toInputNumber(settings.defaultInflationBps / 100, 2, intlLocale)}
              value={inflation}
              onChange={(e) => setInflation(e.target.value)}
            />
          </Field>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--border-default)] px-3 py-2 text-[13px]">
          <span className="text-[color:var(--text-secondary)]">{t("brokers")}</span>
          <Button type="button" variant="outline" size="sm" onClick={onManageBrokers}>
            {t("manageBrokers")}
          </Button>
        </div>
        <FormError message={error ? errorText(error) : null} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        <Button type="button" onClick={submit} disabled={isPending}>
          {t("save")}
        </Button>
      </DialogFooter>
    </>
  );
}

function SleeveRow({
  label,
  sleeve,
  draft,
  defaults,
  intlLocale,
  onChange,
  labels,
}: {
  label: string;
  sleeve: Sleeve;
  draft: { ret: string; vol: string };
  defaults: { returnBps: number; volBps: number };
  intlLocale: string;
  onChange: (next: { ret: string; vol: string }) => void;
  labels: { ret: string; vol: string };
}) {
  return (
    <>
      <span>{label}</span>
      <Input
        aria-label={`${label}: ${labels.ret}`}
        id={`inv-set-ret-${sleeve}`}
        inputMode="decimal"
        autoComplete="off"
        className="w-24"
        placeholder={toInputNumber(defaults.returnBps / 100, 2, intlLocale)}
        value={draft.ret}
        onChange={(e) => onChange({ ...draft, ret: e.target.value })}
      />
      <Input
        aria-label={`${label}: ${labels.vol}`}
        id={`inv-set-vol-${sleeve}`}
        inputMode="decimal"
        autoComplete="off"
        className="w-24"
        placeholder={toInputNumber(defaults.volBps / 100, 2, intlLocale)}
        value={draft.vol}
        onChange={(e) => onChange({ ...draft, vol: e.target.value })}
      />
    </>
  );
}
