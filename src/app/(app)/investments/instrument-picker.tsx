"use client";

import { Loader2, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addInstrumentAction, searchInstrumentsAction } from "@/lib/investments/actions";
import type { InstrumentOption } from "@/lib/investments/instruments";
import type { Vehicle } from "@/lib/investments/types";
import { Field, FormError, Select, useErrorText } from "./fields";
import type { InstrumentRef } from "./view-types";

/** Vehicles a person can add by hand: everything they could actually hold. */
const ADDABLE: readonly Vehicle[] = [
  "etf",
  "etc",
  "commodity",
  "stock",
  "index_fund",
  "money_market_fund",
  "fx_cash",
];

/**
 * Finds an instrument for the buy dialog: stored instruments first, then the
 * market data provider's search, with a by-hand form for anything else.
 */
export function InstrumentPicker({
  homeCurrency,
  onPick,
  initialQuery = "",
}: {
  homeCurrency: string;
  onPick: (instrument: InstrumentRef) => void;
  /** A search to start with, such as what an uploaded invoice named. */
  initialQuery?: string;
}) {
  const t = useTranslations("investments.ui.picker");
  const tv = useTranslations("investments.ui.vehicles");
  const errorText = useErrorText();
  const [query, setQuery] = useState(initialQuery);
  const [options, setOptions] = useState<InstrumentOption[]>([]);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const [form, setForm] = useState({
    symbol: "",
    name: "",
    vehicle: "etf" as Vehicle,
    currency: homeCurrency,
    isin: "",
  });
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setOptions([]);
      setProviderError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const res = await searchInstrumentsAction(q);
      if (cancelled) return;
      setSearching(false);
      if (res.ok) {
        setOptions(res.data.options);
        setProviderError(res.data.providerError);
        setError(null);
      } else {
        setError(res.error);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  function pick(option: InstrumentOption) {
    setError(null);
    const ref = { symbol: option.symbol, name: option.name, currency: option.currency };
    if (option.listingId !== null) {
      onPick({ listingId: option.listingId, ...ref });
      return;
    }
    startTransition(async () => {
      const res = await addInstrumentAction({
        symbol: option.symbol,
        name: option.name,
        vehicle: option.vehicle,
        currency: option.currency,
        isin: option.isin,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onPick({ listingId: res.data.listingId, ...ref });
    });
  }

  function addByHand() {
    setError(null);
    const symbol = form.symbol.trim().toUpperCase();
    const currency = form.currency.trim().toUpperCase();
    const name = form.name.trim();
    startTransition(async () => {
      const res = await addInstrumentAction({
        symbol,
        name,
        vehicle: form.vehicle,
        currency,
        isin: form.isin.trim().toUpperCase() || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onPick({ listingId: res.data.listingId, symbol, name, currency });
    });
  }

  if (byHand) {
    return (
      <div className="grid gap-3 rounded-xl border border-[color:var(--border-default)] p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-new-symbol" label={t("symbol")} hint={t("symbolHint")}>
            <Input
              id="inv-new-symbol"
              value={form.symbol}
              onChange={(e) => setForm({ ...form, symbol: e.target.value })}
              placeholder="VWCE.XETRA"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </Field>
          <Field id="inv-new-isin" label={t("isin")} hint={t("isinHint")}>
            <Input
              id="inv-new-isin"
              value={form.isin}
              onChange={(e) => setForm({ ...form, isin: e.target.value })}
              placeholder="IE00BK5BQT80"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </Field>
        </div>
        <Field id="inv-new-name" label={t("name")}>
          <Input
            id="inv-new-name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="inv-new-vehicle" label={t("vehicle")}>
            <Select
              id="inv-new-vehicle"
              value={form.vehicle}
              onChange={(e) => setForm({ ...form, vehicle: e.target.value as Vehicle })}
            >
              {ADDABLE.map((v) => (
                <option key={v} value={v}>
                  {tv(v)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="inv-new-currency" label={t("currency")} hint={t("currencyHint")}>
            <Input
              id="inv-new-currency"
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
              maxLength={3}
              autoCapitalize="characters"
              spellCheck={false}
            />
          </Field>
        </div>
        <FormError message={error ? errorText(error) : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setByHand(false)}>
            {t("backToSearch")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={addByHand}
            disabled={isPending || !form.symbol.trim() || !form.name.trim()}
          >
            {isPending ? <Loader2 className="animate-spin" /> : <Plus />}
            {t("add")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-tertiary)]" />
        <Input
          id="inv-instrument-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          className="pl-9"
          autoComplete="off"
          spellCheck={false}
          aria-label={t("search")}
        />
        {searching ? (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[color:var(--text-tertiary)]" />
        ) : null}
      </div>
      {providerError ? (
        <p className="text-[12px] text-[color:var(--text-tertiary)]">
          {t("providerUnavailable", { reason: errorText(providerError) })}
        </p>
      ) : null}
      {options.length > 0 ? (
        <ul className="max-h-60 divide-y divide-[color:var(--border-default)] overflow-y-auto rounded-xl border border-[color:var(--border-default)]">
          {options.map((o) => (
            <li key={`${o.symbol}:${o.listingId ?? "new"}`}>
              <button
                type="button"
                onClick={() => pick(o)}
                disabled={isPending}
                className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-[color:var(--brand-primary-soft)] disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{o.name}</span>
                  <span className="block truncate text-[12px] text-[color:var(--text-tertiary)]">
                    {[o.symbol, o.isin, tv(o.vehicle)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] text-[color:var(--text-secondary)]">
                  {o.status === "invalid" ? t("noFeed") : o.currency}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : query.trim().length >= 2 && !searching ? (
        <p className="text-[12px] text-[color:var(--text-tertiary)]">{t("noResults")}</p>
      ) : null}
      <FormError message={error ? errorText(error) : null} />
      <div>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0"
          onClick={() => setByHand(true)}
        >
          {t("addByHand")}
        </Button>
      </div>
    </div>
  );
}
