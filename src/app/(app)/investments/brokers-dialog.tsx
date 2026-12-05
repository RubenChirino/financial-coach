"use client";

import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatAmount } from "@/lib/format";
import {
  addCatalogBrokerAction,
  archiveBrokerAction,
  saveBrokerAction,
} from "@/lib/investments/actions";
import { type CatalogBroker, matchCatalog } from "@/lib/investments/broker-catalog";
import { parseCents, toInputNumber } from "@/lib/investments/input";
import { catalogNotAdded, useFeeText } from "./broker-select";
import { Field, FormError, useErrorText } from "./fields";
import type { BrokerOption } from "./view-types";

interface Props {
  open: boolean;
  onClose: () => void;
  brokers: BrokerOption[];
  homeCurrency: string;
  intlLocale: string;
}

interface Draft {
  id: number | null;
  name: string;
  fractional: boolean;
  minOrder: string;
  currency: string;
}

/** Where holdings are kept, with each broker's order rules (whole units, minimum order). */
export function BrokersDialog({ open, onClose, brokers, homeCurrency, intlLocale }: Props) {
  const t = useTranslations("investments.ui.brokers");
  const errorText = useErrorText();
  const router = useRouter();
  const confirm = useConfirm();
  const [isPending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tc = useTranslations("investments.ui.brokerCatalog");
  const feeText = useFeeText(intlLocale);
  const active = brokers.filter((b) => !b.archived);
  const archived = brokers.filter((b) => b.archived);
  const popular = catalogNotAdded(brokers);

  function addPopular(entry: CatalogBroker) {
    setError(null);
    startTransition(async () => {
      const res = await addCatalogBrokerAction(entry.key);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  const blank: Draft = {
    id: null,
    name: "",
    fractional: false,
    minOrder: "",
    currency: homeCurrency,
  };

  function save() {
    if (!draft) return;
    setError(null);
    const minOrderCents = draft.minOrder.trim() ? parseCents(draft.minOrder) : 0;
    if (minOrderCents === undefined) return setError("invalid_number");
    startTransition(async () => {
      const res = await saveBrokerAction({
        id: draft.id,
        name: draft.name,
        fractional: draft.fractional,
        minOrderCents,
        currency: draft.currency.trim().toUpperCase(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDraft(null);
      router.refresh();
    });
  }

  async function remove(broker: BrokerOption) {
    const ok = await confirm({
      title: t("removeTitle", { name: broker.name }),
      description: t("removeBody"),
      confirmLabel: t("remove"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await archiveBrokerAction(broker.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setDraft(null);
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {active.length > 0 ? (
          <ul className="divide-y divide-[color:var(--border-default)] rounded-xl border border-[color:var(--border-default)]">
            {active.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">{b.name}</div>
                  <div className="truncate text-[12px] text-[color:var(--text-tertiary)]">
                    {b.fractional ? t("fractional") : t("wholeUnits")}
                    {b.minOrderCents > 0
                      ? ` · ${t("minOrderShort", { amount: formatAmount(b.minOrderCents, b.currency, intlLocale) })}`
                      : ""}
                  </div>
                  {matchCatalog(b.name)?.fees ? (
                    <div className="truncate text-[12px] text-[color:var(--text-tertiary)]">
                      {feeText(matchCatalog(b.name)?.fees ?? null)}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("edit")}
                    onClick={() =>
                      setDraft({
                        id: b.id,
                        name: b.name,
                        fractional: b.fractional,
                        minOrder:
                          b.minOrderCents > 0
                            ? toInputNumber(b.minOrderCents / 100, 2, intlLocale)
                            : "",
                        currency: b.currency,
                      })
                    }
                  >
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("remove")}
                    onClick={() => void remove(b)}
                    disabled={isPending}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-[color:var(--text-secondary)]">{t("empty")}</p>
        )}

        {!draft && (popular.europe.length > 0 || popular.others.length > 0) ? (
          <div className="grid gap-2">
            <div className="text-[12px] font-semibold text-[color:var(--text-secondary)]">
              {tc("quickAdd")}
            </div>
            {[popular.europe, popular.others].map((list, i) =>
              list.length > 0 ? (
                <div key={i === 0 ? "europe" : "others"} className="grid gap-1.5">
                  <div className="text-[11px] uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
                    {i === 0 ? tc("popularEurope") : tc("popularOther")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        disabled={isPending}
                        onClick={() => addPopular(c)}
                        title={feeText(c.fees)}
                        className="inline-flex items-center gap-1 rounded-full border border-[color:var(--border-default)] bg-[color:var(--surface-card)] px-2.5 py-1 text-[12px] text-[color:var(--text-secondary)] hover:border-[color:var(--brand-primary-border)] hover:text-[color:var(--text-primary)] disabled:opacity-60"
                      >
                        <Plus className="h-3 w-3" />
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null,
            )}
          </div>
        ) : null}

        {archived.length > 0 ? (
          <p className="text-[12px] text-[color:var(--text-tertiary)]">
            {t("archived", { names: archived.map((b) => b.name).join(", ") })}
          </p>
        ) : null}

        {draft ? (
          <div className="grid gap-3 rounded-xl border border-[color:var(--border-default)] p-3">
            <Field id="inv-broker-name" label={t("name")}>
              <Input
                id="inv-broker-name"
                value={draft.name}
                maxLength={60}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="inv-broker-min" label={t("minOrder", { currency: draft.currency })}>
                <Input
                  id="inv-broker-min"
                  inputMode="decimal"
                  value={draft.minOrder}
                  onChange={(e) => setDraft({ ...draft, minOrder: e.target.value })}
                  placeholder="0"
                />
              </Field>
              <Field id="inv-broker-currency" label={t("currency")}>
                <Input
                  id="inv-broker-currency"
                  value={draft.currency}
                  maxLength={3}
                  onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
                  autoCapitalize="characters"
                  spellCheck={false}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={draft.fractional}
                onChange={(e) => setDraft({ ...draft, fractional: e.target.checked })}
                className="h-4 w-4 accent-[color:var(--brand-primary)]"
              />
              {t("fractionalLabel")}
            </label>
            <FormError message={error ? errorText(error) : null} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
                {t("cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={save}
                disabled={isPending || !draft.name.trim()}
              >
                {isPending ? <Loader2 className="animate-spin" /> : null}
                {t("save")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2">
            <FormError message={error ? errorText(error) : null} />
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => setDraft(blank)}>
                <Plus />
                {t("add")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
