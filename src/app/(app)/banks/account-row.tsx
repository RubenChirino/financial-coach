"use client";

import {
  Check,
  Ellipsis,
  FileUp,
  ListMinus,
  Loader2,
  Pencil,
  Percent,
  PiggyBank,
  Plus,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { InterestRateSheet } from "@/components/accounts/interest-rate-sheet";
import { Sparkline } from "@/components/charts/sparkline";
import { AccountBalance } from "@/components/converted-amount";
import { Delta } from "@/components/money/delta";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { useToast } from "@/components/toaster";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { ListRow } from "@/components/ui/list-row";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AccountPurpose } from "@/db/schema";
import { deleteAccountAction } from "@/lib/accounts/actions";
import { setAccountPurposeAction } from "@/lib/accounts/manual";
import type { InstitutionGroup } from "@/lib/dashboard/summary";
import { formatRate } from "@/lib/format/percent";
import type { AccountRow as HomeAccountRow } from "@/lib/home/account-groups";
import { monthlyEstimate } from "@/lib/interest/accrual";
import { cn } from "@/lib/utils";
import { ManualAccountForm } from "./manual-account-form";

type Account = InstitutionGroup["accounts"][number];

const PURPOSES: AccountPurpose[] = ["spending", "emergency", "savings"];
const MONEY_KINDS = new Set(["bank", "cash"]);

const itemClass =
  "flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-callout font-medium text-ink-1 transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-ink-2";

interface Props {
  account: Account;
  trend: HomeAccountRow["trend"];
  /** The linked bank, to suggest its interest rate; null for other accounts. */
  institutionName?: string | null;
  intlLocale: string;
  /** Guests can't change anything, so the menu is left out. */
  readOnly: boolean;
}

/**
 * One account: its balance and last 30 days, a link to its transactions, and
 * a menu to say what the money is for, edit it or delete it.
 */
