import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { OnboardingFlow } from "@/app/onboarding/flow";
import { DraftJanitor } from "@/components/advisor/draft-janitor";
import { userExists } from "@/lib/auth/user";
import { env } from "@/lib/env";
import { getLocale } from "@/lib/i18n/locale";

export default async function OnboardingPage() {
  // In oauth mode /onboarding is never shown — users sign in via Google/Microsoft
  // and are provisioned automatically. Guard this route so direct navigation
  // doesn't break the flow.
  if (env().AUTH_MODE === "oauth") redirect("/lock");
  if (await userExists()) redirect("/lock");

  const [tApp, tOnb, tCommon, locale] = await Promise.all([
    getTranslations("app"),
    getTranslations("onboarding"),
    getTranslations("common"),
    getLocale(),
  ]);

  const dict = {
    app: { name: tApp("name"), tagline: tApp("tagline") },
    welcome: {
      title: tOnb("welcome.title"),
      subtitle: tOnb("welcome.subtitle"),
    },
    language: {
      title: tOnb("language.title"),
      subtitle: tOnb("language.subtitle"),
      spanish: tOnb("language.spanish"),
      english: tOnb("language.english"),
    },
    languageCaption: tOnb("languageCaption"),
    name: {
      title: tOnb("name.title"),
      subtitle: tOnb("name.subtitle"),
      label: tOnb("name.label"),
      placeholder: tOnb("name.placeholder"),
      errors: {
        nameRequired: tOnb("name.errors.nameRequired"),
        nameTooLong: tOnb("name.errors.nameTooLong"),
        nameInvalid: tOnb("name.errors.nameInvalid"),
      },
    },
    pin: {
      setTitle: tOnb("pin.setTitle"),
      setSubtitle: tOnb("pin.setSubtitle"),
      confirmTitle: tOnb("pin.confirmTitle"),
      confirmSubtitle: tOnb("pin.confirmSubtitle"),
      mismatch: tOnb("pin.mismatch"),
    },
    done: {
      title: tOnb("done.title"),
      subtitle: tOnb("done.subtitle"),
      goDashboard: tOnb("done.goDashboard"),
    },
    common: { continue: tCommon("continue"), back: tCommon("back") },
  };

  return (
    <>
      {/* Nobody is left: no tab keeps anyone's unsent question. */}
      <DraftJanitor owners={[]} />
      <OnboardingFlow dict={dict} initialLocale={locale} />
    </>
  );
}
