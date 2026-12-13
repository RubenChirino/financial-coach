"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { InterestFields, readInterest } from "@/components/accounts/interest-fields";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { setAccountInterestAction } from "@/lib/accounts/manual";
import { suggestFor } from "@/lib/interest/catalog";

/**
 * Sets the interest a bank or cash account earns, linked or added by hand:
 * the bank (from the curated list) and its yearly rate. With no rate yet, a
 * linked bank's institution picks the bank to start from.
 */
export function InterestRateSheet({
  account,
  institutionName,
  onClose,
}: {
  account: {
    id: number;
    name: string;
    currency: string;
    interestRateBps: number | null;
    interestCatalogKey: string | null;
  };
  /** The linked bank's name, to suggest its rate; null for other accounts. */
  institutionName: string | null;
  onClose: () => void;
}) {
  const t = useTranslations("bank.interest");
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<"errorInterestRate" | "errorGeneric" | null>(null);
  const [pending, start] = useTransition();
  const suggested =
    account.interestRateBps === null && institutionName
      ? suggestFor(institutionName, account.currency)
      : null;
  const fid = `interest-${account.id}`;
  const errorId = `${fid}-error`;

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const read = readInterest(e.currentTarget);
    if ("error" in read) {
      setError(read.error);
      return;
    }
    setError(null);
    start(async () => {
      // A request that fails outright is the same to the user: say so, and let them retry.
      const res = await setAccountInterestAction(account.id, read).catch(() => null);
      if (!res?.ok) {
        setError("errorGeneric");
        return;
      }
      router.refresh();
      setOpen(false);
    });
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent locked={pending} onCloseAutoFocus={onClose}>
        <SheetHeader>
          <SheetTitle>{t("sheetTitle")}</SheetTitle>
          <SheetDescription>{t("sheetHint", { name: account.name })}</SheetDescription>
        </SheetHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-4">
          <InterestFields
            idPrefix={fid}
            currency={account.currency}
            initialRateBps={account.interestRateBps ?? suggested?.rateBps ?? null}
            initialCatalogKey={account.interestCatalogKey ?? suggested?.key ?? null}
            invalid={error === "errorInterestRate"}
            errorId={errorId}
          />
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="m-0 rounded-control bg-loss-soft px-3.5 py-2.5 text-subhead text-ink-1"
            >
              {t(error)}
            </p>
          ) : null}
          <SheetFooter>
            <Button type="button" variant="glass" onClick={() => setOpen(false)} disabled={pending}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              {t("save")}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
