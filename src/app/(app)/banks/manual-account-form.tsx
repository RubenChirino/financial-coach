"use client";

import { Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import type { AccountPurpose } from "@/db/schema";
import {
  createManualAccountAction,
  type ManualAccountInput,
  type ManualAccountKind,
  type ManualAccountRow,
  updateManualAccountAction,
} from "@/lib/accounts/manual";
import { ACCOUNT_CURRENCIES } from "@/lib/currency/codes";

const KINDS: ManualAccountKind[] = ["cash", "loan", "investment", "property", "vehicle", "other"];
const PURPOSES: AccountPurpose[] = ["spending", "emergency", "savings"];

const inputClass =
  "h-9.5 w-full rounded-lg border border-[color:var(--border-default)] bg-[color:var(--surface-app)] px-3 py-2 text-[13.5px] outline-none focus:border-[color:var(--brand-primary)]";
const labelClass = "mb-1 block text-[12px] font-medium text-[color:var(--text-secondary)]";

/** "19,9" or "19.9" → 1990 bps; "" → null; NaN when it isn't a number. */
function parseDecimal(raw: FormDataEntryValue | null): number | null {
  const text = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (text === "") return null;
  return Number.parseFloat(text);
}

type FormError = "errorName" | "errorBalance" | "errorRate" | "errorMinPayment";

/** The form's fields as an action input, or the first thing that's wrong. */
function readForm(
  fd: FormData,
  kind: ManualAccountKind,
  purpose: AccountPurpose,
  currency: string,
): { input: ManualAccountInput } | { error: FormError } {
  const name = String(fd.get("name") ?? "").trim();
  const amount = Number.parseFloat(String(fd.get("balance") ?? "0").replace(",", "."));
  if (!name) return { error: "errorName" };
  if (Number.isNaN(amount)) return { error: "errorBalance" };
  const isDebt = kind === "loan";
  const ratePct = isDebt ? parseDecimal(fd.get("rate")) : null;
  const minPayment = isDebt ? parseDecimal(fd.get("minPayment")) : null;
  if (ratePct !== null && !(ratePct >= 0 && ratePct <= 100)) return { error: "errorRate" };
  if (minPayment !== null && !(minPayment >= 0)) return { error: "errorMinPayment" };
  return {
    input: {
      name,
      kind,
      balanceCents: Math.round(amount * 100),
      currency,
      purpose: kind === "cash" ? purpose : null,
      debtRateBps: ratePct === null ? null : Math.round(ratePct * 100),
      debtMinPaymentCents: minPayment === null ? null : Math.round(minPayment * 100),
    },
  };
}

/** "USD — US Dollar" for each code, in the UI language. */
function useCurrencyOptions(): { code: string; label: string }[] {
  const locale = useLocale();
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      names = null;
    }
    return ACCOUNT_CURRENCIES.map((code) => {
      const name = names?.of(code);
      return { code, label: name && name !== code ? `${code} — ${name}` : code };
    });
  }, [locale]);
}

interface Props {
  /** The user's home currency: new accounts start in it, totals convert to it. */
  currency: string;
  account?: ManualAccountRow | null;
  /** The kind picked when the form opens for a new account. */
  defaultKind?: ManualAccountKind;
  onClose: () => void;
}

/**
 * Create / edit a manual (non-bank) account: money accounts (with what the
 * money is for), debts (with their rate and minimum payment), investments,
 * property or vehicles. Manual balances count toward net worth; debts are
 * subtracted (the server stores them negative).
 */
