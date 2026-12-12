"use client";

import { ArrowRight, Check, Eye, Landmark, Loader2, Search, XCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { startBankLinkAction } from "@/lib/gocardless/actions";
import type { Institution } from "@/lib/gocardless/types";
import { cn } from "@/lib/utils";

const COUNTRIES: { code: string; labelKey: string }[] = [
  { code: "ES", labelKey: "ES" },
  { code: "PT", labelKey: "PT" },
  { code: "FR", labelKey: "FR" },
  { code: "DE", labelKey: "DE" },
  { code: "IT", labelKey: "IT" },
  { code: "NL", labelKey: "NL" },
  { code: "GB", labelKey: "GB" },
  { code: "IE", labelKey: "IE" },
];

type Step = "pick" | "confirm";

export function InstitutionPicker({
  institutions,
  initialCountry,
}: {
  institutions: Institution[];
  initialCountry: string;
}) {
  const t = useTranslations("bank");
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState("");
  const [step, setStep] = useState<Step>("pick");
  const [selected, setSelected] = useState<Institution | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return institutions;
    return institutions.filter((i) => i.name.toLowerCase().includes(q));
  }, [institutions, query]);

  function changeCountry(code: string) {
    const next = new URLSearchParams(params.toString());
    next.set("country", code);
    router.push(`/settings/bank/link?${next.toString()}`);
  }

  function pickInstitution(inst: Institution) {
    setSelected(inst);
    setError(null);
    setStep("confirm");
  }

  function connect() {
    if (!selected) return;
    setError(null);
    startTransition(async () => {
      const res = await startBankLinkAction(selected.id);
      if (!res.ok || !res.data) {
        setError(res.ok ? "missingLink" : res.error);
        return;
      }
      window.location.href = res.data.link;
    });
  }

  if (step === "confirm" && selected) {
    return (
      <div className="glass rounded-card p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-card bg-nest">
            {selected.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={selected.logo} alt="" className="h-full w-full object-contain" />
            ) : (
              <span className="text-subhead font-semibold text-ink-2">
                {selected.name.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <div className="flex-1">
            <div className="text-headline">{selected.name}</div>
            <div className="text-caption text-ink-3">{t("openBankingSecure")}</div>
          </div>
        </div>

        <p className="mt-4 text-subhead leading-relaxed text-ink-2">
          {t.rich("confirmBody", {
            bank: selected.name,
            strong: (chunks) => <strong className="text-ink-1">{chunks}</strong>,
          })}
        </p>

        <ul className="mt-4 flex flex-col gap-2">
          {[
            { Icon: Eye, label: t("permRead"), deny: false },
            { Icon: Search, label: t("permHistory"), deny: false },
            { Icon: XCircle, label: t("permNoMove"), deny: true },
          ].map((x) => (
            <li
              key={x.label}
              className="flex items-center gap-2.5 rounded-control bg-nest px-3 py-2.5 text-subhead"
            >
              <x.Icon className={`size-3.5 ${x.deny ? "text-loss" : "text-gain"}`} aria-hidden />
              <span className={x.deny ? "text-ink-2" : undefined}>{x.label}</span>
            </li>
          ))}
        </ul>

        {error ? (
          <div
            className="mt-4 rounded-control border border-loss/40 bg-loss-soft px-3 py-2 text-subhead text-loss"
            role="alert"
          >
            {error}
          </div>
        ) : null}

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setStep("pick");
            }}
            disabled={isPending}
            className="rounded-control border border-stroke bg-glass-1 px-4 py-2 text-subhead font-medium hover:bg-nest disabled:opacity-50"
          >
            {t("back")}
          </button>
          <button
            type="button"
            onClick={connect}
            disabled={isPending}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-control bg-brand px-4 py-2 text-subhead font-semibold text-brand-ink hover:bg-brand/90 disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <>
                {t("continueTo", { bank: selected.name })}
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="glass rounded-card p-5">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-card bg-brand-soft text-brand">
            <Landmark className="size-5" strokeWidth={2} />
          </div>
          <div>
            <div className="text-headline">{t("connectNewAccount")}</div>
            <div className="mt-0.5 text-caption text-ink-3">
              {t("stepOf", { step: 1, total: 2 })} · {t("openBankingSecure")}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="w-full rounded-control border border-stroke bg-nest pl-9 pr-3 py-2.5 text-subhead outline-none focus:border-brand"
            />
          </div>
          <select
            className="rounded-control border border-stroke bg-glass-1 px-3 py-2.5 text-subhead"
            defaultValue={initialCountry}
            onChange={(e) => changeCountry(e.target.value)}
            aria-label={t("country")}
          >
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.labelKey}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bank grid */}
      {filtered.length === 0 ? (
        <div className="glass rounded-card p-10 text-center text-subhead text-ink-3">
          {t("noInstitutions")}
        </div>
      ) : (
        <>
          <div className="text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">
            {t("popularInCountry", { country: initialCountry })}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {filtered.map((inst) => (
              <button
                key={inst.id}
                type="button"
                onClick={() => pickInstitution(inst)}
                disabled={isPending}
                className={cn(
                  "flex items-center gap-3 rounded-card border border-stroke bg-glass-1 p-3 text-left transition-colors",
                  "hover:border-brand hover:bg-brand-soft",
                  "disabled:opacity-50",
                )}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-control bg-nest">
                  {inst.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={inst.logo} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <span className="text-caption font-semibold text-ink-2">
                      {inst.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-subhead font-semibold">{inst.name}</div>
                  <div className="text-micro text-ink-3">
                    {inst.transaction_total_days}{" "}
                    {Number(inst.transaction_total_days) === 1 ? t("day") : t("days")}
                  </div>
                </div>
                <Check className="size-4 text-brand opacity-0 transition-opacity" aria-hidden />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
