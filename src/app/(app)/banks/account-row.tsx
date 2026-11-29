"use client";

import { Landmark, Loader2, Pencil, Trash2, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { AccountBalance, ConvertedAmount } from "@/components/converted-amount";
import { useToast } from "@/components/toaster";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { AccountPurpose } from "@/db/schema";
import { deleteAccountAction } from "@/lib/accounts/actions";
import { type ManualAccountRow, setAccountPurposeAction } from "@/lib/accounts/manual";
import type { InstitutionGroup } from "@/lib/dashboard/summary";
import { ManualAccountForm } from "./manual-account-form";

type Account = InstitutionGroup["accounts"][number];

const PURPOSES: AccountPurpose[] = ["spending", "emergency", "savings"];
const MONEY_KINDS = new Set(["bank", "cash"]);

interface Props {
  account: Account;
  intlLocale: string;
  /** Guests can't change anything, so the controls are left out. */
  readOnly: boolean;
}

export function AccountRow({ account, intlLocale, readOnly }: Props) {
  const { id, name, ibanLast4, balanceCents, currency, kind } = account;
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const tCommon = useTranslations("common");
  const tBank = useTranslations("bank");
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const isMoney = MONEY_KINDS.has(kind);
  const isDebt = kind === "loan";

  async function handleDelete(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const ok = await confirm({
      title: tBank("deleteAccountTitle"),
      description: tBank("deleteAccountBody", { name }),
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const res = await deleteAccountAction(id);
      if (!res.ok) {
        toast.error({ title: tBank("deleteAccountError") });
        return;
      }
      toast.success({ title: tBank("deleteAccountDone"), description: name });
      router.refresh();
    });
  }

  function handlePurpose(next: AccountPurpose) {
    start(async () => {
      const res = await setAccountPurposeAction(id, next === "spending" ? null : next);
      if (!res.ok) {
        toast.error({ title: tBank("row.purposeError") });
        return;
      }
      router.refresh();
    });
  }

  const editRow: ManualAccountRow = {
    id,
    name,
    kind,
    balanceCents,
    currency,
    purpose: account.purpose,
    debtRateBps: account.debtRateBps,
    debtMinPaymentCents: account.debtMinPaymentCents,
  };

  return (
    <li>
      <div className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-[color:var(--brand-primary-soft)]">
        <Link
          href={`/transactions?accountId=${id}`}
          className="flex min-w-0 flex-1 items-center gap-4"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[color:var(--surface-app)] text-[color:var(--text-tertiary)]">
            {isDebt ? <Landmark className="h-4 w-4" /> : <Wallet className="h-4 w-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-medium">{name}</div>
            {isDebt ? (
              <div className="text-[11px] text-[color:var(--text-tertiary)]">
                {account.debtRateBps === null
                  ? tBank("row.rateUnknown")
                  : tBank("row.rate", { rate: account.debtRateBps / 100 })}
                {account.debtMinPaymentCents ? (
                  <>
                    {" · "}
                    {tBank("row.minPayment")}{" "}
                    <ConvertedAmount
                      cents={account.debtMinPaymentCents}
                      currency={currency}
                      intlLocale={intlLocale}
                    />
                  </>
                ) : null}
              </div>
            ) : ibanLast4 ? (
              <div className="text-[11px] text-[color:var(--text-tertiary)]">••{ibanLast4}</div>
            ) : null}
          </div>
          <div className="tnum shrink-0 text-[14px] font-semibold">
            <AccountBalance cents={balanceCents} currency={currency} intlLocale={intlLocale} />
          </div>
        </Link>
        {isMoney ? (
          <select
            value={account.purpose ?? "spending"}
            onChange={(e) => handlePurpose(e.target.value as AccountPurpose)}
            disabled={readOnly || pending}
            aria-label={tBank("row.purposeAria", { name })}
            title={tBank("row.purposeAria", { name })}
            className="shrink-0 rounded-md border border-[color:var(--border-default)] bg-[color:var(--surface-card)] px-2 py-1 text-[11.5px] text-[color:var(--text-secondary)] outline-none focus:border-[color:var(--brand-primary)] disabled:opacity-60"
          >
            {PURPOSES.map((p) => (
              <option key={p} value={p}>
                {tBank(`purpose.${p}`)}
              </option>
            ))}
          </select>
        ) : null}
        {account.isManual && !readOnly ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            disabled={pending}
            title={tBank("row.edit")}
            aria-label={tBank("row.edit")}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[color:var(--text-tertiary)] opacity-0 transition-opacity hover:bg-[color:var(--surface-app)] hover:text-[color:var(--text-primary)] group-hover:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-40"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={handleDelete}
          disabled={pending}
          title={tBank("deleteAccountTitle")}
          aria-label={tBank("deleteAccountTitle")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[color:var(--text-tertiary)] opacity-0 transition-opacity hover:bg-red-500/10 hover:text-red-500 group-hover:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-40"
        >
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      {editing ? (
        <ManualAccountForm
          currency={currency}
          account={editRow}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </li>
  );
}
