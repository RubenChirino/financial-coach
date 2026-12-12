import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { HomeLocationForm } from "@/components/travels/home-location-form";
import { Button } from "@/components/ui/button";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser } from "@/lib/auth/user";
import { env } from "@/lib/env";
import { listBankConnectionsAction } from "@/lib/gocardless/actions";
import { getLocale } from "@/lib/i18n/locale";
import { getAvailableProviders } from "@/lib/llm/provider";
import { countryOptions } from "@/lib/travels/countries";
import { BackupCard } from "./backup-card";
import { CurrencySelector } from "./currency-selector";
import { DigestToggle } from "./digest-toggle";
import { LlmSelector } from "./llm-selector";
import { RulesCard } from "./rules-card";
import { SecurityCard } from "./security-card";

export default async function SettingsPage() {
  if (!(await getCurrentSession())) redirect("/lock");
  const [t, tTravels, user, locale, connections] = await Promise.all([
    getTranslations("settings"),
    getTranslations("travels"),
    getUser(),
    getLocale(),
    listBankConnectionsAction(),
  ]);
  const isOAuth = env().AUTH_MODE === "oauth";
  const availableProviders = getAvailableProviders();
  const linked = connections.filter((c) => c.status === "linked").length;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-display font-semibold tracking-tight text-ink-1">{t("title")}</h1>
      </header>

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

      <SettingsGroup id="security" title={t("security")} description={t("securityDescription")}>
        <SecurityCard
          labels={{
            changePinTitle: t("changePinTitle"),
            changePinDescription: t("changePinDescription"),
            currentPinLabel: t("currentPinLabel"),
            newPinLabel: t("newPinLabel"),
            confirmPinLabel: t("confirmPinLabel"),
            changePinSubmit: t("changePinSubmit"),
            changePinSuccess: t("changePinSuccess"),
            dangerZone: t("dangerZone"),
            deleteAllTitle: t("deleteAllTitle"),
            deleteAllDescription: t("deleteAllDescription"),
            deleteAllConfirm: t("deleteAllConfirm"),
            deleteAllPinLabel: t("deleteAllPinLabel"),
            deleteAllCancel: t("deleteAllCancel"),
            deleteAllSubmit: t("deleteAllSubmit"),
            deleteAllWarning: t("deleteAllWarning"),
            error: {
              invalidPin: t("errorInvalidPin"),
              invalidNewPin: t("errorInvalidNewPin"),
              mismatch: t("errorMismatch"),
              samePin: t("errorSamePin"),
              wrongPin: t("errorWrongPin"),
              notAuthenticated: t("errorNotAuthenticated"),
              generic: t("errorGeneric"),
            },
          }}
        />
      </SettingsGroup>
    </div>
  );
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
