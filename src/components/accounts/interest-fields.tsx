"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formatRate } from "@/lib/format/percent";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { catalogEntry, catalogFor } from "@/lib/interest/catalog";

/** Field names the enclosing form reads; see `readInterest`. */
export const INTEREST_BANK_FIELD = "interestBank";
export const INTEREST_RATE_FIELD = "interestRate";

export type InterestError = "errorInterestRate";

/**
 * The interest a form's fields say, or what is wrong with them. An empty rate
 * is no interest; a bank with no rate is ignored.
 */
export function readInterest(
  form: HTMLFormElement,
): { rateBps: number | null; catalogKey: string | null } | { error: InterestError } {
  const field = form.elements.namedItem(INTEREST_RATE_FIELD);
  if (!(field instanceof HTMLInputElement)) return { rateBps: null, catalogKey: null };
  if (field.validity.badInput) return { error: "errorInterestRate" };
  const text = field.value.trim().replace(",", ".");
  if (text === "") return { rateBps: null, catalogKey: null };
  const pct = Number(text);
  if (!(pct >= 0 && pct <= 100)) return { error: "errorInterestRate" };
  const bank = String(new FormData(form).get(INTEREST_BANK_FIELD) ?? "");
  return { rateBps: Math.round(pct * 100), catalogKey: catalogEntry(bank) ? bank : null };
}

const pctOf = (bps: number | null | undefined) => (bps == null ? "" : String(bps / 100));

/**
 * Which bank the account is at, from the curated list, and the yearly rate it
 * pays. Picking a bank fills in its rate, which stays editable; both are
 * optional. Only banks with a rate in the account's currency are offered, and
 * a bank picked for another currency falls back to "Other" when it changes.
 */
export function InterestFields({
  idPrefix,
  currency,
  initialRateBps,
  initialCatalogKey,
  invalid = false,
  errorId,
}: {
  idPrefix: string;
  currency: string;
  initialRateBps?: number | null;
  initialCatalogKey?: string | null;
  /** The rate field is wrong; `errorId` names the message. */
  invalid?: boolean;
  errorId?: string;
}) {
  const t = useTranslations("bank.interest");
  const intlLocale = intlLocaleFor(useLocale());
  const groups = catalogFor(currency);
  const [picked, setPicked] = useState(initialCatalogKey ?? "");
  const [rate, setRate] = useState(pctOf(initialRateBps));
  const entry = catalogEntry(picked);
  // A bank for another currency than the account's isn't offered, so it isn't picked either.
  const bank = entry && entry.currency === currency.toUpperCase() ? entry : null;
  const hintId = `${idPrefix}-interest-hint`;
  const date = (day: string) =>
    new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(`${day}T00:00:00Z`),
    );

  return (
    <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0">
      <legend className="mb-2 text-callout font-semibold text-ink-1">{t("legend")}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_8rem] items-end gap-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${idPrefix}-interest-bank`}>{t("bankLabel")}</Label>
          <Select
            id={`${idPrefix}-interest-bank`}
            name={INTEREST_BANK_FIELD}
            value={bank?.key ?? ""}
            onChange={(e) => {
              const next = catalogEntry(e.target.value);
              setPicked(e.target.value);
              if (next) setRate(pctOf(next.rateBps));
            }}
            aria-describedby={hintId}
          >
            <option value="">{t("bankOther")}</option>
            {groups.map((g) => (
              <optgroup key={g.bank} label={g.bank}>
                {g.entries.map((e) => (
                  <option key={e.key} value={e.key}>
                    {`${g.bank} · ${t(`product.${e.key}`)} · ${formatRate(e.rateBps, intlLocale)} %`}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${idPrefix}-interest-rate`}>{t("rateLabel")}</Label>
          <Input
            id={`${idPrefix}-interest-rate`}
            name={INTEREST_RATE_FIELD}
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            max="100"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder={t("ratePlaceholder")}
            className="tnum"
            aria-describedby={hintId}
            {...(invalid ? { "aria-invalid": true, "aria-errormessage": errorId } : {})}
          />
        </div>
      </div>
      <p id={hintId} className="m-0 text-caption text-ink-3">
        {bank ? (
          <>
            {t("bankHint", { bank: bank.bank, date: date(bank.checkedOn) })}{" "}
            <a
              href={bank.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-ink-2 underline underline-offset-2"
            >
              {t("source")}
            </a>
          </>
        ) : (
          t("hint")
        )}
      </p>
    </fieldset>
  );
}
