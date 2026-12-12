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
import {
  type CategoryOption,
  loadMoreTransactionsAction,
  type SearchResult,
  searchTransactionsAction,
} from "@/lib/transactions/actions";
import { MAX_SEARCH, type TransactionQuery, transactionsHref } from "@/lib/transactions/filters";
import type { TransactionCursor, TransactionRow, TransactionTotals } from "@/lib/transactions/list";
import { transactionSearch } from "@/lib/transactions/search-box";
import { searchPattern, textMatches } from "@/lib/transactions/search-match";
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
  /** How many accounts the user has, for the count line. */
  accountCount: number;
  /** The buttons beside the count line. */
  toolbar: ReactNode;
}

/** Booking days are stored as UTC midnights. */
const dayKey = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

function rowMatches(r: TransactionRow, bank: string, category: string, q: string): boolean {
  if (bank !== "all" && r.institutionName !== bank) return false;
  if (category !== "all" && r.categoryId !== (category === "none" ? null : Number(category))) {
    return false;
  }
  // Field by field and with the same folding as the server-side search, so
  // typing and pressing Enter find the same rows.
  const pattern = searchPattern(q);
  return textMatches(r.merchantName, pattern) || textMatches(r.rawDescription, pattern);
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

/**
 * The term searched for across all the transactions, and what it found. A term
 * in the URL (an old link) is the page's own listing. One typed here is
 * fetched on its own and never written to the URL: it can be a name.
 */
function useSearch(query: TransactionQuery) {
  const router = useRouter();
  const [term, setTerm] = useState(query.q);
  const [found, setFound] = useState<(SearchResult & { key: string; round: number }) | null>(null);
  const [failed, setFailed] = useState(false);
  // Counted, to ask again for the same search: after an edit, or a retry.
  const [round, setRound] = useState(0);
  const [seenQ, setSeenQ] = useState(query.q);
  // The last term sent from the top bar: chosen, even when it equals the URL's.
  const [sent, setSent] = useState<string | null>(null);
  if (seenQ !== query.q) {
    setSeenQ(query.q);
    // The URL's term changed (Back, a link): it wins, unless one was typed or
    // sent since.
    if (query.q || (term === seenQ && term !== sent)) setTerm(query.q);
  }
  const typed = term !== query.q;
  const key = transactionsHref({ ...query, heatmapYear: undefined, q: term });

  // An old link's `?q=` term moves into memory and out of the URL, so the
  // links this screen builds (filters, review, the heatmap) never carry it.
  const legacy = query.q;
  const queryRef = useRef(query);
  queryRef.current = query;
  useEffect(() => {
    if (!legacy) return;
    setSent(legacy);
    router.replace(transactionsHref({ ...queryRef.current, q: "" }), { scroll: false });
  }, [legacy, router]);

  // A term sent from the top bar, now or while this screen was still loading.
  // A ⌘K result also clears the list's own filters (`reveals` counts them).
  const [reveals, setReveals] = useState(0);
  useEffect(() => {
    const take = () => {
      const reveal = transactionSearch.takeReveal();
      const next = transactionSearch.take();
      if (next !== null) {
        setTerm(next);
        setSent(next);
      }
      if (reveal) setReveals((n) => n + 1);
    };
    take();
    return transactionSearch.subscribe(take);
  }, []);

  const filters = JSON.stringify(filtersOf(query, term));
  useEffect(() => {
    if (!typed) return;
    let stale = false;
    setFailed(false);
    searchTransactionsAction(JSON.parse(filters)).then(
      (res) => {
        if (stale) return;
        if (res) setFound({ ...res, key, round });
        else setFailed(true);
      },
      () => {
        if (!stale) setFailed(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [typed, key, filters, round]);

  return {
    term,
    setTerm,
    reveals,
    key,
    /** Null while it is loading, and when the page's own listing is the one. */
    found: typed && found?.key === key ? found : null,
    setFound,
    /** Runs the search again, as it is. */
    again: () => setRound((r) => r + 1),
    searching: typed && found?.key !== key && !failed,
    failed: typed && failed,
  };
}

const filtersOf = (query: TransactionQuery, term: string) => ({
  needsReviewOnly: query.review || undefined,
  query: term || undefined,
  accountId: query.accountId,
  dates: query.dates.length > 0 ? query.dates : undefined,
});

export function TransactionsView(props: TransactionsViewProps) {
  const { query, locale, intlLocale } = props;
  const t = useTranslations("transactions");
  const router = useRouter();

  const { term, setTerm, reveals, key, found, setFound, again, searching, failed } =
    useSearch(query);

  // The page refreshed after an edit (a category, a rule over past rows,
  // Categorize now): a typed search is about the old rows, so ask again with
  // the same term and filters.
  const [seenRows, setSeenRows] = useState(props.rows);
  if (seenRows !== props.rows) {
    setSeenRows(props.rows);
    if (found) again();
  }
  const rows = found?.rows ?? props.rows;
  const filterTotals = found?.totals ?? props.filterTotals;
  // The month cards are about every transaction, not about a search.
  const aside = term ? null : props.aside;

  const [search, setSearch] = useState(term);
  const [bank, setBank] = useState("all");
  const [category, setCategory] = useState("all");
  const [seenReveals, setSeenReveals] = useState(reveals);
  if (seenReveals !== reveals) {
    setSeenReveals(reveals);
    setBank("all");
    setCategory("all");
    setSearch("");
  }
  const [extraRows, setExtraRows] = useState<TransactionRow[]>([]);
  const [cursor, setCursor] = useState(props.initialNextCursor);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, startLoading] = useTransition();

  // Other filters make another listing: drop the pages of the old one. Counted,
  // so going back to the same filters isn't taken for never having left.
  const listing = `${key} ${found?.round ?? "page"}`;
  const [shown, setShown] = useState({ listing, term, count: 0 });
  if (shown.listing !== listing) {
    setShown({ listing, term, count: shown.count + 1 });
    setExtraRows([]);
    setCursor(found ? found.nextCursor : props.initialNextCursor);
    setLoadFailed(false);
    if (shown.term !== term) setSearch(term);
  }

  /** Searches everything for `text`; "" goes back to the whole listing. */
  function searchAll(text: string) {
    setTerm(text);
    setSearch(text);
    if (query.q && text !== query.q) router.replace(transactionsHref({ ...query, q: "" }));
  }

  // A refreshed first page can now hold rows loaded before as a later page
  // (one left the review list, the next moved up): show each row once.
  const allRows = useMemo(() => {
    const first = new Set(rows.map((r) => r.id));
    return [...rows, ...extraRows.filter((r) => !first.has(r.id))];
  }, [rows, extraRows]);
  // The chosen bank stays an option with no rows left, so the filter that
  // empties the list can still be seen and changed.
  const banks = useMemo(
    () =>
      [
        ...new Set([...allRows.map((r) => r.institutionName), ...(bank === "all" ? [] : [bank])]),
      ].sort((a, b) => a.localeCompare(b)),
    [allRows, bank],
  );
  // As typed (only trimmed), like the term the server searched with.
  const q = search.trim();
  const filtered = useMemo(
    () => allRows.filter((r) => rowMatches(r, bank, category, q)),
    [allRows, bank, category, q],
  );
  const days = useMemo(() => groupByDay(filtered), [filtered]);

  // The search box and the two lists narrow only the rows loaded so far.
  // Without them, the server's totals cover the whole listing.
  // A search still running, or one that failed, narrows the loaded rows too:
  // the totals and pages on screen aren't about it yet.
  const unsearched = searching || failed;
  const narrowed = unsearched || bank !== "all" || category !== "all" || q !== term.trim();
  const partial = narrowed && cursor !== null;
  const totals: HomeTotals = narrowed
    ? totalsInHome(sumsByCurrency(filtered), filterTotals.rates, filterTotals.currency)
    : filterTotals;
  const filteredByUser = query.review || !!term || !!query.accountId || query.dates.length > 0;

  const current = useRef(shown.count);
  useEffect(() => {
    current.current = shown.count;
  }, [shown.count]);

  function loadMore() {
    // The cursor belongs to the rows on screen, not to the search on its way.
    if (!cursor || loading || unsearched) return;
    setLoadFailed(false);
    const startedIn = shown.count;
    startLoading(async () => {
      try {
        // The filters of the first page, not the live search box.
        const next = await loadMoreTransactionsAction(cursor, filtersOf(query, term));
        // The filters changed meanwhile: this page belongs to the old listing.
        if (current.current !== startedIn) return;
        const seen = new Set(allRows.map((r) => r.id));
        setExtraRows((prev) => [...prev, ...next.rows.filter((r) => !seen.has(r.id))]);
        setCursor(next.nextCursor);
      } catch {
        if (current.current === startedIn) setLoadFailed(true);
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

  /** The server re-sends only its first page, so the rest are patched here. */
  function onChanged(id: number, change: Partial<TransactionRow>) {
    const group =
      change.transferGroupId === null
        ? allRows.find((r) => r.id === id)?.transferGroupId
        : undefined;
    const patch = (prev: TransactionRow[]) =>
      prev
        .map((r) =>
          r.id === id || (group && r.transferGroupId === group) ? { ...r, ...change } : r,
        )
        .filter((r) => !query.review || r.needsReview);
    setExtraRows(patch);
    setFound((prev) => prev && { ...prev, rows: patch(prev.rows) });
    // Rows can leave a search (reviewed, or now a transfer), and its totals
    // with them: ask the server again rather than adding up the loaded rows.
    if (found && (query.review || "transferGroupId" in change)) again();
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
        term={term}
        searching={searching}
        onSearchAll={searchAll}
        onClear={() => {
          setSearch(term);
          setBank("all");
          setCategory("all");
        }}
        narrowed={narrowed}
        note={
          partial
            ? t(q !== term.toLowerCase() ? "searchLoadedOnly" : "shownOfLoaded", {
                shown: filtered.length,
                loaded: allRows.length,
              })
            : null
        }
      />
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-subhead text-loss">
          <p className="m-0">{t("searchError")}</p>
          <Button size="sm" variant="glass" onClick={again}>
            {t("searchRetry")}
          </Button>
        </div>
      ) : null}
      {days.length === 0 ? (
        <EmptyState
          Icon={SearchX}
          title={t("noMatch")}
          action={
            filteredByUser ? (
              <Button asChild variant="glass">
                <Link
                  href="/transactions"
                  onClick={() => {
                    setTerm("");
                    setSearch("");
                    setBank("all");
                    setCategory("all");
                  }}
                >
                  {t("showAll")}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        days.map((d, i) => (
          <Day
            key={d.day}
            day={d.day}
            rows={d.rows}
            // The next page can hold more of the oldest day on screen.
            partial={cursor !== null && i === days.length - 1}
            rates={filterTotals.rates}
            currency={filterTotals.currency}
            locale={locale}
            intlLocale={intlLocale}
            onOpen={open}
          />
        ))
      )}
      <div className="flex flex-col items-center gap-2 py-2">
        {cursor && !unsearched ? (
          <Button variant="glass" onClick={loadMore} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {loading ? t("loadingMore") : t("loadMore")}
          </Button>
        ) : days.length > 0 && !cursor && !unsearched ? (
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* The active search's count, once it has arrived. */}
        <p className="text-callout text-ink-2">
          {t("countLine", {
            count: (unsearched ? props.filterTotals : filterTotals).count,
            accounts: props.accountCount,
          })}
        </p>
        {props.toolbar}
      </div>
      <Totals
        totals={totals}
        intlLocale={intlLocale}
        scope={t(narrowed ? "scopeLoaded" : filteredByUser ? "scopeFilter" : "scopeAll")}
        partial={partial}
      />
      {props.heatmap}
      {/* One parent whether or not the month cards show, so the list (and the
          focused search box in it) stays mounted when they come and go. */}
      <div className={cn("grid grid-cols-1 items-start gap-4", aside && "lg:grid-cols-12")}>
        {aside ? (
          <div className="relative -mx-4 flex min-w-0 snap-x gap-3 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-2 md:gap-4 md:overflow-visible md:px-0 lg:sticky lg:top-[calc(var(--chrome-top)+1rem)] lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:flex lg:flex-col [&>*]:min-w-[85%] [&>*]:snap-center md:[&>*]:min-w-0">
            {aside}
          </div>
        ) : null}
        <div className={cn("min-w-0", aside && "lg:col-span-8 lg:row-start-1")}>{list}</div>
      </div>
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
                    className={cn(
                      "sensitive-shape h-full origin-left animate-grow-x rounded-full",
                      f.bar,
                    )}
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

const CHIP =
  "inline-flex h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-subhead font-semibold text-brand hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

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
  /** What the list was searched for, wherever it came from. */
  term: string;
  searching: boolean;
  onSearchAll: (text: string) => void;
  onClear: () => void;
  narrowed: boolean;
  note: string | null;
}) {
  const t = useTranslations("transactions");
  // Never an old link's search term: it moves into memory, and this render
  // may still have it in the URL.
  const query = { ...props.query, q: "" };
  const { term } = props;
  // What the URL narrows to, each with a link that drops only that filter.
  const chips = [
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
            props.onSearchAll(props.search.trim());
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
              maxLength={MAX_SEARCH}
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
        {term ? (
          <button type="button" onClick={() => props.onSearchAll("")} className={CHIP}>
            <span className="truncate">{t("searchResultsFor", { query: term })}</span>
            {props.searching ? (
              <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin" />
            ) : (
              <X aria-hidden className="size-3.5 shrink-0" />
            )}
            <span className="sr-only">{t("removeFilter")}</span>
          </button>
        ) : null}
        {chips.map((c) => (
          <Link key={c.key} href={c.href} scroll={false} className={CHIP}>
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
  partial = false,
  rates,
  currency,
  locale,
  intlLocale,
  onOpen,
}: {
  day: string;
  rows: readonly TransactionRow[];
  /** More of this day may be on the next page: its sum would be short. */
  partial?: boolean;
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
        !partial && net.unconverted.length === 0 && net.netCents !== 0 ? (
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
