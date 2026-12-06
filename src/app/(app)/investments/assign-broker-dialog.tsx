"use client";

import { Loader2, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { ConvertedAmount } from "@/components/converted-amount";
import { PrivacyAmount } from "@/components/privacy-amount";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { assignBrokerAction } from "@/lib/investments/actions";
import type { TxnRow } from "@/lib/investments/portfolio";
import { MAX_BULK_ASSIGN } from "@/lib/investments/types";
import { BrokerSelect, resolveBrokerChoice } from "./broker-select";
import { Field, FormError, useErrorText } from "./fields";
import { fmtDay, fmtUnits } from "./format";
import type { BrokerOption } from "./view-types";

interface Props {
  /** The rows without a broker; null when closed. */
  rows: TxnRow[] | null;
  onClose: () => void;
  /** Opens the full edit dialog for a buy or sell. */
  onEdit: (row: TxnRow) => void;
  brokers: BrokerOption[];
  intlLocale: string;
}

/** Sets a broker on past transactions recorded without one, all at once or a few. */
export function AssignBrokerDialog({ rows, onClose, ...rest }: Props) {
  // While a save is in flight the dialog can't be dismissed: its completion
  // calls onClose, which would otherwise close whatever dialog the person
  // opened in the meantime (and lose what they typed there).
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={rows !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {rows ? <AssignForm rows={rows} onDone={onClose} onSaving={setSaving} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AssignForm({
  rows,
  onDone,
  onEdit,
  brokers,
  intlLocale,
  onSaving,
}: Omit<Props, "rows" | "onClose"> & {
  rows: TxnRow[];
  onDone: () => void;
  onSaving: (saving: boolean) => void;
}) {
  const t = useTranslations("investments.ui.assignBroker");
  const tt = useTranslations("investments.ui.types");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  useEffect(() => {
    onSaving(isPending);
    return () => onSaving(false);
  }, [isPending, onSaving]);
  const active = brokers.filter((b) => !b.archived);
  const [brokerId, setBrokerId] = useState(active.length === 1 ? String(active[0]?.id) : "");
  // One request changes at most MAX_BULK_ASSIGN rows: "all" means the first
  // that many, and the count above the list says so ("5,000 of 5,210").
  const pickable = () => new Set(rows.slice(0, MAX_BULK_ASSIGN).map((r) => r.id));
  const [picked, setPicked] = useState<ReadonlySet<number>>(pickable);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: number) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function save() {
    setError(null);
    if (!brokerId) return setError("pick_broker");
    if (picked.size === 0) return setError("pick_rows");
    if (picked.size > MAX_BULK_ASSIGN) return setError("too_many_rows");
    startTransition(async () => {
      const broker = await resolveBrokerChoice(brokerId, setBrokerId);
      if (!broker.ok || broker.id === null) {
        setError(broker.ok ? "pick_broker" : broker.error);
        return;
      }
      const res = await assignBrokerAction({ ids: [...picked], brokerId: broker.id });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: t("saved", { count: res.data.updated }) });
      onDone();
      router.refresh();
    });
  }

  const allPicked = picked.size === Math.min(rows.length, MAX_BULK_ASSIGN);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-3">
        <Field id="inv-assign-broker" label={t("broker")}>
          <BrokerSelect
            id="inv-assign-broker"
            value={brokerId}
            onChange={(v) => {
              setBrokerId(v);
              setError(null);
            }}
            brokers={active}
          />
        </Field>

        <div className="flex items-center justify-between text-[12px] text-[color:var(--text-secondary)]">
          <span>{t("picked", { count: picked.size, total: rows.length })}</span>
          <button
            type="button"
            className="font-medium text-[color:var(--brand-primary)] hover:underline"
            onClick={() => setPicked(allPicked ? new Set() : pickable())}
          >
            {allPicked ? t("pickNone") : t("pickAll")}
          </button>
        </div>

        <ul className="max-h-[40dvh] divide-y divide-[color:var(--border-default)] overflow-y-auto rounded-xl border border-[color:var(--border-default)]">
          {rows.map((r) => {
            const editable = (r.type === "buy" || r.type === "sell") && r.listingId !== null;
            return (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                <input
                  type="checkbox"
                  aria-label={t("pickRow", { name: r.name ?? tt(r.type) })}
                  checked={picked.has(r.id)}
                  onChange={() => toggle(r.id)}
                  className="h-4 w-4 shrink-0 accent-[color:var(--brand-primary)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    <span className="mr-1.5 text-[11px] font-semibold uppercase text-[color:var(--text-tertiary)]">
                      {tt(r.type)}
                    </span>
                    {r.name ?? t("noInstrument")}
                  </div>
                  <div
                    className="text-[12px] text-[color:var(--text-tertiary)]"
                    suppressHydrationWarning
                  >
                    {fmtDay(r.executedAt, intlLocale, r.tz)}
                    {r.unitsE8 > 0 ? (
                      <>
                        {" · "}
                        <PrivacyAmount value={fmtUnits(r.unitsE8, intlLocale)} />
                      </>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 tabular-nums">
                  <ConvertedAmount
                    cents={r.grossCents + (r.type === "fee" ? r.feesCents : 0)}
                    currency={r.currency}
                    intlLocale={intlLocale}
                  />
                </span>
                {editable ? (
                  <button
                    type="button"
                    // A save in flight would close the editor this opens when it finishes.
                    disabled={isPending}
                    onClick={() => {
                      onDone();
                      onEdit(r);
                    }}
                    aria-label={t("editRow")}
                    className="shrink-0 rounded-md p-1.5 text-[color:var(--text-tertiary)] hover:bg-[color:var(--brand-primary-soft)] hover:text-[color:var(--text-primary)] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>

        <FormError message={error ? errorText(error) : null} />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        <Button type="button" onClick={save} disabled={isPending || picked.size === 0}>
          {isPending ? <Loader2 className="animate-spin" /> : null}
          {t("save", { count: picked.size })}
        </Button>
      </DialogFooter>
    </>
  );
}
