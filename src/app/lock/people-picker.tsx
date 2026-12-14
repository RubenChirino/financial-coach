"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { LockForm } from "@/app/lock/form";
import { Monogram } from "@/components/money/monogram";
import { Button } from "@/components/ui/button";

export interface PickerPerson {
  id: number;
  name: string;
  isOwner: boolean;
}

/**
 * The lock screen when the install has several people: choose who you are,
 * then enter your PIN. The person who last unlocked in this browser starts
 * selected, so the inactivity lock goes straight back to their PIN pad.
 */
export function PeoplePicker({
  people,
  initialId,
  redirectTo,
}: {
  people: PickerPerson[];
  initialId: number | null;
  redirectTo: string;
}) {
  const t = useTranslations("lock");
  const [selected, setSelected] = useState<number | null>(
    people.some((p) => p.id === initialId) ? initialId : null,
  );
  // While this person's PIN is being checked, choosing someone else would
  // open one person's session under another's name.
  const [busy, setBusy] = useState(false);
  const person = people.find((p) => p.id === selected);
  const owner = people.find((p) => p.isOwner);

  if (!person) {
    return (
      <div className="space-y-5">
        <header className="space-y-1">
          <h1 className="text-title font-semibold leading-tight tracking-tight">
            {t("pickTitle")}
          </h1>
          <p className="text-callout text-ink-2">{t("pickSubtitle")}</p>
        </header>
        <ul className="grid grid-cols-2 gap-3">
          {people.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setSelected(p.id)}
                className="flex w-full flex-col items-center gap-2 rounded-card border border-stroke bg-glass-1 p-4 transition-colors hover:border-brand/50 hover:bg-glass-2 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <Monogram name={p.name} size="lg" />
                <span className="w-full truncate text-center text-callout font-medium">
                  {p.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center gap-3">
        <Monogram name={person.name} size="lg" />
        <div className="min-w-0 space-y-0.5">
          <h1 className="truncate text-title font-semibold leading-tight tracking-tight">
            {t("helloName", { name: person.name })}
          </h1>
          <p className="text-callout text-ink-2">{t("title")}</p>
        </div>
      </header>
      {/* Keyed by person: the tries counter and the typed digits start over. */}
      <LockForm
        key={person.id}
        redirectTo={redirectTo}
        profileId={person.id}
        onBusyChange={setBusy}
      />
      {/* Only the owner can give a member a new PIN; nobody can reset the owner's. */}
      {!person.isOwner && owner ? (
        <details className="rounded-card border border-stroke bg-glass-1 px-3 py-2 text-subhead text-ink-2">
          <summary className="cursor-pointer font-medium text-ink-1">{t("forgotPin")}</summary>
          <p className="mt-2">{t("forgotMember", { owner: owner.name })}</p>
        </details>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className="w-full justify-center"
        disabled={busy}
        onClick={() => setSelected(null)}
      >
        <ArrowLeft className="h-4 w-4" />
        {t("notYou")}
      </Button>
    </div>
  );
}
