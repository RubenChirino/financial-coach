"use client";

import { Loader2, Search, SearchX, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CategoryTile } from "@/components/money/category-tile";
import { Money } from "@/components/money/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { PillLinks } from "@/components/ui/pill-tabs";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { capitalize } from "@/lib/format/month";
import { type CategoryOption, loadMoreTransactionsAction } from "@/lib/transactions/actions";
import { type TransactionQuery, transactionsHref } from "@/lib/transactions/filters";
import type { TransactionCursor, TransactionRow, TransactionTotals } from "@/lib/transactions/list";
import { type HomeTotals, sumsByCurrency, totalsInHome } from "@/lib/transactions/totals";
import { cn } from "@/lib/utils";
import { CategorySheet } from "./category-sheet";

export interface TransactionsViewProps {
  rows: TransactionRow[];
  initialNextCursor: TransactionCursor | null;
  /** In / out / net over every row the URL's filters match, loaded or not. */
  filterTotals: TransactionTotals;
  categoryOptions: CategoryOption[];
  locale: "es" | "en";
  intlLocale: string;
  query: TransactionQuery;
  /** The account the URL narrows to, named. */
  accountLabel?: string;
  needsReview: number;
  /** The calendar, between the totals and the list. */
  heatmap: ReactNode;
  /** Cards beside the list on wide screens, above it on phones. */
  aside: ReactNode;
}

/** Booking days are stored as UTC midnights. */
const dayKey = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

function rowMatches(r: TransactionRow, bank: string, category: string, q: string): boolean {
  if (bank !== "all" && r.institutionName !== bank) return false;
  if (category !== "all" && r.categoryId !== (category === "none" ? null : Number(category))) {
    return false;
  }
  // Field by field, like the server-side search, so both match the same rows.
  return (
    !q ||
    (r.merchantName ?? "").toLowerCase().includes(q) ||
    r.rawDescription.toLowerCase().includes(q)
  );
}

/** Rows by booking day, latest first. */
export function groupByDay(rows: readonly TransactionRow[]) {
  const by = new Map<string, TransactionRow[]>();
  for (const r of rows) {
    const key = dayKey(r.bookingDate);
    const list = by.get(key);
    if (list) list.push(r);
    else by.set(key, [r]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, dayRows]) => ({ day, rows: dayRows }));
}

