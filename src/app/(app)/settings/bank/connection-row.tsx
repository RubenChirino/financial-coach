"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { ProgressRing } from "@/components/charts/progress-ring";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { consentLeft, consentNotice } from "@/lib/accounts/consent";
import { type BankConnectionSummary, deleteBankConnectionAction } from "@/lib/gocardless/actions";

export function ConnectionRow({
  connection,
  statusLabel,
  deleteLabel,
  accountsLabel,
  lastSyncLabel,
  neverSyncedLabel,
  demoLabel,
}: {
  connection: BankConnectionSummary;
  statusLabel: string;
  deleteLabel: string;
  accountsLabel: string;
  lastSyncLabel: string;
  neverSyncedLabel: string;
  demoLabel: string;
}) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const tCommon = useTranslations("common");
  const tBank = useTranslations("bank");

  async function onDelete() {
    const ok = await confirm({
      title: deleteLabel,
      description: tBank("connectionDeleteBody", { name: connection.institutionName }),
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    startTransition(async () => {
      await deleteBankConnectionAction(connection.requisitionId);
      toast.success({
        title: tBank("connectionDeleted"),
        description: connection.institutionName,
      });
      router.refresh();
    });
  }

  const lastSyncText = connection.lastSyncedAt
    ? new Date(connection.lastSyncedAt).toLocaleString()
    : neverSyncedLabel;

  const statusClass =
    connection.status === "linked"
      ? "bg-gain-soft text-gain"
      : connection.status === "expired" || connection.status === "revoked"
        ? "bg-loss-soft text-loss"
        : "bg-glass-2 text-ink-2";

  // How much of the bank's permission is left, where its end is known.
  const left =
    connection.status === "linked"
      ? consentLeft(
          new Date(connection.createdAt),
          connection.expiresAt === null ? null : new Date(connection.expiresAt),
        )
      : null;
  const notice = consentNotice(
    connection.expiresAt === null ? null : new Date(connection.expiresAt),
    connection.status,
  );

  return (
    <div className="flex items-center gap-4 rounded-card bg-glass-1 p-4">
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-control bg-nest">
        {connection.institutionLogo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={connection.institutionLogo} alt="" className="size-full object-contain" />
        ) : (
          <span className="text-caption font-medium text-ink-2">
            {connection.institutionName.slice(0, 2).toUpperCase()}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-callout font-medium text-ink-1">
            {connection.institutionName}
          </p>
          <span className={`rounded-chip px-1.5 py-0.5 text-caption font-medium ${statusClass}`}>
            {statusLabel}
          </span>
          {connection.provider === "demo" ? (
            <span className="rounded-chip bg-warn-soft px-1.5 py-0.5 text-caption font-medium text-warn">
              {demoLabel}
            </span>
          ) : null}
        </div>
        <p className="text-caption text-ink-3">
          {connection.accountCount} {accountsLabel} · {lastSyncLabel}: {lastSyncText}
        </p>
        {notice ? (
          <p className={`text-caption ${notice.state === "expired" ? "text-loss" : "text-warn"}`}>
            {notice.state === "expired"
              ? tBank("consent.expired")
              : tBank("consent.soon", { days: notice.days })}
          </p>
        ) : null}
      </div>
      {left ? (
        <ProgressRing
          value={left.share}
          size={44}
          thickness={4}
          tone={notice ? "warn" : "gain"}
          className="shrink-0"
        >
          <span className="text-micro font-semibold tnum text-ink-1" aria-hidden>
            {left.days}
          </span>
          <span className="sr-only">{tBank("consentDaysLeft", { days: left.days })}</span>
        </ProgressRing>
      ) : null}
      <Button
        variant="ghost"
        size="icon"
        onClick={onDelete}
        disabled={isPending}
        aria-label={deleteLabel}
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}