export function ManualAccountForm({
  currency: homeCurrency,
  account,
  defaultKind = "cash",
  onClose,
}: Props) {
  const t = useTranslations("bank");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<ManualAccountKind>(
    (account?.kind as ManualAccountKind) ?? defaultKind,
  );
  const [purpose, setPurpose] = useState<AccountPurpose>(account?.purpose ?? "spending");
  const [currency, setCurrency] = useState<string>(
    (account?.currency ?? homeCurrency).toUpperCase(),
  );
  const currencyOptions = useCurrencyOptions();
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const read = readForm(new FormData(e.currentTarget), kind, purpose, currency);
    if ("error" in read) {
      setError(t(`manual.${read.error}`));
      return;
    }
    const input = read.input;
    setError(null);
    startTransition(async () => {
      const res = account
        ? await updateManualAccountAction(account.id, input)
        : await createManualAccountAction(input);
      if (!res.ok) {
        setError(t("manual.errorGeneric"));
        return;
      }
      router.refresh();
      onClose();
    });
  }

  const fid = account ? `manual-${account.id}` : "manual-new";
  const initialBalance = account != null ? (Math.abs(account.balanceCents) / 100).toFixed(2) : "";
  const initialRate = account?.debtRateBps != null ? String(account.debtRateBps / 100) : "";
  const initialMin =
    account?.debtMinPaymentCents != null ? (account.debtMinPaymentCents / 100).toFixed(2) : "";

  const modal = (
    // biome-ignore lint/a11y/noStaticElementInteractions: decorative scrim; the <dialog> inside carries the semantics and Escape handling, and an interactive role here would wrongly enter the tab order.
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <dialog
        open
        aria-modal="true"
        className="static w-full max-w-md rounded-group border border-stroke bg-sheet text-ink-1 shadow-float p-6"
        aria-labelledby={`${fid}-title`}
      >
        <div className="flex items-center justify-between">
          <h2 id={`${fid}-title`} className="text-[15px] font-semibold">
            {account ? t("manual.editTitle") : t("manual.title")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[color:var(--text-tertiary)] hover:bg-[color:var(--surface-app)]"
            aria-label={t("manual.cancel")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-[12px] text-[color:var(--text-tertiary)]">{t("manual.hint")}</p>

        <form onSubmit={onSubmit} className="mt-4 space-y-3">
          <div>
            <label htmlFor={`${fid}-name`} className={labelClass}>
              {t("manual.nameLabel")}
            </label>
            <input
              id={`${fid}-name`}
              ref={nameRef}
              name="name"
              defaultValue={account?.name ?? ""}
              placeholder={t("manual.namePlaceholder")}
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={`${fid}-kind`} className={labelClass}>
              {t("manual.kindLabel")}
            </label>
            <select
              id={`${fid}-kind`}
              value={kind}
              onChange={(e) => setKind(e.target.value as ManualAccountKind)}
              className={inputClass}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`manual.kind.${k}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
              <div className="flex flex-col justify-end">
                <label htmlFor={`${fid}-balance`} className={labelClass}>
                  {kind === "loan" ? t("manual.owedLabel") : t("manual.balanceLabel")} ({currency})
                </label>
                <input
                  id={`${fid}-balance`}
                  name="balance"
                  type="number"
                  step="0.01"
                  defaultValue={initialBalance}
                  placeholder="0.00"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col justify-end">
                <label htmlFor={`${fid}-currency`} className={labelClass}>
                  {t("manual.currencyLabel")}
                </label>
                <select
                  id={`${fid}-currency`}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={inputClass}
                >
                  {currencyOptions.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {currency !== homeCurrency.toUpperCase() ? (
              <p className="mt-1 text-[11.5px] text-[color:var(--text-tertiary)]">
                {t("manual.currencyHint", { home: homeCurrency.toUpperCase() })}
              </p>
            ) : null}
          </div>

          {kind === "cash" ? (
            <div>
              <label htmlFor={`${fid}-purpose`} className={labelClass}>
                {t("manual.purposeLabel")}
              </label>
              <select
                id={`${fid}-purpose`}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as AccountPurpose)}
                className={inputClass}
              >
                {PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {t(`purpose.${p}`)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11.5px] text-[color:var(--text-tertiary)]">
                {t("manual.purposeHint")}
              </p>
            </div>
          ) : null}

          {kind === "loan" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col justify-end">
                  <label htmlFor={`${fid}-rate`} className={labelClass}>
                    {t("manual.rateLabel")}
                  </label>
                  <input
                    id={`${fid}-rate`}
                    name="rate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    defaultValue={initialRate}
                    placeholder={t("manual.ratePlaceholder")}
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <label htmlFor={`${fid}-min`} className={labelClass}>
                    {t("manual.minPaymentLabel")} ({currency})
                  </label>
                  <input
                    id={`${fid}-min`}
                    name="minPayment"
                    type="number"
                    step="0.01"
                    min="0"
                    defaultValue={initialMin}
                    placeholder="0.00"
                    className={inputClass}
                  />
                </div>
              </div>
              <p className="text-[11.5px] text-[color:var(--text-tertiary)]">
                {t("manual.loanHint")}
              </p>
            </>
          ) : null}

          {error ? (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300">
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isPending}
              className="rounded-lg border border-[color:var(--border-default)] bg-[color:var(--surface-card)] px-4 py-2 text-[13px] font-medium hover:bg-[color:var(--surface-app)] disabled:opacity-50"
            >
              {t("manual.cancel")}
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[color:var(--brand-primary)] px-4 py-2 text-[13px] font-semibold text-brand-ink hover:bg-[color:var(--brand-primary)]/90 disabled:opacity-50"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("manual.save")}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modal, document.body);
}
