import { CalendarClock, FileUp, Wallet } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { InstitutionMark } from "@/components/money/institution-mark";
import { Money } from "@/components/money/money";
import { Badge } from "@/components/ui/badge";
import { GroupCard } from "@/components/ui/group-card";
import { consentNotice } from "@/lib/accounts/consent";
import type { InstitutionGroup } from "@/lib/dashboard/summary";
import { timeAgo } from "@/lib/format/relative-time";
import type { AccountRow as HomeAccountRow } from "@/lib/home/account-groups";
import { AccountRow } from "./account-row";

/** Connection states worth naming; a working link ("linked") says nothing. */
const STATUSES = ["created", "suspended", "revoked"] as const;

/**
 * One bank (or the accounts added by hand, or imported): its total, when it last synced,
 * a warning when its permission to read the data ends, and its accounts.
 */
export function InstitutionCard({
  group: g,
  homeCents,
  trends,
  currency,
  intlLocale,
  readOnly,
}: {
  group: InstitutionGroup;
  /** Each account in the home currency; null without a rate. */
  homeCents: ReadonlyMap<number, number | null>;
  trends: ReadonlyMap<number, HomeAccountRow["trend"]>;
  currency: string;
  intlLocale: string;
  readOnly: boolean;
}) {
  const t = useTranslations("bank");
  const isBank = g.source === "bank";
  const Icon = g.source === "manual" ? Wallet : FileUp;
  const converted = g.accounts.map((a) => homeCents.get(a.id) ?? null);
  const known = converted.filter((c) => c !== null);
  const synced = g.lastSyncedAt
    ? t("syncedAgo", { when: timeAgo(g.lastSyncedAt, intlLocale) })
    : t("notSynced");

  return (
    <GroupCard
      heading="h3"
      leading={
        isBank ? (
          <InstitutionMark name={g.institutionName} logoUrl={g.institutionLogoUrl} />
        ) : (
          <span
            aria-hidden
            className="flex size-10 items-center justify-center rounded-control bg-chip text-ink-2"
          >
            <Icon className="size-4.5" />
          </span>
        )
      }
      title={g.source === "bank" ? g.institutionName : t(`sources.${g.source}`)}
      subtitle={isBank ? synced : t("accountsCount", { count: g.accounts.length })}
      trailing={
        known.length > 0 ? (
          <>
            <Money
              cents={known.reduce((s, c) => s + c, 0)}
              currency={currency}
              intlLocale={intlLocale}
            />
            {known.length < converted.length ? (
              <span className="block text-caption font-normal text-ink-3">{t("partial")}</span>
            ) : null}
          </>
        ) : null
      }
    >
      <Chips group={g} readOnly={readOnly} />
      <ul className="m-0 list-none p-0">
        {g.accounts.map((a) => (
          <AccountRow
            key={a.id}
            account={a}
            trend={trends.get(a.id) ?? null}
            intlLocale={intlLocale}
            readOnly={readOnly}
          />
        ))}
      </ul>
    </GroupCard>
  );
}

function Chips({ group: g, readOnly }: { group: InstitutionGroup; readOnly: boolean }) {
  const t = useTranslations("bank");
  const consent = consentNotice(g.expiresAt, g.status);
  const status = STATUSES.find((s) => s === g.status);
  if (!consent && !status && g.provider !== "demo") return null;
  const badge = consent ? (
    <Badge tone={consent.state === "expired" ? "loss" : "warn"}>
      <CalendarClock aria-hidden />
      {consent.state === "expired"
        ? t("consent.expired")
        : t("consent.soon", { days: consent.days })}
    </Badge>
  ) : null;
  return (
    <div className="mb-1 flex flex-wrap gap-2 px-3">
      {g.provider === "demo" ? <Badge tone="outline">{t("providers.demoBadge")}</Badge> : null}
      {status ? <Badge tone="warn">{t(`status.${status}`)}</Badge> : null}
      {badge && !readOnly ? (
        <Link
          href="/settings/bank"
          className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {badge}
        </Link>
      ) : (
        badge
      )}
    </div>
  );
}
