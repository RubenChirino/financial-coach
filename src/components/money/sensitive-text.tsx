"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { cn } from "@/lib/utils";

/**
 * A sentence that has an amount written into it ("You've saved €340 so far"),
 * blurred as a whole while amounts are hidden and read out as "Amount
 * hidden". For an amount on its own, use `Money`.
 */
export function SensitiveText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations("common.a11y");
  const [hidden] = usePrivacy();
  return (
    <>
      <span
        className={cn("sensitive", hidden && "balance-hidden", className)}
        aria-hidden={hidden || undefined}
      >
        {children}
      </span>
      {hidden ? <span className="sr-only">{t("hiddenAmount")}</span> : null}
    </>
  );
}
