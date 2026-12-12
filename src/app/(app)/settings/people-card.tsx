"use client";

import { AlertTriangle, Loader2, Pencil, Trash2, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState, useTransition } from "react";
import { Monogram } from "@/components/money/monogram";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  createPersonAction,
  type PeopleActionResult,
  removePersonAction,
  renameMyselfAction,
  renamePersonAction,
} from "@/lib/auth/people-actions";

export interface PeopleCardPerson {
  id: number;
  name: string | null;
  role: "owner" | "member";
  mustChangePin: boolean;
}

/**
 * Who uses this install. The owner sees everyone and adds, renames and
 * removes people; a member renames only themselves. Every rule is enforced
 * again by the server actions; this only hides what the person can't do.
 */
export function PeopleCard({
  people,
  meId,
  isOwner,
  maxPeople,
}: {
  people: PeopleCardPerson[];
  meId: number;
  isOwner: boolean;
  maxPeople: number;
}) {
  const t = useTranslations("settings.people");
  const [adding, setAdding] = useState(false);
  const visible = isOwner ? people : people.filter((p) => p.id === meId);
  const owner = people.find((p) => p.role === "owner");

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-stroke overflow-hidden rounded-card border border-stroke bg-glass-1">
        {visible.map((p) => (
          <PersonRow key={p.id} person={p} isMe={p.id === meId} canManage={isOwner} />
        ))}
      </ul>

      {!isOwner && owner?.name ? (
        <p className="text-subhead text-ink-2">{t("managedBy", { name: owner.name })}</p>
      ) : null}

      {isOwner ? (
        adding ? (
          <AddPersonForm onDone={() => setAdding(false)} />
        ) : people.length < maxPeople ? (
          <Button type="button" variant="outline" onClick={() => setAdding(true)}>
            <UserPlus className="size-4" />
            {t("add")}
          </Button>
        ) : (
          <p className="text-subhead text-ink-2">{t("full", { max: maxPeople })}</p>
        )
      ) : null}
    </div>
  );
}

function useErrorText() {
  const t = useTranslations("settings.people.errors");
  return (result: PeopleActionResult) => {
    const key = result.error ?? "generic";
    return t.has(key) ? t(key) : t("generic");
  };
}

function PersonRow({
  person,
  isMe,
  canManage,
}: {
  person: PeopleCardPerson;
  isMe: boolean;
  canManage: boolean;
}) {
  const t = useTranslations("settings.people");
  const [mode, setMode] = useState<"view" | "rename" | "remove">("view");
  const name = person.name ?? t("unnamed");

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex items-center gap-3">
        <Monogram name={name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-callout font-medium text-ink-1">{name}</span>
            {isMe ? <span className="text-subhead text-ink-3">{t("you")}</span> : null}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-1.5">
            <Badge size="sm" tone={person.role === "owner" ? "brand" : "neutral"}>
              {person.role === "owner" ? t("owner") : t("member")}
            </Badge>
            {person.mustChangePin ? (
              <Badge size="sm" tone="warn">
                {t("pinPending")}
              </Badge>
            ) : null}
          </div>
        </div>
        {mode === "view" ? (
          <div className="flex shrink-0 gap-1">
            {canManage || isMe ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("renameLabel", { name })}
                title={t("rename")}
                onClick={() => setMode("rename")}
              >
                <Pencil className="size-4" />
              </Button>
            ) : null}
            {canManage && person.role === "member" ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("removeLabel", { name })}
                title={t("remove")}
                onClick={() => setMode("remove")}
                className="text-loss hover:text-loss"
              >
                <Trash2 className="size-4" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {mode === "rename" ? (
        <RenameForm person={person} self={isMe && !canManage} onDone={() => setMode("view")} />
      ) : null}
      {mode === "remove" ? (
        <RemoveForm person={person} name={name} onDone={() => setMode("view")} />
      ) : null}
    </li>
  );
}