export function AccountRow({
  account,
  trend,
  institutionName = null,
  intlLocale,
  readOnly,
}: Props) {
  const { id, name, balanceCents, currency } = account;
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const tCommon = useTranslations("common");
  const t = useTranslations("bank");
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [settingRate, setSettingRate] = useState(false);
  const isMoney = MONEY_KINDS.has(account.kind);
  const purpose = account.purpose ?? "spending";
  const href = `/transactions?accountId=${id}`;

  async function remove() {
    const ok = await confirm({
      title: t("deleteAccountTitle"),
      description: t("deleteAccountBody", { name }),
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const res = await deleteAccountAction(id);
      if (!res.ok) {
        toast.error({ title: t("deleteAccountError") });
        return;
      }
      toast.success({ title: t("deleteAccountDone"), description: name });
      router.refresh();
    });
  }

  function setPurpose(next: AccountPurpose) {
    if (next === purpose) return;
    start(async () => {
      const res = await setAccountPurposeAction(id, next === "spending" ? null : next);
      if (!res.ok) {
        toast.error({ title: t("row.purposeError") });
        return;
      }
      router.refresh();
    });
  }

  return (
    <li id={`account-${id}`} className="flex items-center">
      <ListRow
        href={href}
        className="min-w-0 flex-1"
        leading={<Monogram name={name} size="sm" shape="square" />}
        title={name}
        subtitle={<Details account={account} intlLocale={intlLocale} />}
        trend={trend ? <Trend values={trend.values} /> : null}
        value={<AccountBalance cents={balanceCents} currency={currency} intlLocale={intlLocale} />}
        valueSub={trend ? <Delta ratio={trend.changePct} intlLocale={intlLocale} /> : null}
      />
      {readOnly ? null : (
        <Popover>
          <PopoverTrigger asChild>
            <IconButton
              variant="plain"
              label={t("row.menu", { name })}
              disabled={pending}
              className="-ml-1"
            >
              {pending ? <Loader2 className="animate-spin" /> : <Ellipsis />}
            </IconButton>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-2">
            {isMoney ? (
              <fieldset className="m-0 border-0 border-b border-stroke p-0 pb-2">
                <legend className="px-3 pt-1 pb-1.5 text-caption font-semibold text-ink-3">
                  {t("manual.purposeLabel")}
                </legend>
                {PURPOSES.map((p) => (
                  <MenuButton key={p} onClick={() => setPurpose(p)} pressed={p === purpose}>
                    <Check aria-hidden className={cn(p !== purpose && "invisible")} />
                    {t(`purpose.${p}`)}
                  </MenuButton>
                ))}
              </fieldset>
            ) : null}
            <div className={cn(isMoney && "pt-2")}>
              <Link href={href} className={itemClass}>
                <ListMinus aria-hidden />
                {t("viewTransactions")}
              </Link>
              {account.kind === "property" || account.kind === "vehicle" ? null : (
                <>
                  <Link href={`/import?account=${id}#import-manual-card`} className={itemClass}>
                    <Plus aria-hidden />
                    {t("row.addTransaction")}
                  </Link>
                  <Link href={`/import?account=${id}#import-upload-card`} className={itemClass}>
                    <FileUp aria-hidden />
                    {t("row.importFile")}
                  </Link>
                </>
              )}
              {isMoney ? (
                <InterestItems
                  id={id}
                  hasRate={account.interestRateBps !== null}
                  hasOverview={account.hasInterestHistory}
                  onSetRate={() => setSettingRate(true)}
                />
              ) : null}
              {account.isManual ? (
                <MenuButton onClick={() => setEditing(true)}>
                  <Pencil aria-hidden />
                  {t("row.edit")}
                </MenuButton>
              ) : null}
              <MenuButton onClick={remove} className="text-loss [&_svg]:text-loss">
                <Trash2 aria-hidden />
                {t("deleteAccountTitle")}
              </MenuButton>
            </div>
          </PopoverContent>
        </Popover>
      )}
      {settingRate ? (
        <InterestRateSheet
          account={account}
          institutionName={institutionName}
          onClose={() => setSettingRate(false)}
        />
      ) : null}
      {editing ? (
        <ManualAccountForm
          currency={currency}
          account={account}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </li>
  );
}

/** A money account's interest: its overview, once it has or had a rate, and setting the rate. */
function InterestItems({
  id,
  hasRate,
  hasOverview,
  onSetRate,
}: {
  id: number;
  hasRate: boolean;
  hasOverview: boolean;
  onSetRate: () => void;
}) {
  const t = useTranslations("bank.interest");
  return (
    <>
      {hasOverview ? (
        <Link href={`/banks?interest=${id}`} replace scroll={false} className={itemClass}>
          <PiggyBank aria-hidden />
          {t("open")}
        </Link>
      ) : null}
      <MenuButton onClick={onSetRate}>
        <Percent aria-hidden />
        {hasRate ? t("change") : t("set")}
      </MenuButton>
    </>
  );
}

function MenuButton({
  onClick,
  pressed,
  className,
  children,
}: {
  onClick: () => void;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <PopoverClose>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={pressed}
        className={cn(itemClass, className)}
      >
        {children}
      </button>
    </PopoverClose>
  );
}

/** The line under the name: the rate and minimum of a debt, else the digits and the purpose. */
function Details({ account: a, intlLocale }: { account: Account; intlLocale: string }) {
  const t = useTranslations("bank");
  if (a.kind === "loan") {
    const rate =
      a.debtRateBps === null
        ? t("row.rateUnknown")
        : t("row.rate", { rate: formatRate(a.debtRateBps, intlLocale) });
    if (!a.debtMinPaymentCents) return rate;
    return (
      // Two facts that matter: a second line on a phone beats cutting one off.
      <span className="block whitespace-normal">
        {`${rate} · ${t("row.minPayment")} `}
        <Money cents={a.debtMinPaymentCents} currency={a.currency} intlLocale={intlLocale} />
      </span>
    );
  }
  const facts = [
    a.ibanLast4 ? `•• ${a.ibanLast4}` : null,
    // A bank or cash account says what its money is for; the rest what they are.
    a.kind === "bank" || a.kind === "cash"
      ? t(`purpose.${a.purpose ?? "spending"}`)
      : t(`manual.kind.${a.kind}`),
  ]
    .filter(Boolean)
    .join(" · ");
  const rate = a.kind === "bank" || a.kind === "cash" ? a.interestRateBps : null;
  if (rate === null) return facts;
  const monthly = monthlyEstimate(a.balanceCents, rate);
  return (
    <span className="block whitespace-normal">
      {`${facts} · ${t("row.rate", { rate: formatRate(rate, intlLocale) })}`}
      {monthly > 0 ? (
        <>
          {" · "}
          <span className="whitespace-nowrap text-gain">
            {"≈ "}
            <Money
              cents={monthly}
              currency={a.currency}
              intlLocale={intlLocale}
              convert={false}
              signDisplay="always"
            />
            {t("interest.perMonth")}
          </span>
        </>
      ) : null}
    </span>
  );
}

function Trend({ values }: { values: readonly number[] }) {
  const flat = values.every((v) => v === values[0]);
  return <Sparkline values={values} height={28} tone={flat ? "ink" : "auto"} />;
}
