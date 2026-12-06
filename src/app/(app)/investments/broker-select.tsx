"use client";

import { useTranslations } from "next-intl";
import { formatAmount } from "@/lib/format";
import { addCatalogBrokerAction } from "@/lib/investments/actions";
import {
  availableInEurope,
  BROKER_CATALOG,
  CATALOG_PREFIX,
  type FeeModel,
  matchCatalog,
} from "@/lib/investments/broker-catalog";
import { Select } from "./fields";
import type { BrokerOption } from "./view-types";

/** Popular brokers the person hasn't added yet: Europe first, then the rest. */
export function catalogNotAdded(brokers: readonly { name: string; archived?: boolean }[]) {
  const added = new Set(
    brokers
      .filter((b) => !b.archived)
      .map((b) => matchCatalog(b.name)?.key)
      .filter(Boolean),
  );
  const open = BROKER_CATALOG.filter((c) => !added.has(c.key));
  return {
    europe: open.filter(availableInEurope),
    others: open.filter((c) => !availableInEurope(c)),
  };
}

/**
 * The broker field of the dialogs: the person's brokers, then popular ones.
 * A popular one's value is `catalog:<key>`; `resolveBrokerChoice` adds it on
 * save.
 */
export function BrokerSelect({
  id,
  value,
  onChange,
  brokers,
  exclude = [],
  noneLabel,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** The person's brokers that may be picked here. */
  brokers: readonly BrokerOption[];
  /**
   * Brokers that may not be picked and that aren't in `brokers` (a transfer's
   * source): their popular-broker entries are left out too.
   */
  exclude?: readonly BrokerOption[];
  /** Label of the empty choice; omit to require a broker. */
  noneLabel?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("investments.ui.brokerCatalog");
  // An excluded broker hides its popular entry even when archived.
  const { europe, others } = catalogNotAdded([
    ...brokers,
    ...exclude.map((b) => ({ name: b.name, archived: false })),
  ]);
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {noneLabel !== undefined ? (
        <option value="">{noneLabel}</option>
      ) : (
        <option value="" disabled>
          {t("pick")}
        </option>
      )}
      {brokers.length > 0 ? (
        <optgroup label={t("yours")}>
          {brokers.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {europe.length > 0 ? (
        <optgroup label={t("popularEurope")}>
          {europe.map((c) => (
            <option key={c.key} value={`${CATALOG_PREFIX}${c.key}`}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {others.length > 0 ? (
        <optgroup label={t("popularOther")}>
          {others.map((c) => (
            <option key={c.key} value={`${CATALOG_PREFIX}${c.key}`}>
              {c.name}
            </option>
          ))}
        </optgroup>
      ) : null}
    </Select>
  );
}

/**
 * The broker id a select value stands for, adding a popular broker first when
 * needed. `keep` gets the new id's value, so the select holds the added broker.
 */
export async function resolveBrokerChoice(
  value: string,
  keep?: (value: string) => void,
): Promise<{ ok: true; id: number | null } | { ok: false; error: string }> {
  if (!value) return { ok: true, id: null };
  if (value.startsWith(CATALOG_PREFIX)) {
    const res = await addCatalogBrokerAction(value.slice(CATALOG_PREFIX.length));
    if (!res.ok) return res;
    keep?.(String(res.data.id));
    return { ok: true, id: res.data.id };
  }
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? { ok: true, id } : { ok: false, error: "invalid_input" };
}

/** A fee model in a few words: "€1 per order · 0.15% currency conversion". */
export function useFeeText(intlLocale: string): (fees: FeeModel | null) => string {
  const t = useTranslations("investments.ui.brokerCatalog.fee");
  const eur = (v: number) => formatAmount(Math.round(v * 100), "EUR", intlLocale);
  const pct = (v: number) =>
    new Intl.NumberFormat(intlLocale, { style: "percent", maximumFractionDigits: 3 }).format(
      v / 100,
    );
  return (fees) => {
    if (!fees) return t("unknown");
    let order: string;
    if (fees.fixed === 0 && fees.pct === 0) order = t("none");
    else if (fees.pct === 0) order = t("fixed", { amount: eur(fees.fixed) });
    else if (fees.min !== null) order = t("pctMin", { pct: pct(fees.pct), min: eur(fees.min) });
    else if (fees.max !== null) order = t("pctMax", { pct: pct(fees.pct), max: eur(fees.max) });
    else order = t("pct", { pct: pct(fees.pct) });
    if (fees.freeFrom !== null) order = t("freeFrom", { from: eur(fees.freeFrom), order });
    return fees.fxPct > 0 ? `${order} · ${t("fx", { pct: pct(fees.fxPct) })}` : order;
  };
}
