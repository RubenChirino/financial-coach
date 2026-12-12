import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AuthFrame } from "@/components/brand/auth-frame";
import { isSafeRedirect } from "@/lib/auth/redirect";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser } from "@/lib/auth/user";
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
  const session = await getCurrentSession();
  if (!session || session.isGuest) redirect("/lock");
  const user = await getUser();
  const { from } = await searchParams;
  const next = isSafeRedirect(from) && !from.startsWith("/lock") ? from : "/";
  if (!user?.mustChangePin) redirect(next);

  const [t, tApp] = await Promise.all([getTranslations("lock"), getTranslations("app")]);
  return (
    <AuthFrame name={tApp("name")} tagline={t("welcomeBack")}>
      <ChoosePinForm redirectTo={next} name={user.name} />
    </AuthFrame>
  );
}
