import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LockForm } from "@/app/lock/form";
import { OAuthSignin } from "@/app/lock/oauth-signin";
import { PeoplePicker } from "@/app/lock/people-picker";
import { DraftJanitor } from "@/components/advisor/draft-janitor";
import { AuthFrame } from "@/components/brand/auth-frame";
import { liveDraftOwners } from "@/lib/advisor/draft-owner";
import { PROFILE_COOKIE } from "@/lib/auth/constants";
import { listPeople } from "@/lib/auth/people";
import { isSafeRedirect } from "@/lib/auth/redirect";
import { getCurrentSession } from "@/lib/auth/session";
import { userExists } from "@/lib/auth/user";
import { env } from "@/lib/env";

export default async function LockPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; pick?: string }>;
}) {
  const isOAuth = env().AUTH_MODE === "oauth";

  // In local (PIN) mode, redirect to onboarding when no user exists yet. In
  // OAuth mode users are auto-provisioned on first sign-in, so there's no
  // onboarding step — the /lock page IS the entry point for everyone.
  if (!isOAuth && !(await userExists())) redirect("/onboarding");
  if (await getCurrentSession()) redirect("/");

  const { from, pick } = await searchParams;
  const [tLock, tApp] = await Promise.all([getTranslations("lock"), getTranslations("app")]);

  // Only a clean in-app path (see `isSafeRedirect`).
  const safeFrom = isSafeRedirect(from) ? from : "/";

  // A tab lands here once its person is gone: drop their unsent questions.
  const janitor = isOAuth ? null : <DraftJanitor owners={await liveDraftOwners()} />;

  // Several people on this install: choose who you are first.
  if (!isOAuth) {
    const people = await listPeople();
    if (people.length > 1) {
      // "Switch person" opens the list, not the last person's PIN pad.
      const last = pick ? Number.NaN : Number((await cookies()).get(PROFILE_COOKIE)?.value);
      return (
        <AuthFrame name={tApp("name")} tagline={tLock("welcomeBack")}>
          {janitor}
          <PeoplePicker
            people={people.map((p) => ({
              id: p.id,
              name: p.name ?? tLock("unnamed"),
              isOwner: p.role === "owner",
            }))}
            initialId={Number.isSafeInteger(last) ? last : null}
            redirectTo={safeFrom}
          />
        </AuthFrame>
      );
    }
  }

  return (
    <AuthFrame name={tApp("name")} tagline={tLock("welcomeBack")}>
      {janitor}
      <header className="space-y-1">
        <h1 className="text-title font-semibold leading-tight tracking-tight">
          {isOAuth ? tLock("oauthTitle") : tLock("title")}
        </h1>
        <p className="text-callout text-ink-2">
          {isOAuth ? tLock("oauthSubtitle") : tLock("subtitle")}
        </p>
      </header>

      {isOAuth ? (
        <OAuthSignin
          redirectTo={safeFrom}
          labels={{
            withGoogle: tLock("withGoogle"),
            withMicrosoft: tLock("withMicrosoft"),
            withGitHub: tLock("withGitHub"),
            guest: tLock("withGuest"),
            guestHint: tLock("guestHint"),
            legal: tLock("oauthLegal"),
          }}
        />
      ) : (
        <LockForm redirectTo={safeFrom} />
      )}
    </AuthFrame>
  );
}
