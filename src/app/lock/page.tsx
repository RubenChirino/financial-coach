import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LockForm } from "@/app/lock/form";
import { OAuthSignin } from "@/app/lock/oauth-signin";
import { AuthFrame } from "@/components/brand/auth-frame";
import { getCurrentSession } from "@/lib/auth/session";
import { userExists } from "@/lib/auth/user";
import { env } from "@/lib/env";

export default async function LockPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const isOAuth = env().AUTH_MODE === "oauth";

  // In local (PIN) mode, redirect to onboarding when no user exists yet. In
  // OAuth mode users are auto-provisioned on first sign-in, so there's no
  // onboarding step — the /lock page IS the entry point for everyone.
  if (!isOAuth && !(await userExists())) redirect("/onboarding");
  if (await getCurrentSession()) redirect("/");

  const { from } = await searchParams;
  const [tLock, tApp] = await Promise.all([getTranslations("lock"), getTranslations("app")]);

  // Hardened open-redirect guard. Accept only relative paths that:
  //   - start with `/`
  //   - do NOT start with `//` (protocol-relative URL → can target any host)
  //   - do NOT start with `/\` or `/%5C` (some browsers interpret as `//`)
  //   - do NOT contain a backslash anywhere (Edge/IE legacy quirks aside,
  //     it's never legitimate inside our app's routes)
  const safeFrom = isSafeRedirect(from) ? from : "/";

  return (
    <AuthFrame name={tApp("name")} tagline={tLock("welcomeBack")}>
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

function isSafeRedirect(target: string | undefined): target is string {
  if (!target) return false;
  if (!target.startsWith("/")) return false;
  if (target.startsWith("//")) return false;
  if (target.startsWith("/\\")) return false;
  if (target.toLowerCase().startsWith("/%5c")) return false;
  if (target.includes("\\")) return false;
  // No newlines / control chars (CRLF injection into `Location` headers, etc.)
  if (/[\r\n\t]/.test(target)) return false;
  return true;
}
