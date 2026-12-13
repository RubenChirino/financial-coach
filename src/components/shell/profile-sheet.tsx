"use client";

import {
  ChevronRight,
  CircleHelp,
  Landmark,
  Loader2,
  Lock,
  Monitor,
  Moon,
  Settings,
  Sun,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { type ReactNode, useId, useState, useTransition } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { changeLanguageAction, lockAction, switchPersonAction } from "@/lib/auth/actions";
import { announcePerson } from "@/lib/auth/person-channel";
import { useCurrencyStore } from "@/lib/currency/store";
import { PREF_KEYS } from "@/lib/prefs/storage-keys";
import { AccountAvatar } from "./account-avatar";
import { useCurrentTour } from "./tour-store";

export interface ProfileAccount {
  name: string;
  sub: string;
  image: string | null;
  isGuest: boolean;
  /** Several people share this install: offer "Switch person". */
  canSwitch?: boolean;
  /** Who this is, on a local install: another tab signing in as someone else reloads this one. */
  personId?: number;
}

/**
 * The avatar in the top bar and the sheet it opens: everything that used to
 * crowd the sidebar and topbar. Appearance (theme, reduced transparency and
 * motion), language, display currency, Settings, bank connections, the
 * current page's tour, and Lock.
 */
export function ProfileSheet({
  account,
  hasData,
  locale,
}: {
  account: ProfileAccount;
  hasData: boolean;
  locale: string;
}) {
  const t = useTranslations("shell");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={t("openProfile")}
        title={t("openProfile")}
        className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <AccountAvatar src={account.image} isGuest={account.isGuest} />
      </SheetTrigger>
      <SheetContent>
        <SheetHeader className="flex-row items-center gap-3">
          <AccountAvatar src={account.image} isGuest={account.isGuest} size="lg" />
          <div className="min-w-0">
            <SheetTitle className="truncate text-headline">{account.name}</SheetTitle>
            <SheetDescription className="truncate">{account.sub}</SheetDescription>
          </div>
        </SheetHeader>

        <Group title={t("profile.appearance")}>
          <ThemeRow />
          <PrefRow
            storageKey={PREF_KEYS.transparency}
            attribute="data-transparency"
            label={t("profile.reduceTransparency")}
            hint={t("profile.reduceTransparencyHint")}
          />
          <PrefRow
            storageKey={PREF_KEYS.motion}
            attribute="data-motion"
            label={t("profile.reduceMotion")}
            hint={t("profile.reduceMotionHint")}
          />
        </Group>

        <Group title={t("profile.preferences")}>
          <LanguageRow locale={locale} />
          {hasData ? <CurrencyRow /> : null}
        </Group>

        <Group>
          <LinkRow href="/settings" icon={<Settings />} onFollow={close}>
            {t("profile.settings")}
          </LinkRow>
          <LinkRow href="/settings/bank" icon={<Landmark />} onFollow={close}>
            {t("profile.bankConnections")}
          </LinkRow>
          <TourRow onStart={close} />
          {account.canSwitch ? <SwitchPersonRow /> : null}
          <LockRow />
        </Group>
      </SheetContent>
    </Sheet>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title ? <h3 className="px-1 text-caption font-semibold text-ink-2">{title}</h3> : null}
      <div className="flex flex-col divide-y divide-stroke overflow-hidden rounded-card border border-stroke bg-glass-1">
        {children}
      </div>
    </section>
  );
}

const row = "flex min-h-14 items-center gap-3 px-4 py-2.5";
const pressable =
  "w-full text-left text-callout font-medium text-ink-1 transition-colors hover:bg-glass-2 focus-visible:bg-glass-2 focus-visible:outline-none disabled:opacity-60 [&_svg]:size-[18px] [&_svg]:shrink-0";

function ThemeRow() {
  const t = useTranslations("shell.profile");
  const { theme, setTheme } = useTheme();
  type Theme = "light" | "dark" | "system";
  const value: Theme = theme === "light" || theme === "system" ? theme : "dark";
  return (
    <div className={`${row} justify-between`}>
      <span className="text-callout font-medium">{t("theme")}</span>
      <SegmentedControl<Theme>
        size="sm"
        label={t("theme")}
        value={value}
        onChange={setTheme}
        options={[
          { value: "light", label: t("themeLight"), Icon: Sun },
          { value: "dark", label: t("themeDark"), Icon: Moon },
          { value: "system", label: t("themeSystem"), Icon: Monitor },
        ]}
      />
    </div>
  );
}

/**
 * A reduce-transparency or reduce-motion switch. The prefs script decides
 * the attribute on <html> (saved choice, else the OS); the switch shows what
 * is in effect and saves an explicit choice, then has the script apply it.
 * The sheet's content only renders once opened, on the client, so reading
 * <html> while rendering is safe.
 */
