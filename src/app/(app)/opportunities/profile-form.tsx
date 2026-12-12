"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useState, useSyncExternalStore, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type {
  AgeRange,
  Dependents,
  EmergencyFund,
  Horizon,
  InvestorProfile,
  PrimaryGoal,
  RiskTolerance,
} from "@/lib/opportunities/profile-types";
import { cn } from "@/lib/utils";
import { saveInvestorProfileAction } from "./actions";

/** Each question with its options, in order, and the key of each one's text. */
const QUESTIONS = [
  {
    name: "ageRange",
    label: "qAgeRange",
    cols: 3,
    texts: {
      under_25: "ageUnder25",
      "25_34": "age25_34",
      "35_44": "age35_44",
      "45_54": "age45_54",
      "55_64": "age55_64",
      "65_plus": "age65Plus",
    } satisfies Record<AgeRange, string>,
  },
  {
    name: "horizon",
    label: "qHorizon",
    cols: 3,
    texts: {
      under_1y: "horizonUnder1y",
      "1_3y": "horizon1_3y",
      "3_7y": "horizon3_7y",
      "7_15y": "horizon7_15y",
      over_15y: "horizonOver15y",
    } satisfies Record<Horizon, string>,
  },
  {
    name: "riskTolerance",
    label: "qRiskTolerance",
    cols: 2,
    texts: {
      sell_all: "riskSellAll",
      sell_some: "riskSellSome",
      hold: "riskHold",
      buy_more: "riskBuyMore",
    } satisfies Record<RiskTolerance, string>,
  },
  {
    name: "emergencyFundMonths",
    label: "qEmergencyFund",
    cols: 2,
    texts: {
      none: "emergencyNone",
      under_3: "emergencyUnder3",
      "3_6": "emergency3_6",
      over_6: "emergencyOver6",
    } satisfies Record<EmergencyFund, string>,
  },
  {
    name: "dependents",
    label: "qDependents",
    cols: 3,
    texts: { none: "depNone", "1_2": "dep1_2", "3_plus": "dep3Plus" } satisfies Record<
      Dependents,
      string
    >,
  },
  {
    name: "primaryGoal",
    label: "qPrimaryGoal",
    cols: 2,
    texts: {
      emergency_fund: "goalEmergency",
      house: "goalHouse",
      retirement: "goalRetirement",
      education: "goalEducation",
      freedom: "goalFreedom",
      other: "goalOther",
    } satisfies Record<PrimaryGoal, string>,
  },
] as const;

const DEFAULTS: InvestorProfile = {
  ageRange: "25_34",
  horizon: "3_7y",
  riskTolerance: "hold",
  emergencyFundMonths: "under_3",
  dependents: "none",
  primaryGoal: "emergency_fund",
  note: null,
};

const noSubscribe = () => () => {};

/** Six questions as segmented controls, and a private note. */
export function ProfileForm({
  initial,
  readOnly,
}: {
  initial: InvestorProfile | null;
  /** Guests can look at the questions but not save answers. */
  readOnly: boolean;
}) {
  const t = useTranslations("opportunities");
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const answers = initial ?? DEFAULTS;
  // Before hydration a submit would post the answers nowhere, so the form waits.
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const answered = Object.fromEntries(new FormData(e.currentTarget));
    setFailed(false);
    startTransition(async () => {
      const res = await saveInvestorProfileAction(answered).catch(() => ({ ok: false }));
      if (res.ok) toast.success({ title: t("profileSaved") });
      else setFailed(true);
    });
  }

  return (
    // POST, so a submit before the page is interactive can't put the answers
    // in the URL (a form's default is GET, with the fields in the query).
    <form method="post" onSubmit={onSubmit}>
      {/* Locked while saving, so what shows next to "Saved" is what was saved. */}
      <fieldset disabled={readOnly || pending || !hydrated} className="m-0 border-0 p-0">
        <legend className="sr-only">{t("profileTitle")}</legend>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
          {QUESTIONS.map((q) => (
            <fieldset key={q.name} className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-2 p-0 text-subhead font-medium text-ink-2">{t(q.label)}</legend>
              <div
                className={cn(
                  "grid gap-0.5 rounded-control border border-stroke bg-nest p-0.5",
                  q.cols === 3 ? "grid-cols-3" : "grid-cols-2",
                )}
              >
                {Object.entries(q.texts).map(([option, text]) => (
                  <label key={option} className="relative">
                    <input
                      type="radio"
                      name={q.name}
                      value={option}
                      defaultChecked={answers[q.name] === option}
                      className="peer absolute inset-0 cursor-pointer opacity-0"
                    />
                    <span className="flex h-full min-h-9 items-center justify-center rounded-[calc(var(--radius-control)-2px)] px-2 py-1.5 text-center text-subhead font-semibold text-balance text-ink-2 transition-colors duration-(--dur-1) peer-checked:bg-glass-3 peer-checked:text-ink-1 peer-checked:shadow-glass peer-hover:text-ink-1 peer-focus-visible:ring-2 peer-focus-visible:ring-brand">
                      {t(text)}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="mt-5 space-y-1.5">
          <Label htmlFor="profile-note">{t("profileNoteLabel")}</Label>
          <textarea
            id="profile-note"
            name="note"
            rows={3}
            maxLength={500}
            defaultValue={initial?.note ?? ""}
            placeholder={t("profileNotePlaceholder")}
            className="block w-full resize-y rounded-control border border-stroke bg-nest px-3.5 py-2.5 text-base text-ink-1 placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 md:text-callout"
          />
        </div>
      </fieldset>
      {readOnly ? (
        <p className="mt-4 text-subhead text-ink-3">{t("profileGuest")}</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          {failed ? (
            <p role="alert" className="m-0 text-subhead text-loss">
              {t("profileError")}
            </p>
          ) : initial ? null : (
            <p className="m-0 text-subhead text-ink-3">{t("profileUnsaved")}</p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            {t("profileSave")}
          </Button>
        </div>
      )}
    </form>
  );
}
