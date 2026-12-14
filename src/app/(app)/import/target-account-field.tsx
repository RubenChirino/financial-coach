"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { TransactionTarget } from "@/lib/accounts/targets";

/**
 * The account `selectedId` names, or null for "Automatic": also when it has
 * been deleted since it was picked.
 */
export function pickedAccount(
  accounts: readonly TransactionTarget[],
  selectedId: number | null,
): TransactionTarget | null {
  return accounts.find((a) => a.id === selectedId) ?? null;
}

/** Which account the transactions go into. Hidden until there is one to choose. */
export function TargetAccountField({
  id,
  accounts,
  selected,
  onSelect,
  disabled,
  hint,
  invalid,
}: {
  id: string;
  accounts: readonly TransactionTarget[];
  selected: TransactionTarget | null;
  onSelect: (id: number | null) => void;
  disabled?: boolean;
  /** What the choice means, under the field. */
  hint: ReactNode;
  invalid?: { "aria-invalid"?: boolean; "aria-describedby"?: string };
}) {
  const t = useTranslations("import");
  if (accounts.length === 0) return null;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{t("targetLabel")}</Label>
      <Select
        id={id}
        value={selected?.id ?? ""}
        onChange={(e) => onSelect(e.target.value ? Number(e.target.value) : null)}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        {...invalid}
      >
        <option value="">{t("targetAuto")}</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {accountLabel(a)}
          </option>
        ))}
      </Select>
      <p id={`${id}-hint`} className="m-0 text-subhead text-ink-3">
        {hint}
      </p>
    </div>
  );
}

/** "Santander · Checking •• 1332 (EUR)": enough to tell two accounts apart. */
function accountLabel(a: TransactionTarget): string {
  const name = a.bankName && a.bankName !== a.name ? `${a.bankName} · ${a.name}` : a.name;
  // An imported account's name already ends in those digits.
  const digits = a.ibanLast4 && !name.includes(a.ibanLast4) ? ` •• ${a.ibanLast4}` : "";
  return `${name}${digits} (${a.currency})`;
}
