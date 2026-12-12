"use client";

import { Info, Loader2, SlidersHorizontal, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ChangeEvent, type ReactNode, useState, useTransition } from "react";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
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
import { parseCents, parseDecimal, toInputNumber } from "@/lib/investments/input";
import { CONTRIBUTION_MONTHS } from "@/lib/investments/orders";
import { saveSizingSettingsAction } from "@/lib/investments/recommend-actions";
import type { SizingSettingsView } from "@/lib/investments/recommendations";
import {
  DEFAULT_CONTRIBUTION_BPS,
  DEFAULT_MAX_DEPLOY_BPS,
  EMERGENCY_BASE_MONTHS,
  type HistoryEstimate,
  MAX_EMERGENCY_MONTHS,
  MIN_MONTHS_OF_DATA,
  type Sizing,
} from "@/lib/investments/sizing";
import { BPS } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { ActionButton, Field, FormError, Notice, useErrorText } from "./fields";
import { fmtPct } from "./format";

/** How much to invest now and each month, with the math shown. */

const INCOMPLETE_TEXT = {
  spending: "monthsUnconverted",
  income: "monthsUnconvertedIncome",
  emergency_months: "monthsUnconvertedEmergency",
} as const satisfies Record<HistoryEstimate, string>;

interface CardProps {
  sizing: Sizing;
  holdingsValueCents: number;
  home: string;
  intlLocale: string;
  canWrite: boolean;
  onAdjust: () => void;
}

