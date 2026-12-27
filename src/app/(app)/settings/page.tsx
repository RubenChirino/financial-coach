import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { HomeLocationForm } from "@/components/travels/home-location-form";
import { Button } from "@/components/ui/button";
import { listPeople, MAX_PEOPLE } from "@/lib/auth/people";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser } from "@/lib/auth/user";
import { env } from "@/lib/env";
import { listBankConnectionsAction } from "@/lib/gocardless/actions";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { APP_TIME_ZONE } from "@/lib/i18n/time-zone";
import { type CloudConsentState, cloudConsentState } from "@/lib/llm/consent-state";
import { getAvailableProviders } from "@/lib/llm/provider";
import { countryOptions } from "@/lib/travels/countries";
import { BackupCard } from "./backup-card";
import { CloudConsent } from "./cloud-consent";
import { CurrencySelector } from "./currency-selector";
import { DigestToggle } from "./digest-toggle";
import { LlmSelector } from "./llm-selector";
import { PeopleCard } from "./people-card";
import { RulesCard } from "./rules-card";
import { SecurityCard } from "./security-card";

export default async function SettingsPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const [t, tTravels, tAdvisor, user, locale, connections] = await Promise.all([
    getTranslations("settings"),
    getTranslations("travels"),
    getTranslations("advisor"),
    getUser(),
    getLocale(),
    listBankConnectionsAction(),
  ]);
  const isOAuth = env().AUTH_MODE === "oauth";
  // Local installs: the people on it, and whether you are the owner.
  const people = !isOAuth && user?.pinHash ? await listPeople() : [];
  const isOwner = user?.role === "owner";
  const availableProviders = getAvailableProviders();
  const linked = connections.filter((c) => c.status === "linked").length;
  const consent = cloudConsentState(user);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-display font-semibold tracking-tight text-ink-1">{t("title")}</h1>
      </header>

      {user && people.length > 0 ? (
        <SettingsGroup
          id="people"
          title={t("peopleTitle")}
          description={isOwner ? t("peopleDescriptionOwner") : t("peopleDescriptionMember")}
        >
          <PeopleCard
            // A member's browser gets only their own row, not the others' status.
            people={isOwner ? people : people.filter((p) => p.id === user.id)}
            ownerName={people.find((p) => p.role === "owner")?.name ?? null}
            meId={user.id}
            isOwner={isOwner}
            maxPeople={MAX_PEOPLE}
          />
        </SettingsGroup>
      ) : null}

      <SettingsGroup
        id="language"
        title={t("language")}
        description={t("languageHint", { language: locale === "es" ? "Español" : "English" })}
      />

      <SettingsGroup id="currency" title={t("currency")} description={t("currencyDescription")}>
        <CurrencySelector
          current={user?.currency ?? "EUR"}
          label={t("currency")}
          hintLabel={t("currencyHint")}
        />
      </SettingsGroup>

      <SettingsGroup
        id="home"
        title={tTravels("homeTitle")}
        description={t("homeLocationDescription")}
      >
        <HomeLocationForm
          initialCity={user?.homeCity ?? null}
          initialCountry={user?.homeCountry ?? null}
          countryOptions={countryOptions(locale)}
        />
      </SettingsGroup>

      {!isOAuth && (
        <SettingsGroup id="llm" title={t("llm")} description={t("llmDescription")}>
          <LlmSelector
            currentProvider={user?.llmProvider ?? "ollama"}
            currentModel={user?.llmModel ?? "qwen2.5:14b-instruct-q4_K_M"}
            available={availableProviders}
            labels={{
              providerLabel: t("llmProviderLabel"),
              modelLabel: t("llmModelLabel"),
              customModelLabel: t("llmCustomModelLabel"),
              customModelPlaceholder: t("llmCustomModelPlaceholder"),
              notConfigured: t("llmNotConfigured"),
              localBadge: t("llmLocalBadge"),
              cloudBadge: t("llmCloudBadge"),
              save: t("llmSave"),
              saved: t("llmSaved"),
            }}
          />
          <CloudConsent
            kind={consent.kind}
            provider={consent.provider}
            model={consent.model}
            readOnly={session.isGuest === true}
            labels={{
              heading: t("llmConsentHeading"),
              status: consentStatus(t, consent, locale),
              allow: t("llmConsentAllow"),
              details: t("llmConsentDetails"),
              detailsTitle: t("llmConsentDetailsTitle"),
              revoke: t("llmConsentRevoke"),
              errorChanged: t("llmConsentErrorChanged"),
              errorGuest: t("llmConsentErrorGuest"),
              errorRequest: t("llmConsentErrorRequest"),
              // Every feature the grant covers, not just the Coach's summaries:
              // one consent lets them all send. {provider} is filled in by the
              // dialog.
              dialogTitle: t("llmConsentDialogTitle"),
              dialogBody: t.raw("llmConsentDialogBody"),
              dialogAccept: tAdvisor("consentAccept"),
              dialogCancel: tAdvisor("consentCancel"),
            }}
          />
        </SettingsGroup>
      )}

      <SettingsGroup
        id="bank"
        title={t("bank")}
        description={linked > 0 ? t("bankLinkedCount", { count: linked }) : t("bankNotLinked")}
        action={
          <Button asChild variant="outline">
            <Link href="/settings/bank">{t("manage")}</Link>
          </Button>
        }
      />

      <SettingsGroup id="rules" title={t("rulesTitle")} description={t("rulesDescription")}>
        <RulesCard />
      </SettingsGroup>

      {user?.email ? (
        <SettingsGroup id="digest" title={t("digestTitle")} description={t("digestDescription")}>
          <DigestToggle initial={user.digestEmailOptIn} email={user.email} />
        </SettingsGroup>
      ) : null}

      {/* The backup holds every person's data, so on a local install it is the owner's. */}
      {isOAuth || isOwner ? (
        <SettingsGroup id="backup" title={t("backupTitle")} description={t("backupDescription")}>
          <BackupCard
            labels={{
              downloadLabel: t("backupDownload"),
              downloadHint: t("backupDownloadHint"),
              restoreLabel: t("backupRestore"),
              restoreHint: t("backupRestoreHint"),
              restoreStaged: t("backupRestoreStaged"),
              restoreFailed: t("backupRestoreFailed"),
              pickFile: t("backupPickFile"),
            }}
          />
        </SettingsGroup>
      ) : null}

      <SettingsGroup id="security" title={t("security")} description={t("securityDescription")}>
        <SecurityCard
          personId={user?.id ?? 0}
          deleteMode={isOAuth || isOwner ? "wipe" : "self"}
          labels={securityLabels(t, people.length > 1)}
        />
      </SettingsGroup>
    </div>
  );
}

