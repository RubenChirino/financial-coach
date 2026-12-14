"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { InterestFields, readInterest } from "@/components/accounts/interest-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { AccountPurpose } from "@/db/schema";
import {
  createManualAccountAction,
  type ManualAccountInput,
  type ManualAccountKind,
  type ManualAccountRow,
  updateManualAccountAction,
} from "@/lib/accounts/manual";
import { useCurrencyOptions } from "@/lib/currency/use-currency-options";

const KINDS: ManualAccountKind[] = ["cash", "loan", "investment", "property", "vehicle", "other"];
const PURPOSES: AccountPurpose[] = ["spending", "emergency", "savings"];

/** A number field's value: null when it is empty, NaN when it isn't a number. */
function numberIn(form: HTMLFormElement, name: string): number | null {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLInputElement)) return null;
  // Half a number ("1.e") reads as empty, which would erase what was saved.
  if (field.validity.badInput) return Number.NaN;
  const text = field.value.trim().replace(",", ".");
  return text === "" ? null : Number.parseFloat(text);
}

type FormError =
  | "errorName"
  | "errorBalance"
  | "errorRate"
  | "errorMinPayment"
  | "errorInterestRate";

/** Errors only the server can find, by its code. */
const SERVER_ERRORS: Record<string, "errorCurrencyInUse"> = { currencyInUse: "errorCurrencyInUse" };

/**
 * The form's fields as an action input, or the first thing that's wrong. A new
 * account's balance can be left empty: it starts at zero. One being edited has
 * a balance already, which clearing the field must not erase.
 */
