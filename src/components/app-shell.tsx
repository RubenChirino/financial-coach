import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { TidesShell } from "@/components/shell/tides-shell";
import { hasFinancialData } from "@/lib/accounts/has-data";
import { countPeople } from "@/lib/auth/people";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser } from "@/lib/auth/user";
import { env } from "@/lib/env";
import { getLocale } from "@/lib/i18n/locale";
import { bellInsight } from "@/lib/insights/bell";
import { getVisibleInsights } from "@/lib/insights/visible";
import { investEnabled } from "@/lib/investments/config";

/**
 * The Tides app shell: the ambient tide, the rail (desktop) or tab bar
 * (phones) with the five hubs, the top bar, and the hub header.
 *
 * Rendered once per request by the `(app)` layout, which survives client
 * navigation; it gathers what only the server knows (the account, whether
 * there is data, the bell's first list) and hands it to the client half as
 * plain props. Everything that depends on the page is derived there from
 * the pathname.
 */
export async function AppShell({ children }: { children: ReactNode }) {
  const [tApp, tShell, locale, session, user] = await Promise.all([
    getTranslations("app"),
    getTranslations("shell"),
    getLocale(),
    getCurrentSession(),
    getUser(),
  ]);

  // The owner chose this person's PIN: they choose their own before anything
  // else. (Pages render alongside the layout, but they only read this
  // person's own data, which their PIN already opened.)
  if (session && !session.isGuest && user?.mustChangePin) redirect("/lock/choose-pin");

  // Account: guest, OAuth (with provider avatar/name), or local.
  const account = session ? user : null;
  const isGuest = !!session?.isGuest;

  // Search and the privacy eye wait for an account or a transaction. The
  // bell's first list comes with the page instead of a request after
  // hydration; the dashboard computes the same list in the same render, so
  // `getVisibleInsights` (request-memoized) runs the engine once for both.
  const [hasData, insights] = session
    ? await Promise.all([
        hasFinancialData(session.userId),
        getVisibleInsights(session.userId, locale),
      ])
    : [false, []];

  // Local installs can hold several people: show your role and let you
  // switch to someone else.
  const isLocalPerson = env().AUTH_MODE !== "oauth" && !isGuest && !!account?.pinHash;
  const peopleCount = isLocalPerson ? await countPeople() : 0;
  const role = isLocalPerson && peopleCount > 1 ? account?.role : undefined;

  return (
    <TidesShell
      appName={tApp("name")}
      investEnabled={investEnabled()}
      hasData={hasData}
      insights={insights.map(bellInsight)}
      locale={locale}
      // The Settings page's own conditions for these two cards.
      settingsCards={{
        llm: env().AUTH_MODE !== "oauth",
        digest: !!account?.email,
        people: isLocalPerson,
        backup: !isLocalPerson || account?.role === "owner",
      }}
      account={{
        name: isGuest
          ? tShell("guestLabel")
          : (account?.name ?? account?.email ?? tShell("youLabel")),
        sub: isGuest
          ? tShell("guestSub")
          : role
            ? tShell(role === "owner" ? "ownerSub" : "memberSub")
            : (account?.email ?? tShell("youSub")),
        image: isGuest ? null : (account?.image ?? null),
        isGuest,
        canSwitch: peopleCount > 1,
      }}
    >
      {children}
    </TidesShell>
  );
}