export function SizingCard({
  sizing: s,
  holdingsValueCents,
  home,
  intlLocale,
  canWrite,
  onAdjust,
}: CardProps) {
  const t = useTranslations("investments.ui.recs.sizing");
  const money = (cents: number, minus = false) => (
    <Money
      cents={minus ? -cents : cents}
      currency={home}
      intlLocale={intlLocale}
      signDisplay={minus && cents !== 0 ? "always" : undefined}
    />
  );
  const emergencyHint = s.emergencyOverridden
    ? t("emergencyCustom")
    : s.emergencyReasons.length > 0
      ? t("emergencyReasons", {
          base: EMERGENCY_BASE_MONTHS,
          max: MAX_EMERGENCY_MONTHS,
          reasons: s.emergencyReasons.map((r) => t(`reasons.${r}`)).join(", "),
        })
      : t("emergencyBase", { base: EMERGENCY_BASE_MONTHS });
  const emergencyRowHint =
    s.emergencyReserveCents > s.emergencyTargetCents
      ? t.rich("emergencyHeld", { held: () => money(s.byPurpose.emergency) })
      : emergencyHint;
  const liquidHint =
    s.byPurpose.emergency > 0 || s.byPurpose.savings > 0
      ? t.rich("liquidByPurpose", {
          spending: () => money(s.byPurpose.spending),
          emergency: () => money(s.byPurpose.emergency),
          savings: () => money(s.byPurpose.savings),
        })
      : undefined;
  return (
    <section className="glass rounded-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-subhead font-semibold">{t("title")}</h3>
          <p className="mt-0.5 text-caption leading-snug text-ink-3">
            <BasisText sizing={s} money={money} />
          </p>
        </div>
        {canWrite ? (
          <ActionButton icon={<SlidersHorizontal />} onClick={onAdjust}>
            {t("adjust")}
          </ActionButton>
        ) : null}
      </div>

      {s.guard ? (
        <div className="mt-3">
          <Notice tone="warning" icon={<TriangleAlert className="text-warn" />}>
            <GuardText sizing={s} money={money} />
          </Notice>
        </div>
      ) : null}

      {s.liquidCents > 0 ? (
        // The rows below say the same in words and numbers.
        <div aria-hidden className="mt-4">
          <Waterfall
            height={120}
            steps={[
              { key: "liquid", label: t("steps.liquid"), value: s.liquidCents },
              { key: "emergency", label: t("steps.emergency"), value: -s.emergencyReserveCents },
              { key: "buffer", label: t("steps.buffer"), value: -s.bufferCents },
              ...(s.goalsReserveCents > 0
                ? [{ key: "goals", label: t("steps.goals"), value: -s.goalsReserveCents }]
                : []),
              // Short of the reserves: end on how far below zero that is.
              ...(s.availableCents < 0
                ? [
                    {
                      key: "available",
                      label: t("steps.available"),
                      value: 0,
                      total: true,
                      tone: "loss" as const,
                    },
                  ]
                : [
                    {
                      key: "kept",
                      label: t("steps.kept"),
                      value: s.deployableCents - s.availableCents,
                    },
                    { key: "deployable", label: t("steps.deployable"), value: 0, total: true },
                  ]),
            ]}
          />
        </div>
      ) : null}

      <dl className="mt-3 grid gap-1.5 text-subhead">
        <Row label={t("liquid")} hint={liquidHint}>
          {money(s.liquidCents)}
        </Row>
        <Row label={t("emergency", { months: s.emergencyMonths })} hint={emergencyRowHint}>
          {money(s.emergencyReserveCents, true)}
        </Row>
        <Row label={t("buffer")}>{money(s.bufferCents, true)}</Row>
        {s.goalsReserveCents > 0 ? (
          <Row label={t("goals", { count: s.goalsReserved })}>
            {money(s.goalsReserveCents, true)}
          </Row>
        ) : null}
        <Row label={t("available")} strong>
          {money(s.availableCents)}
        </Row>
        {s.deployFixedCents !== null ? (
          <Row label={t("fixedNow")} hint={s.deployCapped ? t("fixedNowCapped") : undefined}>
            {money(s.deployFixedCents)}
          </Row>
        ) : (
          <Row label={t("share")}>{fmtPct(s.maxDeployBps / BPS, intlLocale, false)}</Row>
        )}
        <Row label={t("deployable")} strong highlight>
          {money(s.deployableCents)}
        </Row>
      </dl>

      <div className="mt-3 border-t border-stroke pt-3">
        <Row
          label={t("monthly")}
          hint={<MonthlyHint sizing={s} money={money} intlLocale={intlLocale} />}
          strong
        >
          {t.rich("perMonth", { amount: () => money(s.monthlyContributionCents) })}
        </Row>
      </div>

      <div className="mt-3 grid gap-2">
        {s.unconvertedAccounts > 0 ? (
          <p className="flex items-start gap-1.5 text-caption text-ink-3">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t("unconverted", { count: s.unconvertedAccounts })}
          </p>
        ) : null}
        {s.goalsUnconverted > 0 ? (
          <p className="flex items-start gap-1.5 text-caption text-ink-3">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t("goalsUnconverted", { count: s.goalsUnconverted })}
          </p>
        ) : null}
        {s.incompleteEstimate !== null ? (
          <p className="flex items-start gap-1.5 text-caption text-ink-3">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t(INCOMPLETE_TEXT[s.incompleteEstimate], { count: s.monthsUnconverted })}
          </p>
        ) : null}
        {s.debtNotice ? (
          <p className="flex items-start gap-1.5 text-caption text-ink-3">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t("debt")}
          </p>
        ) : null}
        {holdingsValueCents > 0 ? (
          <p className="text-caption text-ink-3">
            {t.rich("invested", { amount: () => money(holdingsValueCents) })}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Where the monthly amount comes from, or why there's none. */
function MonthlyHint({
  sizing: s,
  money,
  intlLocale,
}: {
  sizing: Sizing;
  money: (cents: number) => ReactNode;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.recs.sizing");
  // A guard zeroes the contribution too; quoting the surplus would contradict the €0.
  if (s.guard !== null) return t("monthlyPaused");
  if (!s.surplusKnown) return t("needsIncome");
  if (s.investableSurplusCents <= 0) return t("noSurplus");
  if (s.contributionFixedCents !== null) {
    return s.contributionCapped
      ? t.rich("monthlyFixedCapped", {
          amount: () => money(s.contributionFixedCents ?? 0),
          surplus: () => money(s.investableSurplusCents),
        })
      : t("monthlyFixed");
  }
  const pct = fmtPct(s.contributionBps / BPS, intlLocale, false);
  if (s.debts.monthlyPaymentCents > 0) {
    return t.rich("monthlyHintDebt", {
      pct,
      surplus: () => money(s.monthlySurplusCents),
      debt: () => money(s.debts.monthlyPaymentCents),
    });
  }
  return t.rich("monthlyHint", { pct, surplus: () => money(s.monthlySurplusCents) });
}

/** Where the monthly spending comes from: typed, estimated, or nowhere yet. */
function BasisText({ sizing: s, money }: { sizing: Sizing; money: (cents: number) => ReactNode }) {
  const t = useTranslations("investments.ui.recs.sizing");
  if (s.expenseOverridden) {
    return t.rich("basisTyped", { spend: () => money(s.avgMonthlyExpenseCents) });
  }
  if (s.monthsOfData > 0) {
    return t.rich("basis", {
      months: s.monthsOfData,
      spend: () => money(s.avgMonthlyExpenseCents),
    });
  }
  return t("noBasis");
}

/** Why nothing new is invested, with the numbers or the way out. */
function GuardText({ sizing: s, money }: { sizing: Sizing; money: (cents: number) => ReactNode }) {
  const t = useTranslations("investments.ui.recs.sizing");
  if (s.guard === "pay_debt_first") {
    return t.rich("guard.pay_debt_first", {
      owed: () => money(s.debts.expensiveCents),
      plan: (chunks) => (
        <Link href="/banks#debt-plan" className="font-medium underline underline-offset-2">
          {chunks}
        </Link>
      ),
    });
  }
  if (s.guard === "build_emergency_fund_first") {
    return t.rich("guard.build_emergency_fund_first", {
      need: () => money(s.emergencyTargetCents + s.bufferCents),
      have: () => money(s.liquidCents),
    });
  }
  return t(`guard.${s.guard}`, { min: MIN_MONTHS_OF_DATA, months: s.monthsOfData });
}

function Row({
  label,
  hint,
  strong,
  highlight,
  children,
}: {
  label: string;
  hint?: ReactNode;
  strong?: boolean;
  highlight?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3",
        highlight && "rounded-control bg-brand-soft px-2 py-1.5",
      )}
    >
      <dt className="min-w-0">
        <span className={cn(strong ? "font-semibold" : "text-ink-2")}>{label}</span>
        {hint ? <span className="block text-caption leading-snug text-ink-3">{hint}</span> : null}
      </dt>
      <dd className={cn("shrink-0 tnum", strong && "font-semibold")}>{children}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings dialog
// ---------------------------------------------------------------------------

export function SizingSettingsDialog({
  open,
  onClose,
  settings,
  home,
  intlLocale,
}: {
  open: boolean;
  onClose: () => void;
  settings: SizingSettingsView;
  home: string;
  intlLocale: string;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        {open ? (
          <SizingForm settings={settings} home={home} intlLocale={intlLocale} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const pctInput = (bps: number | null, locale: string) =>
  bps === null ? "" : toInputNumber(bps / 100, 2, locale);

/** A typed percentage as bps; empty is null (the default), anything else invalid is undefined. */
function parsePctBps(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  const n = parseDecimal(raw);
  if (n === undefined || n < 0 || n > 100) return undefined;
  return Math.round(n * 100);
}

const centsInput = (cents: number | null, locale: string) =>
  cents === null ? "" : toInputNumber(cents / 100, 2, locale);

/** A typed monthly amount as cents; empty is null (the estimate), anything else invalid is undefined. */
function parseMonthlyCents(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  const cents = parseCents(raw);
  if (cents === undefined || cents > 1_000_000_000) return undefined;
  return cents;
}

function parseMonths(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  const n = parseDecimal(raw);
  if (n === undefined || !Number.isInteger(n) || n < 0 || n > 24) return undefined;
  return n;
}

type SizingField = "spending" | "income" | "months" | "deploy" | "monthly";
type ShareField = "deploy" | "monthly";
/** How much to invest: a share of what's there (dynamic) or a fixed amount. */
type ShareMode = "percent" | "amount";

/** What the fields without a mode accept, for the message when a value doesn't fit. */
const FIXED_RULE = { spending: "amount", income: "amount", months: "months" } as const;

/** Largest typed amount, in whole units (the action's limit is in cents). */
const MAX_MONTHLY_AMOUNT = 10_000_000;

/** The % / currency switch next to a share field's label. */
function ModeSwitch({
  mode,
  currency,
  label,
  onChange,
}: {
  mode: ShareMode;
  currency: string;
  label: string;
  onChange: (mode: ShareMode) => void;
}) {
  return (
    <fieldset
      aria-label={label}
      className="m-0 inline-flex min-w-0 p-0 overflow-hidden rounded-chip border border-stroke text-micro leading-none"
    >
      {(["percent", "amount"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={cn(
            "px-1.5 py-1 tnum",
            mode === m ? "bg-brand-soft font-semibold text-ink-1" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {m === "percent" ? "%" : currency}
        </button>
      ))}
    </fieldset>
  );
}

function SizingForm({
  settings,
  home,
  intlLocale,
  onDone,
}: {
  settings: SizingSettingsView;
  home: string;
  intlLocale: string;
  onDone: () => void;
}) {
  const t = useTranslations("investments.ui.recs.sizingDialog");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  /** A share field's saved value for a mode, as the person would type it. */
  const saved = (field: ShareField, mode: ShareMode) =>
    mode === "amount"
      ? centsInput(
          field === "deploy" ? settings.deployFixedCents : settings.contributionFixedCents,
          intlLocale,
        )
      : pctInput(
          field === "deploy" ? settings.maxDeployBps : settings.monthlyContributionBps,
          intlLocale,
        );
  const [modes, setModes] = useState<Record<ShareField, ShareMode>>(() => ({
    deploy: settings.deployFixedCents !== null ? "amount" : "percent",
    monthly: settings.contributionFixedCents !== null ? "amount" : "percent",
  }));
  const [values, setValues] = useState<Record<SizingField, string>>(() => ({
    spending: centsInput(settings.monthlyExpenseOverrideCents, intlLocale),
    income: centsInput(settings.monthlyIncomeOverrideCents, intlLocale),
    months: settings.emergencyMonthsOverride?.toString() ?? "",
    deploy: saved("deploy", settings.deployFixedCents !== null ? "amount" : "percent"),
    monthly: saved("monthly", settings.contributionFixedCents !== null ? "amount" : "percent"),
  }));
  const [allowSells, setAllowSells] = useState(settings.allowSells);
  const [invalid, setInvalid] = useState<SizingField[]>([]);
  const [error, setError] = useState<string | null>(null);

  const labels: Record<SizingField, string> = {
    spending: t("spending", { currency: home }),
    income: t("income", { currency: home }),
    months: t("months"),
    deploy: t("deploy"),
    monthly: t("monthly"),
  };
  const ruleOf = (field: SizingField) =>
    field === "deploy" || field === "monthly"
      ? modes[field] === "amount"
        ? "amount"
        : "percent"
      : FIXED_RULE[field];

  function switchMode(field: ShareField, mode: ShareMode) {
    setModes((m) => ({ ...m, [field]: mode }));
    setValues((v) => ({ ...v, [field]: saved(field, mode) }));
    setInvalid((list) => list.filter((f) => f !== field));
  }

  /** A field's input props: its value, and the error wiring while it's invalid. */
  const control = (field: SizingField, id: string) => {
    const bad = invalid.includes(field);
    return {
      id,
      value: values[field],
      autoComplete: "off",
      placeholder: t("automatic"),
      "aria-invalid": bad || undefined,
      "aria-describedby": bad ? `${id}-error` : undefined,
      className: bad ? "border-loss" : undefined,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        setValues((v) => ({ ...v, [field]: e.target.value }));
        setInvalid((list) => list.filter((f) => f !== field));
      },
    };
  };

  const fieldError = (field: SizingField) =>
    invalid.includes(field)
      ? t(`invalid.${ruleOf(field)}`, { value: values[field].trim(), max: MAX_MONTHLY_AMOUNT })
      : undefined;

  const parseShare = (field: ShareField) =>
    modes[field] === "amount" ? parseMonthlyCents(values[field]) : parsePctBps(values[field]);

  function submit() {
    const parsed = {
      spending: parseMonthlyCents(values.spending),
      income: parseMonthlyCents(values.income),
      months: parseMonths(values.months),
      deploy: parseShare("deploy"),
      monthly: parseShare("monthly"),
    };
    setInvalid((Object.keys(parsed) as SizingField[]).filter((f) => parsed[f] === undefined));
    setError(null);
    const { spending, income, months, deploy, monthly } = parsed;
    if (
      spending === undefined ||
      income === undefined ||
      months === undefined ||
      deploy === undefined ||
      monthly === undefined
    ) {
      return;
    }
    // A fixed amount leaves the saved percentage alone, for switching back.
    const fixedNow = modes.deploy === "amount";
    const fixedMonthly = modes.monthly === "amount";
    startTransition(async () => {
      const res = await saveSizingSettingsAction({
        emergencyMonthsOverride: months,
        maxDeployBps: fixedNow ? settings.maxDeployBps : deploy,
        deployFixedCents: fixedNow ? deploy : null,
        monthlyContributionBps: fixedMonthly ? settings.monthlyContributionBps : monthly,
        monthlyContributionFixedCents: fixedMonthly ? monthly : null,
        monthlyExpenseOverrideCents: spending,
        monthlyIncomeOverrideCents: income,
        allowSells,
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

  // Names the fields to fix; each one also says why under itself.
  const summary =
    invalid.length > 0
      ? t("invalidSummary", {
          count: invalid.length,
          fields: invalid.map((f) => labels[f]).join(", "),
        })
      : error
        ? errorText(error)
        : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id="inv-sizing-spending"
            label={labels.spending}
            hint={t("spendingHint", { min: MIN_MONTHS_OF_DATA })}
            error={fieldError("spending")}
          >
            <Input inputMode="decimal" {...control("spending", "inv-sizing-spending")} />
          </Field>
          <Field
            id="inv-sizing-income"
            label={labels.income}
            hint={t("incomeHint")}
            error={fieldError("income")}
          >
            <Input inputMode="decimal" {...control("income", "inv-sizing-income")} />
          </Field>
        </div>
        <Field
          id="inv-sizing-months"
          label={labels.months}
          hint={t("monthsHint", { base: EMERGENCY_BASE_MONTHS, max: MAX_EMERGENCY_MONTHS })}
          error={fieldError("months")}
        >
          <Input inputMode="numeric" {...control("months", "inv-sizing-months")} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id="inv-sizing-deploy"
            label={labels.deploy}
            badge={
              <ModeSwitch
                mode={modes.deploy}
                currency={home}
                label={labels.deploy}
                onChange={(m) => switchMode("deploy", m)}
              />
            }
            hint={
              modes.deploy === "amount"
                ? t("deployAmountHint")
                : t("deployHint", { pct: DEFAULT_MAX_DEPLOY_BPS / 100 })
            }
            error={fieldError("deploy")}
          >
            <Input
              inputMode="decimal"
              {...control("deploy", "inv-sizing-deploy")}
              placeholder={modes.deploy === "amount" ? "" : String(DEFAULT_MAX_DEPLOY_BPS / 100)}
            />
          </Field>
          <Field
            id="inv-sizing-monthly"
            label={labels.monthly}
            badge={
              <ModeSwitch
                mode={modes.monthly}
                currency={home}
                label={labels.monthly}
                onChange={(m) => switchMode("monthly", m)}
              />
            }
            hint={
              modes.monthly === "amount"
                ? t("monthlyAmountHint")
                : t("monthlyHint", { pct: DEFAULT_CONTRIBUTION_BPS / 100 })
            }
            error={fieldError("monthly")}
          >
            <Input
              inputMode="decimal"
              {...control("monthly", "inv-sizing-monthly")}
              placeholder={modes.monthly === "amount" ? "" : String(DEFAULT_CONTRIBUTION_BPS / 100)}
            />
          </Field>
        </div>
        <label className="flex items-start gap-2.5 text-subhead">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-brand"
            checked={allowSells}
            onChange={(e) => setAllowSells(e.target.checked)}
          />
          <span>
            <span className="font-medium">{t("allowSells")}</span>
            <span className="block text-caption text-ink-3">
              {t("allowSellsHint", { months: CONTRIBUTION_MONTHS })}
            </span>
          </span>
        </label>
        <FormError message={summary} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        <Button type="button" onClick={submit} disabled={isPending}>
          {isPending ? <Loader2 className="animate-spin" /> : null}
          {t("save")}
        </Button>
      </DialogFooter>
    </>
  );
}