export function TransactionsView(props: TransactionsViewProps) {
  const { rows, query, filterTotals, locale, intlLocale, aside } = props;
  const t = useTranslations("transactions");
  const router = useRouter();

  const [search, setSearch] = useState(query.q);
  const [bank, setBank] = useState("all");
  const [category, setCategory] = useState("all");
  const [extraRows, setExtraRows] = useState<TransactionRow[]>([]);
  const [cursor, setCursor] = useState(props.initialNextCursor);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, startLoading] = useTransition();

  // New filters in the URL make a new listing: drop the pages of the old one.
  const listing = transactionsHref({ ...query, heatmapYear: undefined });
  const [shown, setShown] = useState({ listing, q: query.q });
  if (shown.listing !== listing) {
    setShown({ listing, q: query.q });
    setExtraRows([]);
    setCursor(props.initialNextCursor);
    setLoadFailed(false);
    if (shown.q !== query.q) setSearch(query.q);
  }

  const allRows = useMemo(() => [...rows, ...extraRows], [rows, extraRows]);
  const banks = useMemo(
    () => [...new Set(allRows.map((r) => r.institutionName))].sort((a, b) => a.localeCompare(b)),
    [allRows],
  );
  const q = search.trim().toLowerCase();
  const filtered = useMemo(
    () => allRows.filter((r) => rowMatches(r, bank, category, q)),
    [allRows, bank, category, q],
  );
  const days = useMemo(() => groupByDay(filtered), [filtered]);

  // The search box and the two lists narrow only the rows loaded so far.
  // Without them, the server's totals cover the whole listing.
  const narrowed = bank !== "all" || category !== "all" || q !== query.q.toLowerCase();
  const partial = narrowed && cursor !== null;
  const totals: HomeTotals = narrowed
    ? totalsInHome(sumsByCurrency(filtered), filterTotals.rates, filterTotals.currency)
    : filterTotals;
  const urlFilters = query.review || !!query.q || !!query.accountId || query.dates.length > 0;

  const current = useRef(listing);
  useEffect(() => {
    current.current = listing;
  }, [listing]);

  function loadMore() {
    if (!cursor || loading) return;
    setLoadFailed(false);
    startLoading(async () => {
      try {
        // The filters of the first page, not the live search box.
        const next = await loadMoreTransactionsAction(cursor, {
          needsReviewOnly: query.review || undefined,
          query: query.q || undefined,
          accountId: query.accountId,
        });
        // The filters changed meanwhile: this page belongs to the old listing.
        if (current.current !== listing) return;
        const seen = new Set(allRows.map((r) => r.id));
        setExtraRows((prev) => [...prev, ...next.rows.filter((r) => !seen.has(r.id))]);
        setCursor(next.nextCursor);
      } catch {
        setLoadFailed(true);
      }
    });
  }

  // The open transaction. Kept after closing so the sheet can slide away.
  // `opening` tells one opening from the next, even of the same row: each gets
  // a fresh sheet, and a save that finishes late only closes its own.
  const [sheet, setSheet] = useState<{
    row: TransactionRow;
    open: boolean;
    opening: number;
  } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  function open(row: TransactionRow, from: HTMLElement | null) {
    opener.current = from;
    setSheet((s) => ({ row, open: true, opening: (s?.opening ?? 0) + 1 }));
  }
  const close = (opening?: number) =>
    setSheet((s) =>
      s && (opening === undefined || s.opening === opening) ? { ...s, open: false } : s,
    );

  /** The server re-sends only the first page, so later ones are patched here. */
  function onChanged(id: number, change: Partial<TransactionRow>) {
    const group =
      change.transferGroupId === null
        ? allRows.find((r) => r.id === id)?.transferGroupId
        : undefined;
    setExtraRows((prev) =>
      prev
        .map((r) =>
          r.id === id || (group && r.transferGroupId === group) ? { ...r, ...change } : r,
        )
        .filter((r) => !query.review || r.needsReview),
    );
  }

  const list = (
    <section aria-labelledby="tx-list" className="flex min-w-0 flex-col gap-4">
      <h2 id="tx-list" ref={heading} tabIndex={-1} className="sr-only">
        {t("listTitle")}
      </h2>
      <Filters
        {...{ search, setSearch, bank, setBank, category, setCategory, banks, locale }}
        options={props.categoryOptions}
        query={query}
        accountLabel={props.accountLabel}
        needsReview={props.needsReview}
        onSearchAll={() => router.push(transactionsHref({ ...query, q: search.trim() }))}
        onClear={() => {
          setSearch(query.q);
          setBank("all");
          setCategory("all");
        }}
        narrowed={narrowed}
        note={
          partial
            ? t(q !== query.q.toLowerCase() ? "searchLoadedOnly" : "shownOfLoaded", {
                shown: filtered.length,
                loaded: allRows.length,
              })
            : null
        }
      />
      {days.length === 0 ? (
        <EmptyState
          Icon={SearchX}
          title={t("noMatch")}
          action={
            urlFilters ? (
              <Button asChild variant="glass">
                <Link href="/transactions">{t("showAll")}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        days.map((d) => (
          <Day
            key={d.day}
            day={d.day}
            rows={d.rows}
            rates={filterTotals.rates}
            currency={filterTotals.currency}
            locale={locale}
            intlLocale={intlLocale}
            onOpen={open}
          />
        ))
      )}
      <div className="flex flex-col items-center gap-2 py-2">
        {cursor ? (
          <Button variant="glass" onClick={loadMore} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {loading ? t("loadingMore") : t("loadMore")}
          </Button>
        ) : days.length > 0 ? (
          <p className="text-subhead text-ink-3">{t("endOfList")}</p>
        ) : null}
        {loadFailed ? (
          <p role="alert" className="text-subhead text-loss">
            {t("loadError")}
          </p>
        ) : null}
      </div>
    </section>
  );

  return (
    <>
      <Totals
        totals={totals}
        intlLocale={intlLocale}
        scope={t(narrowed ? "scopeLoaded" : urlFilters ? "scopeFilter" : "scopeAll")}
        partial={partial}
      />
      {props.heatmap}
      {aside ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="relative -mx-4 flex min-w-0 snap-x gap-3 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-2 md:gap-4 md:overflow-visible md:px-0 lg:sticky lg:top-[calc(var(--chrome-top)+1rem)] lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:flex lg:flex-col [&>*]:min-w-[85%] [&>*]:snap-center md:[&>*]:min-w-0">
            {aside}
          </div>
          <div className="min-w-0 lg:col-span-8 lg:row-start-1">{list}</div>
        </div>
      ) : (
        list
      )}
      <Sheet open={sheet?.open ?? false} onOpenChange={(o) => (o ? null : close())}>
        {sheet ? (
          <CategorySheet
            key={sheet.opening}
            row={sheet.row}
            options={props.categoryOptions}
            locale={locale}
            intlLocale={intlLocale}
            onChanged={onChanged}
            onClose={() => close(sheet.opening)}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              // A reviewed row may have left the list: go to the list instead.
              (opener.current?.isConnected ? opener.current : heading.current)?.focus();
            }}
          />
        ) : null}
      </Sheet>
    </>
  );
}

