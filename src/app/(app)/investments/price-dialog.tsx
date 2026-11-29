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
import { addManualPriceAction } from "@/lib/investments/actions";
import { parseDecimal, toLocalDay } from "@/lib/investments/input";
import { Field, FormError, Select, useErrorText } from "./fields";
import type { InstrumentRef } from "./view-types";

interface Props {
  /** Open with this instrument preselected; `undefined` opens with a picker. */
  state: { instrument?: InstrumentRef } | null;
  onClose: () => void;
  instruments: InstrumentRef[];
}

/**
 * A closing price typed by hand: how holdings get a value without a market
 * data key, or on a day the provider has no bar for.
 */
export function PriceDialog({ state, onClose, instruments }: Props) {
  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        {state ? (
          <PriceForm preset={state.instrument} instruments={instruments} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PriceForm({
  preset,
  instruments,
  onDone,
}: {
  preset?: InstrumentRef;
  instruments: InstrumentRef[];
  onDone: () => void;
}) {
  const t = useTranslations("investments.ui.price");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const [listingId, setListingId] = useState(
    preset
      ? String(preset.listingId)
      : instruments.length === 1
        ? String(instruments[0]?.listingId)
        : "",
  );
  const [day, setDay] = useState(() => toLocalDay(Date.now()));
  const [close, setClose] = useState("");
  const [error, setError] = useState<string | null>(null);
  const instrument = instruments.find((i) => String(i.listingId) === listingId) ?? preset;

  function submit() {
    setError(null);
    const value = parseDecimal(close);
    if (!listingId) return setError("pick_instrument");
    if (!value) return setError("invalid_number");
    startTransition(async () => {
      const res = await addManualPriceAction({ listingId: Number(listingId), day, close: value });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: t("saved") });
      onDone();
      router.refresh();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <Field id="inv-price-instrument" label={t("instrument")}>
          <Select
            id="inv-price-instrument"
            value={listingId}
            disabled={preset !== undefined}
            onChange={(e) => setListingId(e.target.value)}
          >
            <option value="">{t("pick")}</option>
            {instruments.map((i) => (
              <option key={i.listingId} value={i.listingId}>
                {i.name} ({i.symbol})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-price-day" label={t("day")}>
            <Input
              id="inv-price-day"
              type="date"
              value={day}
              max={toLocalDay(Date.now())}
              onChange={(e) => setDay(e.target.value)}
            />
          </Field>
          <Field id="inv-price-close" label={t("close", { currency: instrument?.currency ?? "" })}>
            <Input
              id="inv-price-close"
              inputMode="decimal"
              value={close}
              onChange={(e) => setClose(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>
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
