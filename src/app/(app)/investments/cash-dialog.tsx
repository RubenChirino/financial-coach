"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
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
import { Input } from "@/components/ui/input";
import { formatAmount } from "@/lib/format";
import { recordDividendAction, recordFeeAction } from "@/lib/investments/actions";
import {
  browserTimeZone,
  instantForDay,
  parseCents,
  toInputNumber,
  toLocalDay,
} from "@/lib/investments/input";
import { OWNERSHIPS, type Ownership } from "@/lib/investments/types";
import { BrokerSelect, resolveBrokerChoice } from "./broker-select";
import { Field, FormError, Select, Textarea, useErrorText } from "./fields";
import type { BrokerOption, InstrumentRef } from "./view-types";

/** A dividend alert's expected payment, for the user to confirm. */
export interface DividendPrefill {
  alertId: number;
  listingId: number;
  /** Expected gross in the home currency; null without an exchange rate. */
  grossCents: number | null;
}

interface Props {
  /** Which event is being recorded; null when closed. */
  mode: "dividend" | "fee" | null;
  prefill?: DividendPrefill;
  onClose: () => void;
  instruments: InstrumentRef[];
  brokers: BrokerOption[];
  homeCurrency: string;
  intlLocale: string;
}

/** Records a dividend received or a standalone fee (custody, account, …). */
export function CashDialog({ mode, onClose, ...rest }: Props) {
  return (
    <Dialog
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {mode ? <CashForm mode={mode} onDone={onClose} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function CashForm({
  mode,
  prefill,
  onDone,
  instruments,
  brokers,
  homeCurrency,
  intlLocale,
}: Omit<Props, "mode" | "onClose"> & { mode: "dividend" | "fee"; onDone: () => void }) {
  const t = useTranslations("investments.ui.cash");
  const to = useTranslations("investments.ui.ownership");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const active = brokers.filter((b) => !b.archived);
  const isDividend = mode === "dividend";

  const fromAlert = isDividend ? prefill : undefined;
  const [listingId, setListingId] = useState(
    fromAlert
      ? String(fromAlert.listingId)
      : isDividend && instruments.length === 1
        ? String(instruments[0]?.listingId)
        : "",
  );
  const [day, setDay] = useState(() => toLocalDay(Date.now()));
  const [gross, setGross] = useState(() =>
    fromAlert?.grossCents ? toInputNumber(fromAlert.grossCents / 100, 2, intlLocale) : "",
  );
  const [withholding, setWithholding] = useState("");
  const [fees, setFees] = useState("");
  const [brokerId, setBrokerId] = useState(active.length === 1 ? String(active[0]?.id) : "");
  const [ownership, setOwnership] = useState<Ownership>("sole");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const grossCents = parseCents(gross);
  const withholdingCents = withholding.trim() ? parseCents(withholding) : 0;
  const feesCents = fees.trim() ? parseCents(fees) : 0;
  const netCents =
    grossCents !== undefined && withholdingCents !== undefined && feesCents !== undefined
      ? grossCents - withholdingCents - feesCents
      : null;

  function submit() {
    setError(null);
    const atMs = instantForDay(day);
    if (atMs === null) return setError("invalid_time");
    if (isDividend && !listingId) return setError("pick_instrument");
    if (!grossCents || withholdingCents === undefined || feesCents === undefined) {
      return setError("invalid_number");
    }
    const record = (broker: number | null) => {
      const common = { tz: browserTimeZone(), brokerId: broker, notes: notes.trim() || null };
      return isDividend
        ? recordDividendAction({
            ...common,
            listingId: Number(listingId),
            paidAtMs: atMs,
            grossCents,
            withholdingCents,
            feesCents,
            ownership,
            alertId: fromAlert?.alertId ?? null,
          })
        : recordFeeAction({
            ...common,
            atMs,
            amountCents: grossCents,
            listingId: listingId ? Number(listingId) : null,
          });
    };
    startTransition(async () => {
      const broker = await resolveBrokerChoice(brokerId, setBrokerId);
      const res = broker.ok ? await record(broker.id) : broker;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: isDividend ? t("dividendSaved") : t("feeSaved") });
      onDone();
      router.refresh();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isDividend ? t("dividendTitle") : t("feeTitle")}</DialogTitle>
        <DialogDescription>
          {isDividend ? t("dividendDescription") : t("feeDescription")}
        </DialogDescription>
      </DialogHeader>

      {fromAlert ? (
        <p className="rounded-md border border-[color:var(--brand-primary-border)] bg-[color:var(--brand-primary-soft)] px-3 py-2 text-[12.5px] text-[color:var(--text-primary)]">
          {t("fromAlert")}
        </p>
      ) : null}

      <div className="grid gap-3">
        <Field
          id="inv-cash-instrument"
          label={isDividend ? t("instrument") : t("instrumentOptional")}
        >
          <Select
            id="inv-cash-instrument"
            value={listingId}
            onChange={(e) => setListingId(e.target.value)}
          >
            <option value="">{isDividend ? t("pick") : t("none")}</option>
            {instruments.map((i) => (
              <option key={i.listingId} value={i.listingId}>
                {i.name} ({i.symbol})
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-cash-day" label={isDividend ? t("paidOn") : t("chargedOn")}>
            <Input
              id="inv-cash-day"
              type="date"
              value={day}
              max={toLocalDay(Date.now())}
              onChange={(e) => setDay(e.target.value)}
            />
          </Field>
          <Field
            id="inv-cash-gross"
            label={
              isDividend
                ? t("gross", { currency: homeCurrency })
                : t("amount", { currency: homeCurrency })
            }
          >
            <Input
              id="inv-cash-gross"
              inputMode="decimal"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>

        {isDividend ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="inv-cash-withholding" label={t("withholding")} hint={t("withholdingHint")}>
              <Input
                id="inv-cash-withholding"
                inputMode="decimal"
                value={withholding}
                onChange={(e) => setWithholding(e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="inv-cash-fees" label={t("fees")}>
              <Input
                id="inv-cash-fees"
                inputMode="decimal"
                value={fees}
                onChange={(e) => setFees(e.target.value)}
                autoComplete="off"
              />
            </Field>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-cash-broker" label={t("broker")}>
            <BrokerSelect
              id="inv-cash-broker"
              value={brokerId}
              onChange={setBrokerId}
              brokers={active}
              noneLabel={t("none")}
            />
          </Field>
          {isDividend ? (
            <Field id="inv-cash-ownership" label={t("ownership")}>
              <Select
                id="inv-cash-ownership"
                value={ownership}
                onChange={(e) => setOwnership(e.target.value as Ownership)}
              >
                {OWNERSHIPS.map((o) => (
                  <option key={o} value={o}>
                    {to(o)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>

        <Field id="inv-cash-notes" label={t("notes")}>
          <Textarea
            id="inv-cash-notes"
            value={notes}
            maxLength={500}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>

        {isDividend && netCents !== null && netCents > 0 ? (
          <p className="text-right text-[13px] text-[color:var(--text-secondary)]">
            {t("net")}{" "}
            <span className="font-semibold tabular-nums text-[color:var(--text-primary)]">
              {formatAmount(netCents, homeCurrency, intlLocale)}
            </span>
          </p>
        ) : null}

        <FormError message={error ? errorText(error) : null} />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        <Button type="button" onClick={submit} disabled={isPending}>
          {isPending ? <Loader2 className="animate-spin" /> : null}
          {t("save")}
        </Button>
      </DialogFooter>
    </>
  );
}