/** Money in, out and what's left, with in and out drawn to one scale. */
function Totals({
  totals,
  intlLocale,
  scope,
  partial,
}: {
  totals: HomeTotals;
  intlLocale: string;
  scope: string;
  partial: boolean;
}) {
  const t = useTranslations("transactions");
  const top = Math.max(totals.inCents, totals.outCents, 1);
  const figures = [
    { key: "in", label: t("moneyIn"), cents: totals.inCents, bar: "bg-gain", tone: "text-gain" },
    { key: "out", label: t("moneyOut"), cents: totals.outCents, bar: "bg-loss", tone: "" },
    {
      key: "net",
      label: t("netFlow"),
      cents: totals.netCents,
      bar: null,
      tone: totals.netCents > 0 ? "text-gain" : totals.netCents < 0 ? "text-loss" : "",
    },
  ];
  return (
    <GlassCard asChild>
      <section aria-labelledby="tx-totals">
        <h2 id="tx-totals" className="text-subhead text-ink-2">
          {scope}
        </h2>
        <dl className="m-0 mt-3 grid grid-cols-3 gap-3 md:gap-6">
          {figures.map((f) => (
            <div key={f.key} className="min-w-0">
              <dt className="truncate text-subhead text-ink-2">{f.label}</dt>
              <dd className={cn("m-0 truncate text-title font-semibold", f.tone)}>
                <Money
                  cents={f.cents}
                  currency={totals.currency}
                  intlLocale={intlLocale}
                  signDisplay={f.key === "net" ? "exceptZero" : "auto"}
                  round
                />
              </dd>
              {f.bar ? (
                <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-glass-2">
                  <div
                    className={cn("h-full origin-left animate-grow-x rounded-full", f.bar)}
                    style={{ width: `${(f.cents / top) * 100}%` }}
                  />
                </div>
              ) : null}
            </div>
          ))}
        </dl>
        {partial ? <p className="mt-3 text-caption text-ink-3">{t("totalsLoadedOnly")}</p> : null}
        {totals.unconverted.length > 0 ? (
          <p className="mt-3 text-caption text-ink-3">
            {t("totalsUnconverted", { currencies: totals.unconverted.join(", ") })}
          </p>
        ) : null}
      </section>
    </GlassCard>
  );
}

function Filters(props: {
  search: string;
  setSearch: (v: string) => void;
  bank: string;
  setBank: (v: string) => void;
  category: string;
  setCategory: (v: string) => void;
  banks: readonly string[];
  options: readonly CategoryOption[];
  locale: "es" | "en";
  query: TransactionQuery;
  accountLabel?: string;
  needsReview: number;
  onSearchAll: () => void;
  onClear: () => void;
  narrowed: boolean;
  note: string | null;
}) {
  const t = useTranslations("transactions");
  const { query } = props;
  // What the URL narrows to, each with a link that drops only that filter.
  const chips = [
    query.q && {
      key: "q",
      label: t("searchResultsFor", { query: query.q }),
      href: transactionsHref({ ...query, q: "" }),
    },
    query.accountId && {
      key: "account",
      label: props.accountLabel ?? t("unknownAccount"),
      href: transactionsHref({ ...query, accountId: undefined }),
    },
    query.dates.length > 0 && {
      key: "dates",
      label: t("heatmapSelectedCount", { count: query.dates.length }),
      href: transactionsHref({ ...query, dates: [] }),
    },
  ].filter((c) => !!c);

  return (
    <div className="flex flex-col gap-3">
      <search>
        <form
          className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_11rem_12rem]"
          onSubmit={(e) => {
            e.preventDefault();
            props.onSearchAll();
          }}
        >
          <div className="relative col-span-2 md:col-span-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3"
            />
            <Input
              type="search"
              enterKeyHint="search"
              value={props.search}
              onChange={(e) => props.setSearch(e.target.value)}
              aria-label={t("searchPlaceholder")}
              placeholder={t("searchPlaceholder")}
              className="pl-10"
            />
          </div>
          <Select
            aria-label={t("bankFilter")}
            value={props.bank}
            onChange={(e) => props.setBank(e.target.value)}
          >
            <option value="all">{t("allBanks")}</option>
            {props.banks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t("category")}
            value={props.category}
            onChange={(e) => props.setCategory(e.target.value)}
          >
            <option value="all">{t("allCategories")}</option>
            <option value="none">{t("uncategorized")}</option>
            {props.options.map((o) => (
              <option key={o.id} value={String(o.id)}>
                {props.locale === "es" ? o.nameEs : o.nameEn}
              </option>
            ))}
          </Select>
        </form>
      </search>
      <div className="flex flex-wrap items-center gap-2">
        <PillLinks
          label={t("reviewFilter")}
          items={[
            {
              href: transactionsHref({ ...query, review: false }),
              label: t("filterAll"),
              active: !query.review,
            },
            {
              href: transactionsHref({ ...query, review: true }),
              label: (
                <>
                  {t("filterReview")}
                  {props.needsReview > 0 ? (
                    <span className="figure opacity-70">{props.needsReview}</span>
                  ) : null}
                </>
              ),
              active: query.review,
            },
          ]}
        />
        {chips.map((c) => (
          <Link
            key={c.key}
            href={c.href}
            scroll={false}
            className="inline-flex h-9 max-w-full items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-subhead font-semibold text-brand hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span className="truncate">{c.label}</span>
            <X aria-hidden className="size-3.5 shrink-0" />
            <span className="sr-only">{t("removeFilter")}</span>
          </Link>
        ))}
        {props.narrowed ? (
          <Button variant="ghost" size="sm" onClick={props.onClear}>
            <X aria-hidden />
            {t("clear")}
          </Button>
        ) : null}
      </div>
      {props.note ? <p className="text-subhead text-ink-3">{props.note}</p> : null}
    </div>
  );
}

