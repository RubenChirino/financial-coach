"use client";

import { ArrowLeftRight, Check, Loader2, Search, Sparkles, Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { CategoryTile } from "@/components/money/category-tile";
import { Money } from "@/components/money/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { createRuleFromTransactionAction } from "@/lib/categorize/rules-actions";
import { type CategoryOption, setTransactionCategoryAction } from "@/lib/transactions/actions";
import type { TransactionRow } from "@/lib/transactions/list";
import { unlinkTransferAction } from "@/lib/transfers/actions";
import { cn } from "@/lib/utils";

/** Options whose name in the user's language contains the text. */
export function matchingCategories(
  options: readonly CategoryOption[],
  query: string,
  locale: "es" | "en",
): CategoryOption[] {
  const q = query.trim().toLowerCase();
  return options.filter((o) => (locale === "es" ? o.nameEs : o.nameEn).toLowerCase().includes(q));
}

/**
 * One transaction in a sheet: what it was, its category, and whether it is a
 * transfer between the user's own accounts. After a pick it may offer to
 * remember the merchant.
 */
export function CategorySheet({
  row,
  options,
  locale,
  intlLocale,
  onChanged,
  onClose,
  onCloseAutoFocus,
}: {
  row: TransactionRow;
  options: readonly CategoryOption[];
  locale: "es" | "en";
  intlLocale: string;
  /** The saved change, for rows the server won't send again. */
  onChanged: (id: number, change: Partial<TransactionRow>) => void;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const t = useTranslations("transactions");
  const [query, setQuery] = useState("");
  const [offer, setOffer] = useState<{ merchant: string; category: CategoryOption } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(row.categoryId);
  const [saving, startSaving] = useTransition();

  const nameOf = (o: CategoryOption) => (locale === "es" ? o.nameEs : o.nameEn);
  const shown = matchingCategories(options, query, locale);

  /** Runs a save; says why it failed instead of failing silently. */
  function save(action: () => Promise<{ ok: boolean; error?: string }>, done: () => void) {
    setError(null);
    startSaving(async () => {
      const res = await action().catch(() => ({ ok: false, error: undefined }));
      if (res.ok) return done();
      if (res.error === "historyFailed") return setError(t("ruleHistoryFailed"));
      setPicked(row.categoryId);
      setError(res.error === "guestReadOnly" ? t("guestNudge") : t("saveError"));
    });
  }

  function pick(option: CategoryOption | null) {
    let merchant: string | undefined;
    setPicked(option?.id ?? null);
    save(
      async () => {
        const res = await setTransactionCategoryAction(row.id, option?.id ?? null);
        merchant = res.suggestRule?.merchant;
        return res;
      },
      () => {
        onChanged(row.id, {
          categoryId: option?.id ?? null,
          categorySlug: option?.slug ?? null,
          categoryIcon: option?.icon ?? null,
          categoryColor: option?.color ?? null,
          categoryNameEs: option?.nameEs ?? null,
          categoryNameEn: option?.nameEn ?? null,
          needsReview: false,
        });
        if (merchant && option) setOffer({ merchant, category: option });
        else onClose();
      },
    );
  }

  return (
    <SheetContent
      locked={saving}
      onCloseAutoFocus={onCloseAutoFocus}
      // The category list, not the search box: on a phone that would open the keyboard.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).focus();
      }}
    >
      <SheetHeader>
        <SheetTitle className="text-balance [overflow-wrap:anywhere]">
          {row.merchantName ?? row.rawDescription}
        </SheetTitle>
        <SheetDescription>
          {new Intl.DateTimeFormat(intlLocale, { dateStyle: "full", timeZone: "UTC" }).format(
            new Date(row.bookingDate),
          )}
        </SheetDescription>
      </SheetHeader>

      <p className="text-display font-semibold">
        <Money
          cents={row.amountCents}
          currency={row.currency}
          intlLocale={intlLocale}
          signDisplay="exceptZero"
          className={row.amountCents > 0 ? "text-gain" : undefined}
          minor
        />
      </p>

      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-subhead">
        <dt className="text-ink-3">{t("account")}</dt>
        <dd className="m-0">
          {row.institutionName} · {row.accountName}
          {row.ibanLast4 ? ` ··${row.ibanLast4}` : ""}
        </dd>
        {row.merchantName && row.merchantName !== row.rawDescription ? (
          <>
            <dt className="text-ink-3">{t("bankText")}</dt>
            <dd className="m-0 text-ink-2 [overflow-wrap:anywhere]">{row.rawDescription}</dd>
          </>
        ) : null}
      </dl>

      {row.transferGroupId && !offer ? (
        <div className="flex items-center gap-3 rounded-card bg-brand-soft px-4 py-3 text-callout">
          <ArrowLeftRight aria-hidden className="size-4 shrink-0 text-brand" />
          <span className="min-w-0 flex-1">{t("transferNote")}</span>
          <Button
            variant="glass"
            size="sm"
            disabled={saving}
            onClick={() =>
              save(
                () => unlinkTransferAction(row.id),
                () => {
                  onChanged(row.id, { transferGroupId: null });
                  onClose();
                },
              )
            }
          >
            {t("transferRemove")}
          </Button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-card bg-loss-soft px-4 py-3 text-callout text-loss">
          {error}
        </p>
      ) : null}

      {offer ? (
        <>
          <div role="status" className="flex items-start gap-3 rounded-card bg-glass-2 p-4">
            <Sparkles aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
            <div className="min-w-0">
              <p className="text-callout font-semibold">
                {t("ruleOfferTitle", { merchant: offer.merchant })}
              </p>
              <p className="mt-1 text-subhead text-ink-2">
                {t("ruleOfferBody", { category: nameOf(offer.category) })}
              </p>
            </div>
          </div>
          <SheetFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              {t("ruleOfferDismiss")}
            </Button>
            <Button
              disabled={saving}
              onClick={() =>
                save(async () => {
                  const res = await createRuleFromTransactionAction(row.id, offer.category.id);
                  // Saved, but the sheet stays to say the past ones didn't change.
                  return res.ok && res.historyFailed ? { ok: false, error: "historyFailed" } : res;
                }, onClose)
              }
            >
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t("ruleOfferConfirm")}
            </Button>
          </SheetFooter>
        </>
      ) : (
        <section aria-labelledby="tx-category" className="flex flex-col gap-3">
          <h3 id="tx-category" className="text-headline">
            {t("category")}
          </h3>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t("searchCategories")}
              placeholder={t("searchCategories")}
              className="pl-10"
            />
          </div>
          <ul className="m-0 grid list-none grid-cols-1 gap-1 p-0 min-[24rem]:grid-cols-2">
            {query.trim() ? null : (
              <Option on={picked === null} busy={saving} onPick={() => pick(null)}>
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control border border-stroke border-dashed text-ink-3">
                  <Tag aria-hidden className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate">{t("uncategorized")}</span>
              </Option>
            )}
            {shown.map((o) => (
              <Option key={o.id} on={picked === o.id} busy={saving} onPick={() => pick(o)}>
                <CategoryTile icon={o.icon} color={o.color} size="sm" />
                <span className="min-w-0 flex-1 truncate">{nameOf(o)}</span>
              </Option>
            ))}
          </ul>
          {shown.length === 0 ? (
            <p className="py-4 text-center text-callout text-ink-2">{t("noCategory")}</p>
          ) : null}
        </section>
      )}
    </SheetContent>
  );
}

function Option({
  on,
  busy,
  onPick,
  children,
}: {
  on: boolean;
  busy: boolean;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={on}
        disabled={busy}
        onClick={onPick}
        className={cn(
          "flex min-h-12 w-full items-center gap-2.5 rounded-card px-2 py-1.5 text-left text-callout transition-colors duration-(--dur-1) hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
          on && "bg-glass-2 font-semibold",
        )}
      >
        {children}
        {on ? (
          busy ? (
            <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-brand" />
          ) : (
            <Check aria-hidden className="size-4 shrink-0 text-brand" />
          )
        ) : null}
      </button>
    </li>
  );
}
