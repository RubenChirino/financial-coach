"use client";

import { Info, Loader2, SlidersHorizontal, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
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
  MAX_EMERGENCY_MONTHS,
  MIN_MONTHS_OF_DATA,
  type Sizing,
} from "@/lib/investments/sizing";
import { BPS } from "@/lib/investments/types";
import { cn } from "@/lib/utils";
import { ActionButton, Field, FormError, Notice, useErrorText } from "./fields";
import { fmtPct } from "./format";

/** How much to invest now and each month, with the math shown. */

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
    <ConvertedAmount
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
    <section className="coin-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold">{t("title")}</h3>
          <p className="mt-0.5 text-[12px] leading-snug text-[color:var(--text-tertiary)]">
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
          <Notice tone="warning" icon={<TriangleAlert className="text-[color:var(--warning)]" />}>
            <GuardText sizing={s} money={money} />
          </Notice>
        </div>
      ) : null}

      <dl className="mt-3 grid gap-1.5 text-[13px]">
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
        <Row label={t("share")}>{fmtPct(s.maxDeployBps / BPS, intlLocale, false)}</Row>
        <Row label={t("deployable")} strong highlight>
          {money(s.deployableCents)}
        </Row>
      </dl>

      <div className="mt-3 border-t border-[color:var(--border-default)] pt-3">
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
          <p className="flex items-start gap-1.5 text-[12px] text-[color:var(--text-tertiary)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t("unconverted", { count: s.unconvertedAccounts })}
          </p>
        ) : null}
        {s.debtNotice ? (
          <p className="flex items-start gap-1.5 text-[12px] text-[color:var(--text-tertiary)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t("debt")}
          </p>
        ) : null}
        {holdingsValueCents > 0 ? (
          <p className="text-[12px] text-[color:var(--text-tertiary)]">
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
        highlight && "rounded-lg bg-[color:var(--brand-primary-soft)] px-2 py-1.5",
      )}
    >
      <dt className="min-w-0">
        <span className={cn(strong ? "font-semibold" : "text-[color:var(--text-secondary)]")}>
          {label}
        </span>
        {hint ? (
          <span className="block text-[12px] leading-snug text-[color:var(--text-tertiary)]">
            {hint}
          </span>
        ) : null}
      </dt>
      <dd className={cn("shrink-0 tabular-nums", strong && "font-semibold")}>{children}</dd>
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
  const [months, setMonths] = useState(settings.emergencyMonthsOverride?.toString() ?? "");
  const [deploy, setDeploy] = useState(pctInput(settings.maxDeployBps, intlLocale));
  const [monthly, setMonthly] = useState(pctInput(settings.monthlyContributionBps, intlLocale));
  const [spending, setSpending] = useState(
    centsInput(settings.monthlyExpenseOverrideCents, intlLocale),
  );
  const [income, setIncome] = useState(centsInput(settings.monthlyIncomeOverrideCents, intlLocale));
  const [allowSells, setAllowSells] = useState(settings.allowSells);
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const emergencyMonthsOverride = parseMonths(months);
    const maxDeployBps = parsePctBps(deploy);
    const monthlyContributionBps = parsePctBps(monthly);
    const monthlyExpenseOverrideCents = parseMonthlyCents(spending);
    const monthlyIncomeOverrideCents = parseMonthlyCents(income);
    if (
      emergencyMonthsOverride === undefined ||
      maxDeployBps === undefined ||
      monthlyContributionBps === undefined ||
      monthlyExpenseOverrideCents === undefined ||
      monthlyIncomeOverrideCents === undefined
    ) {
      setError("invalid_input");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await saveSizingSettingsAction({
        emergencyMonthsOverride,
        maxDeployBps,
        monthlyContributionBps,
        monthlyExpenseOverrideCents,
        monthlyIncomeOverrideCents,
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
            label={t("spending", { currency: home })}
            hint={t("spendingHint", { min: MIN_MONTHS_OF_DATA })}
          >
            <Input
              id="inv-sizing-spending"
              inputMode="decimal"
              autoComplete="off"
              placeholder={t("automatic")}
              value={spending}
              onChange={(e) => setSpending(e.target.value)}
            />
          </Field>
          <Field
            id="inv-sizing-income"
            label={t("income", { currency: home })}
            hint={t("incomeHint")}
          >
            <Input
              id="inv-sizing-income"
              inputMode="decimal"
              autoComplete="off"
              placeholder={t("automatic")}
              value={income}
              onChange={(e) => setIncome(e.target.value)}
            />
          </Field>
        </div>
        <Field
          id="inv-sizing-months"
          label={t("months")}
          hint={t("monthsHint", { base: EMERGENCY_BASE_MONTHS, max: MAX_EMERGENCY_MONTHS })}
        >
          <Input
            id="inv-sizing-months"
            inputMode="numeric"
            autoComplete="off"
            placeholder={t("automatic")}
            value={months}
            onChange={(e) => setMonths(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id="inv-sizing-deploy"
            label={t("deploy")}
            hint={t("deployHint", { pct: DEFAULT_MAX_DEPLOY_BPS / 100 })}
          >
            <Input
              id="inv-sizing-deploy"
              inputMode="decimal"
              autoComplete="off"
              placeholder={String(DEFAULT_MAX_DEPLOY_BPS / 100)}
              value={deploy}
              onChange={(e) => setDeploy(e.target.value)}
            />
          </Field>
          <Field
            id="inv-sizing-monthly"
            label={t("monthly")}
            hint={t("monthlyHint", { pct: DEFAULT_CONTRIBUTION_BPS / 100 })}
          >
            <Input
              id="inv-sizing-monthly"
              inputMode="decimal"
              autoComplete="off"
              placeholder={String(DEFAULT_CONTRIBUTION_BPS / 100)}
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
            />
          </Field>
        </div>
        <label className="flex items-start gap-2.5 text-[13px]">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[color:var(--brand-primary)]"
            checked={allowSells}
            onChange={(e) => setAllowSells(e.target.checked)}
          />
          <span>
            <span className="font-medium">{t("allowSells")}</span>
            <span className="block text-[12px] text-[color:var(--text-tertiary)]">
              {t("allowSellsHint", { months: CONTRIBUTION_MONTHS })}
            </span>
          </span>
        </label>
        <FormError message={error ? errorText(error) : null} />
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
