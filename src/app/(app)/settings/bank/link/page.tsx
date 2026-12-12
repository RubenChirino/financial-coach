import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getCurrentSession } from "@/lib/auth/session";
import { hasBankCredentialsAction, listInstitutionsAction } from "@/lib/gocardless/actions";
import { InstitutionPicker } from "./institution-picker";

export const dynamic = "force-dynamic";

export default async function LinkBankPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  if (!(await getCurrentSession())) redirect("/lock");
  if (!(await hasBankCredentialsAction())) redirect("/settings/bank");

  const sp = await searchParams;
  const country = (sp.country ?? "ES").toUpperCase();
  const [t, result] = await Promise.all([getTranslations("bank"), listInstitutionsAction(country)]);

  const institutions = result.ok ? (result.data ?? []) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("pickInstitution")}</h1>
        <p className="text-subhead text-ink-2">{t("pickInstitutionHint")}</p>
      </header>
      {!result.ok ? (
        <div className="rounded-control border border-loss/40 bg-loss-soft p-4 text-subhead text-loss">
          {result.error}
        </div>
      ) : (
        <InstitutionPicker institutions={institutions} initialCountry={country} />
      )}
    </div>
  );
}