function readForm(
  form: HTMLFormElement,
  kind: ManualAccountKind,
  purpose: AccountPurpose,
  currency: string,
  isNew: boolean,
): { input: ManualAccountInput } | { error: FormError } {
  const name = String(new FormData(form).get("name") ?? "").trim();
  const amount = numberIn(form, "balance") ?? (isNew ? 0 : Number.NaN);
  if (!name) return { error: "errorName" };
  if (Number.isNaN(amount)) return { error: "errorBalance" };
  const isDebt = kind === "loan";
  const ratePct = isDebt ? numberIn(form, "rate") : null;
  const minPayment = isDebt ? numberIn(form, "minPayment") : null;
  if (ratePct !== null && !(ratePct >= 0 && ratePct <= 100)) return { error: "errorRate" };
  if (minPayment !== null && !(minPayment >= 0)) return { error: "errorMinPayment" };
  const interest =
    kind === "cash" ? readInterest(form) : { rateBps: null, catalogKey: null as string | null };
  if ("error" in interest) return { error: interest.error };
  return {
    input: {
      name,
      kind,
      balanceCents: Math.round(amount * 100),
      currency,
      purpose: kind === "cash" ? purpose : null,
      debtRateBps: ratePct === null ? null : Math.round(ratePct * 100),
      debtMinPaymentCents: minPayment === null ? null : Math.round(minPayment * 100),
      interestRateBps: interest.rateBps,
      interestCatalogKey: interest.catalogKey,
    },
  };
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
  const [error, setError] = useState<FormError | "errorCurrencyInUse" | "errorGeneric" | null>(
    null,
  );
  const [open, setOpen] = useState(true);
  const [kind, setKind] = useState<ManualAccountKind>(
    (account?.kind as ManualAccountKind) ?? defaultKind,
  );
  const [purpose, setPurpose] = useState<AccountPurpose>(account?.purpose ?? "spending");
  const [currency, setCurrency] = useState<string>(
    (account?.currency ?? homeCurrency).toUpperCase(),
  );
  const currencyOptions = useCurrencyOptions();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const read = readForm(e.currentTarget, kind, purpose, currency, !account);
    if ("error" in read) {
      setError(read.error);
      return;
    }
    const input = read.input;
    setError(null);
    startTransition(async () => {
      const res = account
        ? await updateManualAccountAction(account.id, input)
        : await createManualAccountAction(input);
      if (!res.ok) {
        setError(SERVER_ERRORS[res.error ?? ""] ?? "errorGeneric");
        return;
      }
      router.refresh();
      setOpen(false);
    });
  }

  const fid = account ? `manual-${account.id}` : "manual-new";
  const initialBalance = account != null ? (Math.abs(account.balanceCents) / 100).toFixed(2) : "";
  const initialRate = account?.debtRateBps != null ? String(account.debtRateBps / 100) : "";
  const initialMin =
    account?.debtMinPaymentCents != null ? (account.debtMinPaymentCents / 100).toFixed(2) : "";

  // Property and vehicles have a value, not transactions to fill them with.
  const canStartEmpty = !account && kind !== "property" && kind !== "vehicle";
  const errorId = `${fid}-error`;
  const invalid = (field: FormError) =>
    error === field ? { "aria-invalid": true, "aria-describedby": errorId } : {};

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {/* Told to close once the sheet has slid out, so the parent can unmount it. */}
      <SheetContent onCloseAutoFocus={onClose}>
        <SheetHeader>
          <SheetTitle>{account ? t("manual.editTitle") : t("manual.title")}</SheetTitle>
          <SheetDescription>{t("manual.hint")}</SheetDescription>
        </SheetHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-4">
          <Field id={`${fid}-name`} label={t("manual.nameLabel")}>
            <Input
              id={`${fid}-name`}
              name="name"
              autoComplete="off"
              defaultValue={account?.name ?? ""}
              placeholder={t("manual.namePlaceholder")}
              {...invalid("errorName")}
            />
          </Field>

          <Field id={`${fid}-kind`} label={t("manual.kindLabel")}>
            <Select
              id={`${fid}-kind`}
              value={kind}
              onChange={(e) => setKind(e.target.value as ManualAccountKind)}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`manual.kind.${k}`)}
                </option>
              ))}
            </Select>
          </Field>

          <div>
            <div className="grid grid-cols-2 items-end gap-3">
              <Field
                id={`${fid}-balance`}
                label={`${kind === "loan" ? t("manual.owedLabel") : t("manual.balanceLabel")} (${currency})`}
              >
                <Input
                  id={`${fid}-balance`}
                  name="balance"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  defaultValue={initialBalance}
                  placeholder="0.00"
                  className="sensitive-input tnum"
                  aria-describedby={canStartEmpty ? `${fid}-balance-hint` : undefined}
                  {...invalid("errorBalance")}
                />
              </Field>
              <Field id={`${fid}-currency`} label={t("manual.currencyLabel")}>
                <Select
                  id={`${fid}-currency`}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {currencyOptions.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {canStartEmpty ? (
              <Hint id={`${fid}-balance-hint`}>{t("manual.emptyBalanceHint")}</Hint>
            ) : null}
            {currency !== homeCurrency.toUpperCase() ? (
              <Hint>{t("manual.currencyHint", { home: homeCurrency.toUpperCase() })}</Hint>
            ) : null}
          </div>

          {kind === "cash" ? (
            <Field id={`${fid}-purpose`} label={t("manual.purposeLabel")}>
              <Select
                id={`${fid}-purpose`}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as AccountPurpose)}
                aria-describedby={`${fid}-purpose-hint`}
              >
                {PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {t(`purpose.${p}`)}
                  </option>
                ))}
              </Select>
              <Hint id={`${fid}-purpose-hint`}>{t("manual.purposeHint")}</Hint>
            </Field>
          ) : null}

          {kind === "cash" ? (
            <InterestFields
              idPrefix={fid}
              currency={currency}
              initialRateBps={account?.interestRateBps}
              initialCatalogKey={account?.interestCatalogKey}
              invalid={error === "errorInterestRate"}
              errorId={errorId}
            />
          ) : null}

          {kind === "loan" ? (
            <div>
              <div className="grid grid-cols-2 items-end gap-3">
                <Field id={`${fid}-rate`} label={t("manual.rateLabel")}>
                  <Input
                    id={`${fid}-rate`}
                    name="rate"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    max="100"
                    defaultValue={initialRate}
                    placeholder={t("manual.ratePlaceholder")}
                    className="tnum"
                    {...invalid("errorRate")}
                  />
                </Field>
                <Field id={`${fid}-min`} label={`${t("manual.minPaymentLabel")} (${currency})`}>
                  <Input
                    id={`${fid}-min`}
                    name="minPayment"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    defaultValue={initialMin}
                    placeholder="0.00"
                    className="sensitive-input tnum"
                    {...invalid("errorMinPayment")}
                  />
                </Field>
              </div>
              <Hint>{t("manual.loanHint")}</Hint>
            </div>
          ) : null}

          {error ? (
            <p
              id={errorId}
              role="alert"
              className="m-0 rounded-control bg-loss-soft px-3.5 py-2.5 text-subhead text-ink-1"
            >
              {t(`manual.${error}`)}
            </p>
          ) : null}

          <SheetFooter>
            <Button
              type="button"
              variant="glass"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              {t("manual.cancel")}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              {t("manual.save")}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function Hint({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 text-caption text-ink-3">
      {children}
    </p>
  );
}