function RenameForm({
  person,
  self,
  onDone,
}: {
  person: PeopleCardPerson;
  /** A member renaming themselves (no owner rights). */
  self: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("settings.people");
  const errorText = useErrorText();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("id", String(person.id));
    startTransition(async () => {
      const result = self ? await renameMyselfAction(fd) : await renamePersonAction(fd);
      if (result.ok) onDone();
      else setError(errorText(result));
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      <div className="min-w-48 flex-1 space-y-1.5">
        <label htmlFor={id} className="text-caption font-medium text-ink-2">
          {t("nameLabel")}
        </label>
        <Input
          id={id}
          name="name"
          defaultValue={person.name ?? ""}
          maxLength={40}
          required
          autoFocus
          aria-invalid={!!error}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : null}
        {t("save")}
      </Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
        {t("cancel")}
      </Button>
      {error ? (
        <p className="w-full text-subhead font-medium text-loss" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function RemoveForm({
  person,
  name,
  onDone,
}: {
  person: PeopleCardPerson;
  name: string;
  onDone: () => void;
}) {
  const t = useTranslations("settings.people");
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("id", String(person.id));
    startTransition(async () => {
      const result = await removePersonAction(fd);
      if (result.ok) onDone();
      else setError(errorText(result));
    });
  }

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-3 rounded-card border p-3"
      style={{
        borderColor: "color-mix(in srgb, var(--loss) 30%, transparent)",
        background: "color-mix(in srgb, var(--loss) 6%, transparent)",
      }}
    >
      <p className="flex items-start gap-2 text-subhead font-medium text-loss">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>{t("removeWarning", { name })}</span>
      </p>
      <PinInput name="pin" label={t("yourPin")} autoComplete="current-password" />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("removeConfirm", { name })}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
          {t("cancel")}
        </Button>
        {error ? (
          <span className="text-subhead font-medium text-loss" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function AddPersonForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("settings.people");
  const errorText = useErrorText();
  const nameId = useId();
  const [language, setLanguage] = useState<"es" | "en">("es");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("language", language);
    startTransition(async () => {
      const result = await createPersonAction(fd);
      if (result.ok) onDone();
      else setError(errorText(result));
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-card border border-stroke p-4">
      <div className="space-y-1">
        <h3 className="text-headline text-ink-1">{t("addTitle")}</h3>
        <p className="text-subhead text-ink-2">{t("addHint")}</p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={nameId} className="text-caption font-medium text-ink-2">
          {t("nameLabel")}
        </label>
        <Input id={nameId} name="name" maxLength={40} required autoFocus autoComplete="off" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-caption font-medium text-ink-2">{t("languageLabel")}</span>
        <SegmentedControl<"es" | "en">
          size="sm"
          label={t("languageLabel")}
          value={language}
          onChange={setLanguage}
          options={[
            { value: "es", label: "Español" },
            { value: "en", label: "English" },
          ]}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <PinInput name="pin" label={t("pinLabel")} autoComplete="new-password" />
        <PinInput name="confirm" label={t("confirmPinLabel")} autoComplete="new-password" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("addSubmit")}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
          {t("cancel")}
        </Button>
        {error ? (
          <span className="text-subhead font-medium text-loss" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function PinInput({
  name,
  label,
  autoComplete,
}: {
  name: string;
  label: string;
  autoComplete: string;
}) {
  return (
    <label className="flex max-w-[200px] flex-col gap-1.5">
      <span className="text-caption font-medium text-ink-2">{label}</span>
      <input
        type="password"
        name={name}
        inputMode="numeric"
        pattern="\d{4}"
        maxLength={4}
        minLength={4}
        required
        autoComplete={autoComplete}
        className="tnum w-full rounded-control border border-stroke bg-glass-1 px-3 py-2 text-center text-lg tracking-[0.3em] text-ink-1 focus:border-brand focus:outline-none"
      />
    </label>
  );
}
