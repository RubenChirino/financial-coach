"use client";

import { AlertTriangle, Crown, KeyRound, Loader2, Pencil, Trash2, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useId, useState, useTransition } from "react";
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
  resetPersonPinAction,
  transferOwnershipAction,
} from "@/lib/auth/people-actions";
import { cn } from "@/lib/utils";

export interface PeopleCardPerson {
  id: number;
  name: string | null;
  role: "owner" | "member";
  mustChangePin: boolean;
}

/**
 * Who uses this install. The owner sees everyone and adds, renames and
 * removes people, resets a forgotten PIN and hands over ownership; a member
 * renames only themselves. Every rule is enforced
 * again by the server actions; this only hides what the person can't do.
 */
export function PeopleCard({
  people,
  ownerName,
  meId,
  isOwner,
  maxPeople,
}: {
  /** Everyone for the owner; just yourself for a member. */
  people: PeopleCardPerson[];
  ownerName: string | null;
  meId: number;
  isOwner: boolean;
  maxPeople: number;
}) {
  const t = useTranslations("settings.people");
  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-stroke overflow-hidden rounded-card border border-stroke bg-glass-1">
        {people.map((p) => (
          <PersonRow key={p.id} person={p} isMe={p.id === meId} canManage={isOwner} />
        ))}
      </ul>

      {!isOwner && ownerName ? (
        <p className="text-subhead text-ink-2">{t("managedBy", { name: ownerName })}</p>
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

/**
 * Runs a People action for a form: `onDone` when it worked, otherwise an
 * error to show in the form, also when the request itself failed.
 */
function usePeopleAction(onDone: () => void) {
  const t = useTranslations("settings.people.errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<PeopleActionResult>) =>
    startTransition(async () => {
      const result = await action().catch((): PeopleActionResult => ({ ok: false }));
      if (result.ok) return onDone();
      const key = result.error ?? "generic";
      setError(t.has(key) ? t(key) : t("generic"));
    });
  return { run, error, pending };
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
  const [mode, setMode] = useState<"view" | "rename" | "reset" | "transfer" | "remove">("view");
  const name = person.name ?? t("unnamed");
  const manageable = canManage && person.role === "member";

  return (
    <li className="space-y-3 px-4 py-3">
      {/* A member's four actions don't fit beside the name on a phone: they go below it. */}
      <div className={cn("flex items-center gap-3", manageable && "max-sm:flex-wrap")}>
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
          <div
            className={cn("flex shrink-0 gap-1", manageable && "max-sm:w-full max-sm:justify-end")}
          >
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
            {manageable ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("resetLabel", { name })}
                  title={t("reset")}
                  onClick={() => setMode("reset")}
                >
                  <KeyRound className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("transferLabel", { name })}
                  title={t("transfer")}
                  onClick={() => setMode("transfer")}
                >
                  <Crown className="size-4" />
                </Button>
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
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {mode === "rename" ? (
        <RenameForm person={person} self={isMe && !canManage} onDone={() => setMode("view")} />
      ) : null}
      {mode === "reset" ? (
        <ResetPinForm person={person} name={name} onDone={() => setMode("view")} />
      ) : null}
      {mode === "transfer" ? (
        <TransferForm person={person} name={name} onDone={() => setMode("view")} />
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
  const id = useId();
  const { run, error, pending } = usePeopleAction(onDone);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("id", String(person.id));
    run(() => (self ? renameMyselfAction(fd) : renamePersonAction(fd)));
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

/** A form that takes something from a person: what happens, then the owner's PIN. */
function ConfirmPanel({
  tone,
  warning,
  submit,
  pending,
  error,
  onSubmit,
  onCancel,
  children,
}: {
  tone: "loss" | "warn";
  warning: string;
  submit: string;
  pending: boolean;
  error: string | null;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const t = useTranslations("settings.people");
  return (
    <form
      onSubmit={onSubmit}
      className="space-y-3 rounded-card border p-3"
      style={{
        borderColor: `color-mix(in srgb, var(--${tone}) 30%, transparent)`,
        background: `color-mix(in srgb, var(--${tone}) 6%, transparent)`,
      }}
    >
      <p
        className={`flex items-start gap-2 text-subhead font-medium ${tone === "loss" ? "text-loss" : "text-warn"}`}
      >
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>{warning}</span>
      </p>
      {children}
      <PinInput name="pin" label={t("yourPin")} autoComplete="current-password" />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant={tone === "loss" ? "destructive" : "default"}
          disabled={pending}
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {submit}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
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

/** `fd` with the person's id, for one of the owner's actions on them. */
function withId(e: FormEvent<HTMLFormElement>, person: PeopleCardPerson): FormData {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  fd.set("id", String(person.id));
  return fd;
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
  const { run, error, pending } = usePeopleAction(onDone);
  return (
    <ConfirmPanel
      tone="loss"
      warning={t("removeWarning", { name })}
      submit={t("removeConfirm", { name })}
      pending={pending}
      error={error}
      onSubmit={(e) => {
        const fd = withId(e, person);
        run(() => removePersonAction(fd));
      }}
      onCancel={onDone}
    />
  );
}

/** A new PIN for someone who forgot theirs. They choose their own on the next unlock. */
function ResetPinForm({
  person,
  name,
  onDone,
}: {
  person: PeopleCardPerson;
  name: string;
  onDone: () => void;
}) {
  const t = useTranslations("settings.people");
  const { run, error, pending } = usePeopleAction(onDone);
  return (
    <ConfirmPanel
      tone="warn"
      warning={t("resetWarning", { name })}
      submit={t("resetConfirm")}
      pending={pending}
      error={error}
      onSubmit={(e) => {
        const fd = withId(e, person);
        run(() => resetPersonPinAction(fd));
      }}
      onCancel={onDone}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <PinInput name="newPin" label={t("newPinLabel", { name })} autoComplete="new-password" />
        <PinInput name="confirm" label={t("confirmPinLabel")} autoComplete="new-password" />
      </div>
    </ConfirmPanel>
  );
}

/** Make this member the owner; you become a member. */
function TransferForm({
  person,
  name,
  onDone,
}: {
  person: PeopleCardPerson;
  name: string;
  onDone: () => void;
}) {
  const t = useTranslations("settings.people");
  const { run, error, pending } = usePeopleAction(onDone);
  if (person.mustChangePin) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-stroke p-3">
        <p className="flex-1 text-subhead text-ink-2">{t("transferNeedsPin", { name })}</p>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    );
  }
  return (
    <ConfirmPanel
      tone="warn"
      warning={t("transferWarning", { name })}
      submit={t("transferConfirm", { name })}
      pending={pending}
      error={error}
      onSubmit={(e) => {
        const fd = withId(e, person);
        run(() => transferOwnershipAction(fd));
      }}
      onCancel={onDone}
    />
  );
}

function AddPersonForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("settings.people");
  const nameId = useId();
  const [language, setLanguage] = useState<"es" | "en">("es");
  const { run, error, pending } = usePeopleAction(onDone);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("language", language);
    run(() => createPersonAction(fd));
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
        <Input id={nameId} name="name" required autoFocus autoComplete="off" />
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
