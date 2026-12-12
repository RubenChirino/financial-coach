"use client";

import { Eye, EyeOff, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import type { InsightView } from "@/lib/insights/engine";
import { usePrivacy } from "@/lib/privacy/use-privacy";
import { MAX_SEARCH } from "@/lib/transactions/filters";
import { transactionSearch } from "@/lib/transactions/search-box";
import { NotificationsBell } from "./notifications-bell";
import { type ProfileAccount, ProfileSheet } from "./profile-sheet";

interface TopBarProps {
  /** False when the user has neither an account nor a transaction yet. */
  hasData: boolean;
  /** The bell's list as of the server render. */
  insights: InsightView[];
  account: ProfileAccount;
  locale: string;
}

/**
 * The sticky top bar: the avatar (opens the profile sheet), transaction
 * search, the privacy eye and the bell. Clear over the tide at the top of
 * the page, glass once content scrolls under it.
 *
 * Search and the privacy eye wait for data: with no account and no
 * transaction there is nothing to find and nothing to blur, so they are
 * hidden rather than shown as dead ends. The stored privacy choice is kept
 * and applies as soon as data exists.
 */
export function TopBar({ hasData, insights, account, locale }: TopBarProps) {
  const t = useTranslations("shell");
  const [privacy, togglePrivacy] = usePrivacy();
  // A search sent from here waits until its navigation lands, and is dropped
  // when the user ends up elsewhere or leaves the app.
  const pathname = usePathname();
  useEffect(() => transactionSearch.arrived(pathname), [pathname]);
  useEffect(() => () => transactionSearch.drop(), []);
  return (
    <header className="sticky top-0 z-20 flex h-(--chrome-top) items-center gap-2 px-4 chrome-glass md:gap-3 md:px-8">
      <ProfileSheet account={account} hasData={hasData} locale={locale} />
      <div className="min-w-0 flex-1">{hasData ? <SearchPill /> : null}</div>
      {hasData ? (
        <IconButton
          label={privacy ? t("showBalances") : t("hideBalances")}
          aria-pressed={privacy}
          onClick={togglePrivacy}
        >
          {privacy ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </IconButton>
      ) : null}
      <NotificationsBell initial={insights} />
    </header>
  );
}

/**
 * Searches transactions (see `transactionSearch`). ⌘K, Ctrl+K and "/" focus it;
 * the command palette takes this place in a later PR.
 */
function SearchPill() {
  const t = useTranslations("shell");
  const router = useRouter();
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeydown(e: KeyboardEvent) {
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      const shortcut =
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing);
      if (!shortcut) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = value.trim().slice(0, MAX_SEARCH);
    if (!q) return;
    transactionSearch.send(q);
    router.push("/transactions");
    setValue("");
    ref.current?.blur();
  }

  return (
    <search className="w-full max-w-md">
      <form
        onSubmit={submit}
        className="flex h-10 w-full items-center gap-2 rounded-full border border-stroke bg-glass-2 px-3.5 transition-colors focus-within:border-brand focus-within:bg-glass-3"
      >
        <Search aria-hidden className="size-4 shrink-0 text-ink-2" strokeWidth={2} />
        <input
          ref={ref}
          type="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={MAX_SEARCH}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchLabel")}
          className="min-w-0 flex-1 border-none bg-transparent text-callout text-ink-1 outline-none placeholder:text-ink-3"
        />
        <kbd className="hidden shrink-0 rounded-chip border border-stroke px-1.5 py-0.5 font-sans text-micro text-ink-2 normal-case lg:inline">
          ⌘K
        </kbd>
      </form>
    </search>
  );
}
