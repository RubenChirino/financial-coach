"use client";

import { ArrowRight, CornerDownLeft, Loader2, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { Money } from "@/components/money/money";
import type { Hub } from "@/components/shell/hubs";
import { tourStore, useCurrentTour } from "@/components/shell/tour-store";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { changeLanguageAction, lockAction } from "@/lib/auth/actions";
import { searchCommandAction } from "@/lib/command/actions";
import { rankMatches } from "@/lib/command/match";
import type { CommandResults, FoundItem } from "@/lib/command/search";
import {
  type CommandAction,
  type CommandRun,
  type SettingsAnchor,
  type SettingsCards,
  type StaticCommand,
  staticCommands,
} from "@/lib/command/static";
import { useCurrencyStore } from "@/lib/currency/store";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { MAX_SEARCH } from "@/lib/transactions/filters";
import { transactionSearch } from "@/lib/transactions/search-box";
import { cn } from "@/lib/utils";

/** Wait this long after the last key before asking the server. */
const DEBOUNCE_MS = 160;
/** Static commands shown for a query, before the user's own data. */
const STATIC_LIMIT = 8;

type GroupId = "sections" | "actions" | "settings" | keyof CommandResults | "all";

interface Row {
  id: string;
  group: GroupId;
  label: string;
  hint?: string;
  amount?: FoundItem["amount"];
  run: CommandRun | { kind: "search-all"; query: string };
}

const STATIC_ORDER: StaticCommand["group"][] = ["sections", "actions", "settings"];

const SERVER_GROUPS: (keyof CommandResults)[] = [
  "transactions",
  "holdings",
  "accounts",
  "goals",
  "categories",
];

/**
 * ⌘K: jump to any section, run the profile sheet's actions, open a
 * Settings card, or find a transaction, holding, account, goal or category.
 * A combobox over a listbox; the arrow keys move, Enter runs. What the user
 * types goes to the server only after a short pause, and is never kept.
 */
function isComposing(e: KeyboardEvent<HTMLInputElement>): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/** The row a navigation key moves to (wrapping with the arrows), or null for other keys. */
function nextActive(key: string, ctrl: boolean, active: number, last: number): number | null {
  if (key === "ArrowDown") return active === last ? 0 : active + 1;
  if (key === "ArrowUp") return active === 0 ? last : active - 1;
  if (key === "Home" && ctrl) return 0;
  if (key === "End" && ctrl) return last;
  return null;
}

export default function CommandPalette({
  open,
  onOpenChange,
  hubs,
  hasData,
  settingsCards,
  locale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hubs: readonly Hub[];
  hasData: boolean;
  /** Settings cards this account has, so ⌘K offers only those. */
  settingsCards: SettingsCards;
  locale: string;
}) {
  const t = useTranslations("shell.command");
  const tRoot = useTranslations();
  const router = useRouter();
  const { setTheme } = useTheme();
  const [, togglePrivacy] = usePrivacy();
  const setDisplayCurrency = useCurrencyStore((s) => s.setDisplayCurrency);
  const tour = useCurrentTour();
  const [, startTransition] = useTransition();
  const intlLocale = intlLocaleFor(locale);
  const ids = useId();
  const listId = `${ids}-list`;

  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; results: CommandResults } | null>(null);
  const [loading, setLoading] = useState(false);
  // The chosen row, by id: results arriving for the same query keep it
  // chosen even when they move it; a new query starts at the first row.
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const tourPending = useRef(false);

  const commands = useMemo(
    () =>
      staticCommands(
        hubs,
        {
          nav: (key) => tRoot(key as never),
          action: (a) => t(`actions.${a}.label`),
          actionKeywords: (a) => t(`actions.${a}.keywords`).split(","),
          settings: (a: SettingsAnchor) => t(`settings.${a}`),
          settingsHub: t("settingsHub"),
          links: { bank: t("links.bank"), coach: t("links.coach"), import: t("links.import") },
        },
        { hasTour: tour !== null, hasData, settingsCards },
      ),
    [hubs, t, tRoot, tour, hasData, settingsCards],
  );

  // Ask the server once typing pauses; a slower, older answer never
  // replaces a newer one. Even without accounts or transactions: a goal can
  // exist before either.
  const trimmed = query.trim().slice(0, MAX_SEARCH);
  useEffect(() => {
    if (!open || !trimmed) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      const results = await searchCommandAction({
        query: trimmed,
        language: locale === "en" ? "en" : "es",
      }).catch(() => null);
      if (!live) return;
      setLoading(false);
      if (results) setFound({ query: trimmed, results });
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [trimmed, open, locale]);

  const rows = useMemo<Row[]>(() => {
    const fromStatic = (c: StaticCommand): Row => ({
      id: c.id,
      group: c.group,
      label: c.label,
      hint: c.hint,
      run: c.run,
    });
    if (!trimmed) {
      return commands.filter((c) => c.group !== "settings").map(fromStatic);
    }
    // Best first within each group; the groups keep their order.
    const out = rankMatches(trimmed, commands, (c) => [c.label, ...c.keywords])
      .slice(0, STATIC_LIMIT)
      .sort((a, b) => STATIC_ORDER.indexOf(a.group) - STATIC_ORDER.indexOf(b.group))
      .map(fromStatic);
    // Only an answer to what is typed now: an older one would show rows
    // that don't match.
    const results = found?.query === trimmed ? found.results : null;
    if (results) {
      for (const group of SERVER_GROUPS) {
        for (const item of results[group]) {
          out.push({
            id: item.id,
            group,
            label: item.label,
            hint: item.hint,
            amount: item.amount,
            run: { kind: "href", href: item.href },
          });
        }
      }
    }
    if (hasData) {
      out.push({
        id: "search-all",
        group: "all",
        label: t("searchAll", { query: trimmed }),
        run: { kind: "search-all", query: trimmed },
      });
    }
    return out;
  }, [trimmed, commands, found, hasData, t]);

  const active = Math.max(
    0,
    rows.findIndex((r) => r.id === activeId),
  );
  const setActive = (index: number) => setActiveId(rows[index]?.id ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the query changes
  useEffect(() => setActiveId(null), [trimmed]);
  useEffect(() => {
    if (!open) {
      setQuery("");
      setFound(null);
    }
  }, [open]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new results can leave the same index off-screen
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
    // Enter runs the highlighted row, so it must be in view.
  }, [active, rows]);

  function runAction(action: CommandAction) {
    switch (action) {
      case "theme-light":
      case "theme-dark":
      case "theme-system":
        setTheme(action.slice("theme-".length));
        return;
      case "privacy":
        togglePrivacy();
        return;
      case "currency-EUR":
      case "currency-USD":
        void setDisplayCurrency(action.slice("currency-".length));
        return;
      case "language":
        startTransition(async () => {
          await changeLanguageAction(locale === "es" ? "en" : "es");
          router.refresh();
        });
        return;
      case "tour":
        // Started once the dialog has closed (onCloseAutoFocus), so the tour's
        // first step gets the focus, not the button that opened ⌘K.
        tourPending.current = true;
        return;
      case "lock":
        startTransition(() => lockAction());
        return;
    }
  }

  function run(row: Row) {
    onOpenChange(false);
    if (row.run.kind === "href") {
      // A result shown on /transactions (a day in an account) must not stay
      // hidden behind a term or filter chosen there earlier: clear them.
      if (row.run.href.startsWith("/transactions")) transactionSearch.reveal();
      router.push(row.run.href);
    } else if (row.run.kind === "search-all") {
      // The search text travels in memory, never in the URL.
      transactionSearch.send(row.run.query);
      router.push("/transactions");
    } else runAction(row.run.action);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter that confirms an IME candidate (Japanese, Chinese…) is not a choice.
    if (isComposing(e) || rows.length === 0) return;
    const to = nextActive(e.key, e.ctrlKey, active, rows.length - 1);
    if (to !== null) {
      e.preventDefault();
      setActive(to);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (row) run(row);
    }
  }

  const optionId = (i: number) => `${ids}-opt-${i}`;
  const groups = groupRows(rows);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          if (!tourPending.current) return;
          // This close only: the tour takes the focus instead of the opener.
          tourPending.current = false;
          e.preventDefault();
          tourStore.get()?.();
        }}
        hideClose
        className="top-[12vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0"
        aria-describedby={`${ids}-desc`}
      >
        <DialogTitle className="sr-only">{t("title")}</DialogTitle>
        <DialogDescription id={`${ids}-desc`} className="sr-only">
          {t("description")}
        </DialogDescription>
        <div className="flex items-center gap-2.5 border-b border-stroke px-4">
          <Search aria-hidden className="size-4.5 shrink-0 text-ink-2" />
          <input
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={rows.length > 0 ? optionId(active) : undefined}
            aria-label={t("inputLabel")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            maxLength={MAX_SEARCH}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("placeholder")}
            className="h-14 min-w-0 flex-1 border-none bg-transparent text-body text-ink-1 outline-none placeholder:text-ink-3"
          />
          {loading ? (
            <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-ink-3" />
          ) : null}
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {trimmed ? t("count", { count: rows.length }) : ""}
        </p>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={t("resultsLabel")}
          className="max-h-[min(60vh,28rem)] overflow-y-auto p-2"
        >
          {rows.length === 0 ? (
            <p className="px-3 py-6 text-center text-subhead text-ink-2">{t("none")}</p>
          ) : (
            groups.map(({ group, items }) => (
              <fieldset
                key={group}
                aria-labelledby={`${ids}-g-${group}`}
                className="m-0 border-none p-0"
              >
                <div
                  id={`${ids}-g-${group}`}
                  className="px-3 pb-1 pt-2.5 text-micro font-semibold uppercase tracking-wide text-ink-3"
                >
                  {t(`groups.${group}`)}
                </div>
                {items.map(({ row, index }) => (
                  // Picked with the pointer; the keyboard goes through the combobox.
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keys
                  <div
                    key={row.id}
                    id={optionId(index)}
                    data-index={index}
                    role="option"
                    aria-selected={index === active}
                    tabIndex={-1}
                    onMouseMove={() => index !== active && setActive(index)}
                    onClick={() => run(row)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-3 py-1.5 text-callout",
                      index === active ? "bg-glass-3 text-ink-1" : "text-ink-1",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{row.label}</div>
                      {row.hint ? (
                        <div className="truncate text-caption text-ink-3">{row.hint}</div>
                      ) : null}
                    </div>
                    {row.amount ? (
                      <Money
                        cents={row.amount.cents}
                        currency={row.amount.currency}
                        intlLocale={intlLocale}
                        className="shrink-0 text-subhead tnum text-ink-2"
                      />
                    ) : null}
                    {index === active ? (
                      <CornerDownLeft aria-hidden className="size-3.5 shrink-0 text-ink-3" />
                    ) : (
                      <ArrowRight aria-hidden className="size-3.5 shrink-0 text-transparent" />
                    )}
                  </div>
                ))}
              </fieldset>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function groupRows(
  rows: readonly Row[],
): { group: GroupId; items: { row: Row; index: number }[] }[] {
  const out: { group: GroupId; items: { row: Row; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = out[out.length - 1];
    if (last?.group === row.group) last.items.push({ row, index });
    else out.push({ group: row.group, items: [{ row, index }] });
  });
  return out;
}
