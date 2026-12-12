import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AuthFrame } from "@/components/brand/auth-frame";
import { getPersonForUnlock } from "@/lib/auth/people";
import { isSafeRedirect } from "@/lib/auth/redirect";
import { getUnlockedSession } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { ChoosePinForm } from "./form";

/**
 * First unlock after the owner chose this person's PIN (adding them, or
 * resetting it): they choose their own before going into the app. The app
 * shell sends them here while `must_change_pin` is set.
 */
export default async function ChoosePinPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  if (env().AUTH_MODE === "oauth") redirect("/lock");
  // The only page that reads this session: for every other one they are still
  // signed out (see `getCurrentSession`).
  const session = await getUnlockedSession();
  if (!session) redirect("/lock");
  const { from } = await searchParams;
  const next = isSafeRedirect(from) && !from.startsWith("/lock") ? from : "/";
  if (!session.mustChangePin) redirect(next);

  const [t, tApp, person] = await Promise.all([
    getTranslations("lock"),
    getTranslations("app"),
    getPersonForUnlock(session.userId),
  ]);
  return (
    <AuthFrame name={tApp("name")} tagline={t("welcomeBack")}>
      <ChoosePinForm redirectTo={next} personId={session.userId} name={person?.name ?? null} />
    </AuthFrame>
  );
}
