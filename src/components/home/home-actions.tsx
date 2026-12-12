"use client";

import {
  ArrowLeftRight,
  Ellipsis,
  FileUp,
  Landmark,
  type LucideIcon,
  PenLine,
  Plus,
  Repeat,
  Sparkles,
  Target,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ManualAccountForm } from "@/app/(app)/banks/manual-account-form";
import { ActionButton } from "@/components/ui/action-button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface HomeActionLabels {
  addTransaction: string;
  addAccount: string;
  connectBank: string;
  addByHand: string;
  askCoach: string;
  more: string;
  importFile: string;
  budgets: string;
  goals: string;
  subscriptions: string;
  allTransactions: string;
}

const itemClass =
  "flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-callout font-medium text-ink-1 transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-ink-2";

function MenuLink({ href, Icon, label }: { href: string; Icon: LucideIcon; label: string }) {
  return (
    <li>
      <Link href={href} className={itemClass}>
        <Icon aria-hidden />
        {label}
      </Link>
    </li>
  );
}

/**
 * The quick actions under net worth. "Add account" offers the bank link and
 * the by-hand form; guests can't save an account, so theirs goes straight to
 * the bank page, which explains that.
 */
export function HomeActions({
  labels,
  currency,
  isGuest,
}: {
  labels: HomeActionLabels;
  /** The currency the by-hand form starts with. */
  currency: string;
  isGuest: boolean;
}) {
  const [formOpen, setFormOpen] = useState(false);
  return (
    <div className="flex flex-wrap justify-between gap-2 sm:justify-start sm:gap-4">
      <ActionButton
        primary
        Icon={PenLine}
        label={labels.addTransaction}
        href="/import#import-manual-card"
      />
      {isGuest ? (
        <ActionButton Icon={Plus} label={labels.addAccount} href="/settings/bank" />
      ) : (
        <Popover>
          <PopoverTrigger asChild>
            <ActionButton Icon={Plus} label={labels.addAccount} />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-2">
            <ul className="m-0 list-none p-0">
              <MenuLink href="/settings/bank" Icon={Landmark} label={labels.connectBank} />
              <li>
                <PopoverClose>
                  <button type="button" onClick={() => setFormOpen(true)} className={itemClass}>
                    <Wallet aria-hidden />
                    {labels.addByHand}
                  </button>
                </PopoverClose>
              </li>
            </ul>
          </PopoverContent>
        </Popover>
      )}
      <ActionButton Icon={Sparkles} label={labels.askCoach} href="/advisor?tab=chat" />
      <Popover>
        <PopoverTrigger asChild>
          <ActionButton Icon={Ellipsis} label={labels.more} />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-2">
          <ul className="m-0 list-none p-0">
            <MenuLink href="/import" Icon={FileUp} label={labels.importFile} />
            <MenuLink href="/transactions" Icon={ArrowLeftRight} label={labels.allTransactions} />
            <MenuLink href="/categories" Icon={Wallet} label={labels.budgets} />
            <MenuLink href="/goals" Icon={Target} label={labels.goals} />
            <MenuLink href="/subscriptions" Icon={Repeat} label={labels.subscriptions} />
          </ul>
        </PopoverContent>
      </Popover>
      {formOpen ? (
        <ManualAccountForm
          currency={currency}
          defaultKind="cash"
          onClose={() => setFormOpen(false)}
        />
      ) : null}
    </div>
  );
}