function PrefRow({
  storageKey,
  attribute,
  label,
  hint,
}: {
  storageKey: string;
  attribute: "data-motion" | "data-transparency";
  label: string;
  hint: string;
}) {
  const id = useId();
  const read = () =>
    typeof document !== "undefined" &&
    document.documentElement.getAttribute(attribute) === "reduce";
  const [on, setOn] = useState(read);
  function change(next: boolean) {
    try {
      localStorage.setItem(storageKey, next ? "reduce" : "full");
      (window as { __fcApplyPrefs?: () => void }).__fcApplyPrefs?.();
    } catch {
      // Storage unavailable: the choice lasts until the page reloads. The
      // prefs routine would read the old value back, so it is not run.
      document.documentElement.setAttribute(attribute, next ? "reduce" : "full");
    }
    setOn(read());
  }
  return (
    <div className={row}>
      <label htmlFor={id} className="min-w-0 flex-1">
        <span className="block text-callout font-medium">{label}</span>
        <span className="block text-subhead text-ink-2">{hint}</span>
      </label>
      <Switch id={id} checked={on} onChange={(e) => change(e.target.checked)} />
    </div>
  );
}

function LanguageRow({ locale }: { locale: string }) {
  const t = useTranslations("shell.profile");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  type Lang = "en" | "es";
  return (
    <div className={`${row} justify-between`}>
      <span className="flex items-center gap-2 text-callout font-medium">
        {t("language")}
        {pending ? <Loader2 aria-hidden className="size-4 animate-spin text-ink-2" /> : null}
      </span>
      <SegmentedControl<Lang>
        size="sm"
        label={t("language")}
        value={locale === "es" ? "es" : "en"}
        onChange={(next) =>
          startTransition(async () => {
            await changeLanguageAction(next);
            router.refresh();
          })
        }
        options={[
          { value: "en", label: "English" },
          { value: "es", label: "Español" },
        ]}
      />
    </div>
  );
}

function CurrencyRow() {
  const t = useTranslations("shell");
  const displayCurrency = useCurrencyStore((s) => s.displayCurrency);
  const fetching = useCurrencyStore((s) => s.fetching);
  const setDisplayCurrency = useCurrencyStore((s) => s.setDisplayCurrency);
  type Currency = "EUR" | "USD";
  return (
    <div className={`${row} justify-between`}>
      <span className="flex items-center gap-2 text-callout font-medium">
        {t("currency")}
        {fetching ? <Loader2 aria-hidden className="size-4 animate-spin text-ink-2" /> : null}
      </span>
      <SegmentedControl<Currency>
        size="sm"
        label={t("currency")}
        value={displayCurrency === "USD" ? "USD" : "EUR"}
        onChange={(c) => {
          if (!fetching) setDisplayCurrency(c);
        }}
        options={[
          { value: "EUR", label: "€ EUR" },
          { value: "USD", label: "$ USD" },
        ]}
      />
    </div>
  );
}

function LinkRow({
  href,
  icon,
  onFollow,
  children,
}: {
  href: string;
  icon: ReactNode;
  onFollow: () => void;
  children: ReactNode;
}) {
  return (
    <Link href={href} onClick={onFollow} className={`${row} ${pressable}`}>
      <span aria-hidden className="text-ink-2">
        {icon}
      </span>
      <span className="flex-1">{children}</span>
      <ChevronRight aria-hidden className="text-ink-3" />
    </Link>
  );
}

/** Starts the current page's tour, when it has one. */
function TourRow({ onStart }: { onStart: () => void }) {
  const t = useTranslations("shell.profile");
  const start = useCurrentTour();
  if (!start) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onStart();
        // Let the sheet close (and give focus back) before the tour takes over.
        window.setTimeout(start, 250);
      }}
      className={`${row} ${pressable}`}
    >
      <CircleHelp aria-hidden className="text-ink-2" />
      <span className="flex-1">{t("tour")}</span>
    </button>
  );
}

function LockRow() {
  const t = useTranslations("shell");
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => lockAction())}
      className={`${row} ${pressable}`}
    >
      {pending ? (
        <Loader2 aria-hidden className="animate-spin text-ink-2" />
      ) : (
        <Lock aria-hidden className="text-ink-2" />
      )}
      <span className="flex-1">{t("lock")}</span>
    </button>
  );
}

/**
 * Ends this person's session and opens the lock screen's picker with a full
 * page load, so nothing of theirs stays in memory (client stores, the
 * router cache, an open chat) for the next person.
 */
function SwitchPersonRow() {
  const t = useTranslations("shell");
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          // Settles only while this tab still belongs to this person: after
          // someone else signed in elsewhere it is already reloading (see
          // `@/lib/auth/person-guard`), so it tells no tab to sign out.
          await switchPersonAction();
          announcePerson(null);
          window.location.assign("/lock?pick=1");
        })
      }
      className={`${row} ${pressable}`}
    >
      {pending ? (
        <Loader2 aria-hidden className="animate-spin text-ink-2" />
      ) : (
        <Users aria-hidden className="text-ink-2" />
      )}
      <span className="flex-1">{t("switchPerson")}</span>
    </button>
  );
}
