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
import { recordTransferAction } from "@/lib/investments/actions";
import { CATALOG_PREFIX, matchCatalog } from "@/lib/investments/broker-catalog";
import {
  browserTimeZone,
  fromLocalInput,
  parseDecimal,
  toInputNumber,
  toLocalInput,
} from "@/lib/investments/input";
import type { HoldingView } from "@/lib/investments/portfolio";
import { UNITS_SCALE } from "@/lib/investments/types";
import { BrokerSelect, resolveBrokerChoice } from "./broker-select";
import { Field, FormError, Select, Textarea, useErrorText } from "./fields";
import { fmtUnits } from "./format";
import type { BrokerOption } from "./view-types";

interface Props {
  holding: HoldingView | null;
  onClose: () => void;
  onManageBrokers: () => void;
  brokers: BrokerOption[];
  intlLocale: string;
}

/**
 * Moves units between brokers. It keeps the original dates and cost (Spain
 * treats a broker change as no sale), so nothing is realized.
 */
export function TransferDialog({ holding, onClose, ...rest }: Props) {
  return (
    <Dialog
      open={holding !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {holding ? <TransferForm holding={holding} onDone={onClose} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Whether the destination value `to` names the source broker `fromId`: its
 * id, or the popular-broker entry (`catalog:<key>`) that resolves to it,
 * which `resolveBrokerChoice` would turn into the source on save.
 */
function isSameBroker(to: string, fromId: string, brokers: readonly BrokerOption[]): boolean {
  if (to === fromId) return true;
  if (!to.startsWith(CATALOG_PREFIX)) return false;
  const source = brokers.find((b) => String(b.id) === fromId);
  const key = source ? matchCatalog(source.name)?.key : undefined;
  return key !== undefined && to === `${CATALOG_PREFIX}${key}`;
}

function TransferForm({
  holding,
  onDone,
  onManageBrokers,
  brokers,
  intlLocale,
}: Omit<Props, "holding" | "onClose"> & { holding: HoldingView; onDone: () => void }) {
  const t = useTranslations("investments.ui.transfer");
  const errorText = useErrorText();
  const router = useRouter();
  const toast = useToast();
  const [isPending, startTransition] = useTransition();

  const unitsAt = new Map<number, number>();
  for (const lot of holding.lots) {
    if (lot.brokerId !== null)
      unitsAt.set(lot.brokerId, (unitsAt.get(lot.brokerId) ?? 0) + lot.unitsE8);
  }
  const sources = brokers.filter((b) => unitsAt.has(b.id));
  const [from, setFrom] = useState(sources[0] ? String(sources[0].id) : "");
  const destinations = brokers.filter((b) => !b.archived && String(b.id) !== from);
  const source = brokers.filter((b) => String(b.id) === from);
  const [toBroker, setToBroker] = useState(destinations[0] ? String(destinations[0].id) : "");
  const available = unitsAt.get(Number(from)) ?? 0;
  const [units, setUnits] = useState(() => toInputNumber(available / UNITS_SCALE, 8, intlLocale));
  const [when, setWhen] = useState(() => toLocalInput(Date.now()));
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit() {
    setError(null);
    const atMs = fromLocalInput(when);
    const u = parseDecimal(units);
    if (atMs === null) return setError("invalid_time");
    if (!u) return setError("invalid_number");
    if (!from || !toBroker) return setError("pick_brokers");
    startTransition(async () => {
      // A popular broker picked as the destination is added first.
      const to = await resolveBrokerChoice(toBroker, setToBroker);
      if (!to.ok || to.id === null) {
        setError(to.ok ? "pick_brokers" : to.error);
        return;
      }
      const res = await recordTransferAction({
        listingId: holding.listingId,
        units: u,
        fromBrokerId: Number(from),
        toBrokerId: to.id,
        atMs,
        tz: browserTimeZone(),
        ownership: holding.ownership,
        notes: notes.trim() || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success({ title: t("saved") });
      onDone();
      router.refresh();
    });
  }

  // Popular brokers are always there as destinations, so only the source can be missing.
  const blocked = sources.length === 0 ? t("noBrokerLots") : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title", { name: holding.name })}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>

      {blocked ? (
        <div className="grid gap-3 text-[13px]">
          <p className="text-[color:var(--text-secondary)]">{blocked}</p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onDone();
                onManageBrokers();
              }}
            >
              {t("manageBrokers")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="inv-transfer-from" label={t("from")}>
              <Select
                id="inv-transfer-from"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  const next = unitsAt.get(Number(e.target.value)) ?? 0;
                  setUnits(toInputNumber(next / UNITS_SCALE, 8, intlLocale));
                  if (isSameBroker(toBroker, e.target.value, brokers)) setToBroker("");
                }}
              >
                {sources.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {fmtUnits(unitsAt.get(b.id) ?? 0, intlLocale)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="inv-transfer-to" label={t("to")}>
              <BrokerSelect
                id="inv-transfer-to"
                value={toBroker}
                onChange={setToBroker}
                brokers={destinations}
                exclude={source}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="inv-transfer-units"
              label={t("units")}
              hint={t("available", { units: fmtUnits(available, intlLocale) })}
            >
              <Input
                id="inv-transfer-units"
                inputMode="decimal"
                value={units}
                onChange={(e) => setUnits(e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field id="inv-transfer-when" label={t("when")}>
              <Input
                id="inv-transfer-when"
                type="datetime-local"
                value={when}
                max={toLocalInput(Date.now())}
                onChange={(e) => setWhen(e.target.value)}
              />
            </Field>
          </div>
          <Field id="inv-transfer-notes" label={t("notes")}>
            <Textarea
              id="inv-transfer-notes"
              value={notes}
              maxLength={500}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <FormError message={error ? errorText(error) : null} />
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isPending}>
          {t("cancel")}
        </Button>
        {blocked ? null : (
          <Button type="button" onClick={submit} disabled={isPending}>
            {isPending ? <Loader2 className="animate-spin" /> : null}
            {t("save")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
