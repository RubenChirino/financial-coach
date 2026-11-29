"use client";

import { Landmark, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ManualAccountKind } from "@/lib/accounts/manual";
import { ManualAccountForm } from "./manual-account-form";

/** Button that opens the "add manual account" modal. */
export function ManualAccountButton({
  currency,
  size,
  kind = "cash",
  label,
}: {
  currency: string;
  size?: "sm" | "default";
  /** The account type picked when the form opens. */
  kind?: ManualAccountKind;
  label?: string;
}) {
  const Icon = kind === "loan" ? Landmark : Wallet;
  const t = useTranslations("bank");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size={size} onClick={() => setOpen(true)}>
        <Icon className="h-3.5 w-3.5" />
        {label ?? t("manual.addManual")}
      </Button>
      {open ? (
        <ManualAccountForm currency={currency} defaultKind={kind} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
