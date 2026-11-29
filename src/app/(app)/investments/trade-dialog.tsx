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
import {
  previewTradeAction,
  recordTradeAction,
  type TradeActionInput,
  type TradePreview,
  updateTradeAction,
} from "@/lib/investments/actions";
import {
  browserTimeZone,
  fromLocalInput,
  parseCents,
  parseDecimal,
  toInputNumber,
  toLocalInput,
} from "@/lib/investments/input";
import {
  CLOSE_REASONS,
  type CloseReason,
  OWNERSHIPS,
  type Ownership,
  UNITS_SCALE,
} from "@/lib/investments/types";
import { Field, FormError, Select, Textarea, useErrorText } from "./fields";
import { fmtDateTime, fmtNumber, fmtPrice, fmtUnits } from "./format";
import { InstrumentPicker } from "./instrument-picker";
import type { BrokerOption, InstrumentRef, TradeTarget } from "./view-types";

/** Reasons a person picks; "alert" is set by the alert flow itself. */
const PICKABLE_REASONS = CLOSE_REASONS.filter((r) => r !== "alert");

interface Props {
  target: TradeTarget | null;
  onClose: () => void;
  brokers: BrokerOption[];
  homeCurrency: string;
  intlLocale: string;
}

export function TradeDialog({ target, onClose, ...rest }: Props) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {target ? <TradeForm target={target} onDone={onClose} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

type PreviewState = TradePreview & { feesCents: number; typedPrice: boolean };

function TradeForm({
  target,
  onDone,
  brokers,
  homeCurrency,
  intlLocale,
}: Omit<Props, "target" | "onClose"> & { target: TradeTarget; onDone: () => void }) {
  const t = useTranslations("investments.ui.trade");
  const tr = useTranslations("investments.ui.closeReasons");
  const to = useTranslations("investments.ui.ownership");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();

  const { side, initial } = target;
  const editing = target.editId !== undefined;
  const fromAlert = target.fromAlert !== undefined;
  const choosable = brokers.filter((b) => !b.archived || b.id === initial?.brokerId);
  const onlyBroker = choosable.length === 1 ? choosable[0] : undefined;

  const [instrument, setInstrument] = useState<InstrumentRef | null>(target.instrument ?? null);
  const [when, setWhen] = useState(() => toLocalInput(initial?.instantMs ?? Date.now()));
  const prefill = initial ? undefined : target.prefill;
  const [units, setUnits] = useState(() => {
    if (initial) return toInputNumber(initial.units, 8, intlLocale);
    return prefill?.units ? toInputNumber(prefill.units, 8, intlLocale) : "";
  });
  const [amount, setAmount] = useState(() => {
    if (initial) return toInputNumber(initial.amountCents / 100, 2, intlLocale);
    return prefill?.amountCents ? toInputNumber(prefill.amountCents / 100, 2, intlLocale) : "";
  });
  const [price, setPrice] = useState("");
  const [fees, setFees] = useState(
    initial?.feesCents ? toInputNumber(initial.feesCents / 100, 2, intlLocale) : "",
  );
  const [includesFees, setIncludesFees] = useState(false);
  const [brokerId, setBrokerId] = useState(
    initial
      ? initial.brokerId === null
        ? ""
        : String(initial.brokerId)
      : onlyBroker
        ? String(onlyBroker.id)
        : "",
  );
  const [ownership, setOwnership] = useState<Ownership>(target.ownership ?? "sole");
  const [closeReason, setCloseReason] = useState<CloseReason>(
    (initial?.closeReason as CloseReason | null) ?? "manual",
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Any change invalidates the preview: the person confirms what they saw. */
  function changed<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setPreview(null);
      setError(null);
    };
  }

  function buildInput(): TradeActionInput | { error: string } {
    if (!instrument) return { error: "pick_instrument" };
    const instantMs = fromLocalInput(when);
    if (instantMs === null) return { error: "invalid_time" };
    const u = units.trim() ? parseDecimal(units) : undefined;
    const a = amount.trim() ? parseCents(amount) : undefined;
    const p = price.trim() ? parseDecimal(price) : undefined;
    const f = fees.trim() ? parseCents(fees) : 0;
    if ((units.trim() && !u) || (amount.trim() && !a) || (price.trim() && !p) || f === undefined) {
      return { error: "invalid_number" };
    }
    if (u === undefined && a === undefined) return { error: "missing_units_or_amount" };
    return {
      side,
      listingId: instrument.listingId,
      instantMs,
      tz: browserTimeZone(),
      units: u,
      amountCents: a,
      amountIncludesFees: includesFees,
      price: p,
      feesCents: f,
      brokerId: brokerId ? Number(brokerId) : null,
      ownership,
      closeReason: side === "sell" ? (fromAlert ? "alert" : closeReason) : null,
      recommendationId: target.fromRecommendation?.id ?? null,
      alertId: target.fromAlert?.id ?? null,
      notes: notes.trim() || null,
    };
  }

  function onPreview() {
    const input = buildInput();
    if ("error" in input) {
      setError(input.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await previewTradeAction(input);
      if (!res.ok) {
        setPreview(null);
        setError(res.error);
        return;
      }
      setPreview({
        ...res.data,
        feesCents: input.feesCents ?? 0,
        typedPrice: input.price !== undefined,
      });
    });
  }

  function onConfirm() {
    const input = buildInput();
    if ("error" in input) {
      setError(input.error);
      return;
    }
    startTransition(async () => {
      const res =
        target.editId !== undefined
          ? await updateTradeAction(target.editId, input)
          : await recordTradeAction(input);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({
        title: editing ? t("updated") : side === "buy" ? t("recordedBuy") : t("recordedSell"),
      });
      onDone();
      router.refresh();
    });
  }

  const quote = instrument?.currency ?? homeCurrency;
  const amountHint = includesFees
    ? side === "buy"
      ? t("amountIncludesFeesBuy", { currency: homeCurrency })
      : t("amountIncludesFeesSell", { currency: homeCurrency })
    : t("amountHint", { currency: homeCurrency });
  const title = editing ? t("editTitle") : side === "buy" ? t("buyTitle") : t("sellTitle");

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {side === "buy" ? t("buyDescription") : t("sellDescription")}
        </DialogDescription>
      </DialogHeader>
      {fromAlert && !editing ? (
        <p className="rounded-md border border-[color:var(--warning)]/40 bg-[color:var(--warning)]/10 px-3 py-2 text-[12.5px] text-[color:var(--text-primary)]">
          {t("fromAlert")}
        </p>
      ) : null}
      {target.fromRecommendation && !editing ? (
        <p className="rounded-md border border-[color:var(--brand-primary-border)] bg-[color:var(--brand-primary-soft)] px-3 py-2 text-[12.5px] text-[color:var(--text-primary)]">
          {t("fromRecommendation")}
        </p>
      ) : null}

      <div className="grid gap-3">
        <Field id="inv-instrument-search" label={t("instrument")}>
          {instrument ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-input px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium">{instrument.name}</div>
                <div className="truncate text-[12px] text-[color:var(--text-tertiary)]">
                  {instrument.symbol} · {instrument.currency}
                </div>
              </div>
              {target.instrument ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => changed(setInstrument)(null)}
                >
                  {t("change")}
                </Button>
              )}
            </div>
          ) : (
            <InstrumentPicker homeCurrency={homeCurrency} onPick={changed(setInstrument)} />
          )}
        </Field>

        <Field id="inv-trade-when" label={t("when")} hint={t("whenHint")}>
          <Input
            id="inv-trade-when"
            type="datetime-local"
            value={when}
            max={toLocalInput(Date.now())}
            onChange={(e) => changed(setWhen)(e.target.value)}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id="inv-trade-units"
            label={t("units")}
            hint={
              side === "sell" && target.heldUnitsE8 !== undefined ? (
                <button
                  type="button"
                  className="text-[color:var(--brand-primary)] hover:underline"
                  onClick={() =>
                    changed(setUnits)(
                      toInputNumber((target.heldUnitsE8 as number) / UNITS_SCALE, 8, intlLocale),
                    )
                  }
                >
                  {t("sellAll", { units: fmtUnits(target.heldUnitsE8, intlLocale) })}
                </button>
              ) : (
                t("unitsHint")
              )
            }
          >
            <Input
              id="inv-trade-units"
              inputMode="decimal"
              value={units}
              onChange={(e) => changed(setUnits)(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field id="inv-trade-amount" label={t("amount")} hint={amountHint}>
            <Input
              id="inv-trade-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => changed(setAmount)(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field id="inv-trade-price" label={t("price", { currency: quote })} hint={t("priceHint")}>
            <Input
              id="inv-trade-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => changed(setPrice)(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field id="inv-trade-fees" label={t("fees", { currency: homeCurrency })}>
            <Input
              id="inv-trade-fees"
              inputMode="decimal"
              value={fees}
              onChange={(e) => changed(setFees)(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={includesFees}
            onChange={(e) => changed(setIncludesFees)(e.target.checked)}
            className="h-4 w-4 accent-[color:var(--brand-primary)]"
          />
          {side === "buy" ? t("includesFeesBuy") : t("includesFeesSell")}
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-trade-broker" label={t("broker")}>
            <Select
              id="inv-trade-broker"
              value={brokerId}
              onChange={(e) => changed(setBrokerId)(e.target.value)}
            >
              <option value="">{t("noBroker")}</option>
              {choosable.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="inv-trade-ownership" label={t("ownership")}>
            <Select
              id="inv-trade-ownership"
              value={ownership}
              disabled={target.ownership !== undefined && side === "sell"}
              onChange={(e) => changed(setOwnership)(e.target.value as Ownership)}
            >
              {OWNERSHIPS.map((o) => (
                <option key={o} value={o}>
                  {to(o)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {side === "sell" && !fromAlert ? (
          <Field id="inv-trade-reason" label={t("closeReason")}>
            <Select
              id="inv-trade-reason"
              value={closeReason}
              onChange={(e) => changed(setCloseReason)(e.target.value as CloseReason)}
            >
              {PICKABLE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {tr(r)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <Field id="inv-trade-notes" label={t("notes")} hint={t("notesHint")}>
          <Textarea
            id="inv-trade-notes"
            value={notes}
            maxLength={500}
            onChange={(e) => changed(setNotes)(e.target.value)}
          />
        </Field>

        <FormError message={error ? errorText(error) : null} />

        {preview ? <PreviewPanel preview={preview} side={side} intlLocale={intlLocale} /> : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        {preview ? (
          <Button type="button" onClick={onConfirm} disabled={isPending}>
            {isPending ? <Loader2 className="animate-spin" /> : null}
            {editing ? t("saveChanges") : t("confirm")}
          </Button>
        ) : (
          <Button type="button" onClick={onPreview} disabled={isPending || !instrument}>
            {isPending ? <Loader2 className="animate-spin" /> : null}
            {t("preview")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** Where the previewed price came from, as a message key and its values. */
function basisMessage(preview: PreviewState): [string, Record<string, string>?] {
  if (preview.priceSource === "user") return [preview.typedPrice ? "basis.typed" : "basis.implied"];
  if (preview.priceSource === "manual_bar") return ["basis.manual"];
  const basis = preview.basis;
  if (basis === "1m" || basis === "5m" || basis === "1h") {
    return ["basis.intraday", { interval: basis }];
  }
  if (basis === "open") return ["basis.open"];
  if (basis === "quote") return ["basis.quote"];
  return ["basis.close"];
}

function PreviewPanel({
  preview,
  side,
  intlLocale,
}: {
  preview: PreviewState;
  side: "buy" | "sell";
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.trade");
  const home = preview.homeCurrency;
  const total =
    side === "buy"
      ? preview.grossCents + preview.feesCents
      : preview.grossCents - preview.feesCents;
  const basis = t(...basisMessage(preview));
  return (
    <div className="rounded-xl border border-[color:var(--border-default)] bg-[color:var(--surface-app)] p-3 text-[13px]">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
        {t("previewTitle")}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <dt className="text-[color:var(--text-secondary)]">{t("executed")}</dt>
        <dd className="text-right tabular-nums">
          {fmtDateTime(preview.executedAt, intlLocale)}
          {preview.snapped && preview.requestedAt !== null ? (
            <span className="block text-[12px] text-[color:var(--text-tertiary)]">
              {t("snapped", { requested: fmtDateTime(preview.requestedAt, intlLocale) })}
            </span>
          ) : null}
        </dd>
        <dt className="text-[color:var(--text-secondary)]">{t("priceLabel")}</dt>
        <dd className="text-right tabular-nums">
          {fmtPrice(preview.price, preview.quoteCurrency, intlLocale)}
          <span className="block text-[12px] text-[color:var(--text-tertiary)]">{basis}</span>
        </dd>
        {preview.quoteCurrency !== home ? (
          <>
            <dt className="text-[color:var(--text-secondary)]">{t("fx")}</dt>
            <dd className="text-right tabular-nums">
              1 {preview.quoteCurrency} = {fmtNumber(preview.fx, intlLocale)} {home}
            </dd>
          </>
        ) : null}
        <dt className="text-[color:var(--text-secondary)]">{t("units")}</dt>
        <dd className="text-right tabular-nums">{fmtUnits(preview.unitsE8, intlLocale)}</dd>
        <dt className="text-[color:var(--text-secondary)]">{t("gross")}</dt>
        <dd className="text-right tabular-nums">
          {formatAmount(preview.grossCents, home, intlLocale)}
        </dd>
        {preview.feesCents > 0 ? (
          <>
            <dt className="text-[color:var(--text-secondary)]">{t("feesLabel")}</dt>
            <dd className="text-right tabular-nums">
              {formatAmount(preview.feesCents, home, intlLocale)}
            </dd>
          </>
        ) : null}
        <dt className="font-semibold">{side === "buy" ? t("totalPaid") : t("netReceived")}</dt>
        <dd className="text-right font-semibold tabular-nums">
          {formatAmount(total, home, intlLocale)}
        </dd>
      </dl>
    </div>
  );
}
