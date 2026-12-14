"use client";

import { FileText, Loader2, Trash2, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { APP_TIME_ZONE } from "@/lib/i18n/time-zone";
import type { ImportBatchRow } from "@/lib/import/batches";
import { runRecurringDetectionAction } from "@/lib/recurring/actions";
import { rebuildRequest } from "@/lib/recurring/rebuild-request";
import { deleteImportBatchAction, resetAllTransactionsAction } from "./batch-actions";

/**
 * Told how a delete went; `false` means subscriptions weren't updated after
 * it, and `pending` names the series the retry has to rebuild.
 */
type OnDeleted = (recurringRefreshed: boolean | undefined, pending?: readonly string[]) => void;

interface Notice {
  failure: number;
  done: boolean;
  /** Every failed refresh's series since the last successful retry. */
  series: readonly string[];
}

export function ImportHistory({
  batches,
  intlLocale,
  hasTransactions,
  readOnly,
}: {
  batches: ImportBatchRow[];
  intlLocale: string;
  /** False when there are no transactions: nothing to reset. */
  hasTransactions: boolean;
  /** Guests can look but not delete. */
  readOnly: boolean;
}) {
  const t = useTranslations("import");
  // Here, not in the row or the button: both disappear once their delete is done.
  // Counted: each failure gets its own notice, and a retry only settles its own.
  // A later delete whose refresh went through doesn't settle an earlier one:
  // it rebuilt only its own series, so the warning stays until a retry works.
  const [notice, setNotice] = useState<Notice | null>(null);
  const onDeleted: OnDeleted = (refreshed, pending = []) =>
    setNotice((n) => {
      const open = n && !n.done ? n : null;
      if (refreshed !== false) return open;
      return {
        failure: (n?.failure ?? 0) + 1,
        done: false,
        series: [...new Set([...(open?.series ?? []), ...pending])],
      };
    });
  return (
    <div className="space-y-4">
      {notice ? (
        <RefreshNotice
          key={notice.failure}
          done={notice.done}
          series={notice.series}
          onDone={() =>
            setNotice((n) => (n?.failure === notice.failure ? { ...n, done: true } : n))
          }
        />
      ) : null}
      {batches.length === 0 ? (
        <p className="text-callout text-ink-2">{t("historyEmpty")}</p>
      ) : (
        <ul className="m-0 list-none divide-y divide-stroke p-0">
          {batches.map((b) => (
            <BatchRow
              key={b.id}
              batch={b}
              intlLocale={intlLocale}
              onDeleted={readOnly ? undefined : onDeleted}
            />
          ))}
        </ul>
      )}
      {/* Depends on transactions, not on `batches`: rows synced from a bank, or
          imported before batches existed, belong to none but can be deleted. */}
      {hasTransactions && !readOnly ? <ResetAll onDeleted={onDeleted} /> : null}
    </div>
  );
}

/** The delete went through but detection didn't run: says so and runs it again. */
function RefreshNotice({
  done,
  series,
  onDone,
}: {
  done: boolean;
  series: readonly string[];
  onDone: () => void;
}) {
  const t = useTranslations("import");
  const [pending, start] = useTransition();
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-card bg-warn-soft px-4 py-3 text-callout text-ink-1"
    >
      <p className="min-w-0 flex-1">{done ? t("historyRefreshDone") : t("historyRefreshFailed")}</p>
      {done ? null : (
        <Button
          type="button"
          variant="glass"
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await runRecurringDetectionAction({
                rebuild: rebuildRequest(series),
              }).catch(() => ({
                ok: false,
              }));
              if (res.ok) onDone();
            })
          }
        >
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {t("historyRefreshRetry")}
        </Button>
      )}
    </div>
  );
}

function BatchRow({
  batch,
  intlLocale,
  onDeleted,
}: {
  batch: ImportBatchRow;
  intlLocale: string;
  /** Left out when the batch can't be deleted. */
  onDeleted?: OnDeleted;
}) {
  const t = useTranslations("import");
  const tCommon = useTranslations("common");
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const name = batch.filename ?? t("historyPasted");
  const when = new Intl.DateTimeFormat(intlLocale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: APP_TIME_ZONE,
  }).format(batch.createdAt);

  async function remove() {
    const ok = await confirm({
      title: t("historyDelete"),
      // A running import may have added rows since this list was read.
      description:
        batch.state === "running"
          ? t("historyDeleteRunning", { name })
          : t("historyDeleteConfirm", { n: batch.rowsInserted, name }),
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    setFailed(false);
    start(async () => {
      const res = await deleteImportBatchAction(batch.id).catch(() => null);
      if (res?.ok) onDeleted?.(res.recurringRefreshed, res.pendingSeries);
      else setFailed(true);
    });
  }

  return (
    <li className="flex items-center gap-3 py-3">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-glass-2 text-hub-accent">
        <FileText aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-callout font-medium text-ink-1">{name}</p>
        <p className="text-subhead text-ink-2">
          {when} · {t("historyInserted", { n: batch.rowsInserted })}
          {batch.accountName ? ` · ${t("historyInto", { name: batch.accountName })}` : ""}
          {batch.rowsDuplicate > 0 ? ` · ${t("historyDuplicate", { n: batch.rowsDuplicate })}` : ""}
        </p>
        {batch.state === "running" ? (
          <Badge tone="brand" className="mt-1.5">
            <Loader2 aria-hidden className="animate-spin" />
            {t("historyRunning")}
          </Badge>
        ) : batch.state === "interrupted" ? (
          <p className="mt-1 flex items-start gap-1.5 text-subhead text-ink-1">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            {t("historyInterrupted")}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="mt-1 text-subhead text-loss">
            {t("historyDeleteError")}
          </p>
        ) : null}
      </div>
      {onDeleted ? (
        // Also for a batch with no rows: it takes the record off the list.
        <IconButton
          label={t("historyDeleteNamed", { name })}
          variant="plain"
          onClick={() => void remove()}
          disabled={pending}
        >
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Trash2 aria-hidden />}
        </IconButton>
      ) : null}
    </li>
  );
}

function ResetAll({ onDeleted }: { onDeleted: OnDeleted }) {
  const t = useTranslations("import");
  const tCommon = useTranslations("common");
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<number | "error" | null>(null);

  async function reset() {
    const ok = await confirm({
      title: t("historyResetAll"),
      description: t("historyResetAllConfirm"),
      confirmLabel: t("historyResetAll"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    setOutcome(null);
    start(async () => {
      const res = await resetAllTransactionsAction().catch(() => null);
      if (!res?.ok) {
        setOutcome("error");
        return;
      }
      setOutcome(res.deletedTransactions ?? 0);
      onDeleted(res.recurringRefreshed, res.pendingSeries);
    });
  }

  if (typeof outcome === "number") {
    return (
      <p role="status" className="text-callout text-gain">
        {t("historyResetAllSuccess", { n: outcome })}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-stroke bg-loss-soft px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-callout font-medium text-ink-1">{t("historyResetAll")}</p>
        <p className="text-subhead text-ink-2">{t("historyResetAllHint")}</p>
        {outcome === "error" ? (
          <p role="alert" className="mt-1 text-subhead text-loss">
            {t("historyDeleteError")}
          </p>
        ) : null}
      </div>
      <Button
        variant="glass"
        size="sm"
        onClick={() => void reset()}
        disabled={pending}
        className="text-loss"
      >
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Trash2 aria-hidden />}
        {pending ? t("historyDeleting") : tCommon("delete")}
      </Button>
    </div>
  );
}