/** The Security card's text. `everyone`: the install wipe takes several people. */
function securityLabels(
  t: Awaited<ReturnType<typeof getTranslations<"settings">>>,
  everyone: boolean,
) {
  return {
    changePinTitle: t("changePinTitle"),
    changePinDescription: t("changePinDescription"),
    currentPinLabel: t("currentPinLabel"),
    newPinLabel: t("newPinLabel"),
    confirmPinLabel: t("confirmPinLabel"),
    changePinSubmit: t("changePinSubmit"),
    changePinSuccess: t("changePinSuccess"),
    dangerZone: t("dangerZone"),
    deleteAllTitle: t("deleteAllTitle"),
    deleteAllDescription: everyone ? t("deleteAllEveryoneDescription") : t("deleteAllDescription"),
    deleteAllConfirm: t("deleteAllConfirm"),
    deleteAllPinLabel: t("deleteAllPinLabel"),
    deleteAllCancel: t("deleteAllCancel"),
    deleteAllSubmit: t("deleteAllSubmit"),
    deleteAllWarning: everyone ? t("deleteAllEveryoneWarning") : t("deleteAllWarning"),
    deleteSelfTitle: t("deleteSelfTitle"),
    deleteSelfDescription: t("deleteSelfDescription"),
    deleteSelfWarning: t("deleteSelfWarning"),
    deleteSelfSubmit: t("deleteSelfSubmit"),
    error: {
      invalidPin: t("errorInvalidPin"),
      invalidNewPin: t("errorInvalidNewPin"),
      mismatch: t("errorMismatch"),
      samePin: t("errorSamePin"),
      wrongPin: t("errorWrongPin"),
      notAuthenticated: t("errorNotAuthenticated"),
      lockedOut: t("errorLockedOut"),
      ownerOnly: t("errorOwnerOnly"),
      transferOwnershipFirst: t("errorTransferOwnershipFirst"),
      generic: t("errorGeneric"),
    },
  };
}

/**
 * One section of Settings: a heading the page links to (`/settings#llm`, as
 * ⌘K does), what it is for, an optional action, and its controls.
 */
function SettingsGroup({
  id,
  title,
  description,
  action,
  children,
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="surface-group space-y-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 id={`${id}-title`} className="text-headline text-ink-1">
            {title}
          </h2>
          {description ? <p className="text-subhead text-ink-2">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** The permission's state in one sentence, for the saved model. */
function consentStatus(
  t: Awaited<ReturnType<typeof getTranslations<"settings">>>,
  consent: CloudConsentState,
  locale: string,
): string {
  const target = { provider: consent.provider, model: consent.model };
  switch (consent.kind) {
    case "local":
      return t("llmConsentLocal", target);
    case "needed":
      return t("llmConsentNeeded", target);
    case "allowed":
      return t("llmConsentAllowed", {
        ...target,
        date: new Intl.DateTimeFormat(intlLocaleFor(locale), {
          dateStyle: "medium",
          timeZone: APP_TIME_ZONE,
        }).format(consent.since),
      });
  }
}