function Day({
  day,
  rows,
  rates,
  currency,
  locale,
  intlLocale,
  onOpen,
}: {
  day: string;
  rows: readonly TransactionRow[];
  rates: Readonly<Record<string, number>>;
  currency: string;
  locale: "es" | "en";
  intlLocale: string;
  onOpen: (row: TransactionRow, from: HTMLElement | null) => void;
}) {
  const t = useTranslations("transactions");
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000));
  const date = new Date(`${day}T00:00:00Z`);
  const thisYear = day.slice(0, 4) === today.slice(0, 4);
  const title =
    day === today
      ? t("today")
      : day === yesterday
        ? t("yesterday")
        : capitalize(
            new Intl.DateTimeFormat(intlLocale, {
              weekday: "long",
              day: "numeric",
              month: "short",
              ...(thisYear ? {} : { year: "numeric" }),
              timeZone: "UTC",
            }).format(date),
            intlLocale,
          );
  const net = totalsInHome(sumsByCurrency(rows), rates, currency);
  return (
    <GroupCard
      heading="h3"
      title={title}
      trailing={
        // A sum missing a currency would be wrong; a lone transfer sums to nothing.
        net.unconverted.length === 0 && net.netCents !== 0 ? (
          <Money
            cents={net.netCents}
            currency={net.currency}
            intlLocale={intlLocale}
            signDisplay="exceptZero"
            className="text-callout text-ink-2"
          />
        ) : undefined
      }
    >
      <ul className="m-0 list-none p-0">
        {rows.map((r) => (
          <TransactionItem
            key={r.id}
            row={r}
            locale={locale}
            intlLocale={intlLocale}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </GroupCard>
  );
}

/** A transaction: tap it, or swipe it sideways, to see it and change its category. */
function TransactionItem({
  row: r,
  locale,
  intlLocale,
  onOpen,
}: {
  row: TransactionRow;
  locale: "es" | "en";
  intlLocale: string;
  onOpen: (row: TransactionRow, from: HTMLElement | null) => void;
}) {
  const t = useTranslations("transactions");
  const item = useRef<HTMLLIElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const openRow = () => onOpen(r, item.current?.querySelector("button") ?? null);
  const name = (locale === "es" ? r.categoryNameEs : r.categoryNameEn) ?? r.categoryNameEs;
  return (
    <li
      ref={item}
      className="touch-pan-y"
      onTouchStart={(e) => {
        const p = e.touches[0];
        touch.current = p ? { x: p.clientX, y: p.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const from = touch.current;
        const p = e.changedTouches[0];
        touch.current = null;
        if (!from || !p) return;
        const dx = Math.abs(p.clientX - from.x);
        if (dx >= 60 && dx > Math.abs(p.clientY - from.y) * 1.5) openRow();
      }}
    >
      <ListRow
        onClick={openRow}
        leading={<CategoryTile icon={r.categoryIcon} color={r.categoryColor} />}
        title={r.merchantName ?? r.rawDescription}
        subtitle={
          <>
            <span className={name ? undefined : "text-warn"}>{name ?? t("uncategorized")}</span>
            {` · ${r.institutionName}${r.ibanLast4 ? ` ··${r.ibanLast4}` : ""}`}
          </>
        }
        value={
          <Money
            cents={r.amountCents}
            currency={r.currency}
            intlLocale={intlLocale}
            signDisplay="exceptZero"
            className={
              r.transferGroupId ? "text-ink-2" : r.amountCents > 0 ? "text-gain" : undefined
            }
          />
        }
        valueSub={
          r.transferGroupId ? (
            <Badge size="sm">{t("transferBadge")}</Badge>
          ) : r.needsReview ? (
            <Badge tone="warn" size="sm">
              {t("needsReviewBadge")}
            </Badge>
          ) : undefined
        }
      />
    </li>
  );
}
