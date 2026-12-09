"use client";

import { useTranslations } from "next-intl";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";

/**
 * An already formatted amount that respects the privacy switch, for the few
 * places that only have a string. Prefer <Money>, which also converts.
 *
 * Usage:
 *   <PrivacyAmount value="€ 1,495" />
 */
export function PrivacyAmount({ value, className }: { value: string; className?: string }) {
  const t = useTranslations("common.a11y");
  const [hidden] = usePrivacy();
  return (
    <>
      <span
        className={cn("sensitive figure", hidden && "balance-hidden", className)}
        aria-hidden={hidden || undefined}
      >
        {value}
      </span>
      {hidden ? <span className="sr-only">{t("hiddenAmount")}</span> : null}
    </>
  );
}
