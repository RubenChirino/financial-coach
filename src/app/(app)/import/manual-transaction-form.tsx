"use client";

import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import type { TransactionTarget } from "@/lib/accounts/targets";
import { TRANSACTION_CURRENCIES } from "@/lib/currency/iso";
import { useCurrencyOptions } from "@/lib/currency/use-currency-options";
import { parseCents } from "@/lib/format/parse-cents";
import type { CategoryOption } from "@/lib/transactions/actions";
import { cn } from "@/lib/utils";
import { addManualTransactionAction } from "./manual-transaction-action";
import { pickedAccount, TargetAccountField } from "./target-account-field";

type TransactionType = "expense" | "income";
type ErrorKey =
  | "manualErrorInvalidDate"
  | "manualErrorInvalidAmount"
  | "manualErrorMissingDescription"
  | "manualErrorGeneric"
  | "invalidAccountError"
  | "accountChangedError"
  | "guestNudge";

const ERRORS: Record<string, ErrorKey> = {
  invalidDate: "manualErrorInvalidDate",
  invalidAmount: "manualErrorInvalidAmount",
  missingDescription: "manualErrorMissingDescription",
  guestReadOnly: "guestNudge",
  invalidAccount: "invalidAccountError",
  accountChanged: "accountChangedError",
};

/** `crypto.randomUUID` is missing on plain-HTTP addresses (a phone on the home network). */
function newUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** One transaction typed in by hand. The date stays, to add several from the same day. */
export function ManualTransactionForm({
  categories,
  locale,
  currency: homeCurrency,
  today,
  accounts,
  initialAccountId,
}: {
  categories: CategoryOption[];
  locale: string;
  /** The user's home currency, picked to start with. */
  currency: string;
  /** "YYYY-MM-DD" from the server, so both renders agree. */
  today: string;
  accounts: readonly TransactionTarget[];
  /** The account picked to start with, when the page was opened from one. */
  initialAccountId: number | null;
}) {
  const t = useTranslations("import");
  const router = useRouter();
  const currencyOptions = useCurrencyOptions(TRANSACTION_CURRENCIES);
  const [type, setType] = useState<TransactionType>("expense");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  // The home currency when the list has it; a stored code it lacks would be
  // refused on save without the select showing it.
  const [ownCurrency, setCurrency] = useState(() =>
    TRANSACTION_CURRENCIES.includes(homeCurrency) ? homeCurrency : "EUR",
  );
  const [accountId, setAccountId] = useState(initialAccountId);
  const account = pickedAccount(accounts, accountId);
  // An account holds one currency, so choosing one settles it.
  const currency = account?.currency ?? ownCurrency;
  const [merchant, setMerchant] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);

  // The entry being saved and its id: sending the same one again after a
  // failure keeps the id, so a save that did land isn't added twice.
  const submission = useRef({ entry: "", id: "" });

  /** A field edited after a failed check: its own error goes, others stay. */
  const edited = (key: ErrorKey) => {
    if (error === key) setError(null);
  };
  const invalid = (key: ErrorKey) =>
    error === key ? { "aria-invalid": true, "aria-describedby": "manual-tx-error" } : {};

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setAdded(false);
    const cents = parseCents(amount) ?? 0;
    const problem = !date
      ? "manualErrorInvalidDate"
      : !(cents > 0)
        ? "manualErrorInvalidAmount"
        : !description.trim()
          ? "manualErrorMissingDescription"
          : null;
    setError(problem);
    if (problem) return;

    const values = {
      accountId: account?.id ?? null,
      date,
      amountCents: cents * (type === "expense" ? -1 : 1),
      currency,
      merchant,
      description,
      categoryId,
    };
    const entry = JSON.stringify(values);
    if (submission.current.entry !== entry) submission.current = { entry, id: newUuid() };
    const submissionId = submission.current.id;

    startTransition(async () => {
      const res = await addManualTransactionAction({
        submissionId,
        ...values,
      }).catch(() => ({ ok: false, error: undefined }));
      if (!res.ok) {
        setError(ERRORS[res.error ?? ""] ?? "manualErrorGeneric");
        return;
      }
      // Saved: the same values typed again are another transaction.
      submission.current = { entry: "", id: "" };
      setAdded(true);
      setAmount("");
      setMerchant("");
      setDescription("");
      setCategoryId(null);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {/* Locked while saving: the fields cleared afterwards are the ones sent. */}
      <fieldset disabled={pending} className="contents">
        <SegmentedControl
          label={t("manualType")}
          value={type}
          onChange={setType}
          options={[
            { value: "expense", label: t("manualTypeExpense") },
            { value: "income", label: t("manualTypeIncome") },
          ]}
          className="self-start"
        />
        <TargetAccountField
          id="manual-tx-account"
          accounts={accounts}
          selected={account}
          onSelect={(id) => {
            setAccountId(id);
            edited("invalidAccountError");
          }}
          hint={
            account?.bankKeepsBalance
              ? t("targetBankHint")
              : account
                ? t("manualTargetHint")
                : t("manualTargetAutoHint")
          }
        />
        <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
          <Field id="manual-tx-date" label={t("manualDateLabel")} className="max-sm:col-span-2">
            <Input
              id="manual-tx-date"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                edited("manualErrorInvalidDate");
              }}
              {...invalid("manualErrorInvalidDate")}
            />
          </Field>
          <Field id="manual-tx-amount" label={t("manualAmountLabel")}>
            <Input
              id="manual-tx-amount"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                edited("manualErrorInvalidAmount");
              }}
              className="tnum"
              {...invalid("manualErrorInvalidAmount")}
            />
          </Field>
          <Field id="manual-tx-currency" label={t("manualCurrencyLabel")}>
            <Select
              id="manual-tx-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              disabled={account !== null}
            >
              {account && !currencyOptions.some((o) => o.code === currency) ? (
                <option value={currency}>{currency}</option>
              ) : null}
              {currencyOptions.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <Field id="manual-tx-description" label={t("manualDescriptionLabel")}>
            <Input
              id="manual-tx-description"
              placeholder={t("manualDescriptionPlaceholder")}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                edited("manualErrorMissingDescription");
              }}
              {...invalid("manualErrorMissingDescription")}
            />
          </Field>
          <Field id="manual-tx-merchant" label={t("manualMerchantLabel")}>
            <Input
              id="manual-tx-merchant"
              placeholder={t("manualMerchantPlaceholder")}
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
            />
          </Field>
        </div>
        <Field id="manual-tx-category" label={t("manualCategoryLabel")}>
          <Select
            id="manual-tx-category"
            value={categoryId ?? ""}
            onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">{t("manualCategoryNone")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {locale === "es" ? c.nameEs : c.nameEn}
              </option>
            ))}
          </Select>
        </Field>
      </fieldset>
      {error ? (
        <p
          id="manual-tx-error"
          role="alert"
          className="m-0 rounded-control bg-loss-soft px-3.5 py-2.5 text-subhead text-ink-1"
        >
          {t(error)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
          {pending ? t("manualSubmitting") : t("manualSubmit")}
        </Button>
        <p role="status" className="m-0 text-subhead text-gain empty:hidden">
          {added ? t("manualSuccess") : null}
        </p>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  className,
  children,
}: {
  id: string;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
