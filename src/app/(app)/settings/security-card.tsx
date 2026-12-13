"use client";

import { AlertTriangle, Check, KeyRound, Loader2, Trash2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import {
  changePinAction,
  deleteAllDataAction,
  deleteMyProfileAction,
} from "@/lib/auth/security-actions";

interface SecurityLabels {
  changePinTitle: string;
  changePinDescription: string;
  currentPinLabel: string;
  newPinLabel: string;
  confirmPinLabel: string;
  changePinSubmit: string;
  changePinSuccess: string;
  dangerZone: string;
  deleteAllTitle: string;
  deleteAllDescription: string;
  deleteAllConfirm: string;
  deleteAllPinLabel: string;
  deleteAllCancel: string;
  deleteAllSubmit: string;
  deleteAllWarning: string;
  deleteSelfTitle: string;
  deleteSelfDescription: string;
  deleteSelfWarning: string;
  deleteSelfSubmit: string;
  error: {
    invalidPin: string;
    invalidNewPin: string;
    mismatch: string;
    samePin: string;
    wrongPin: string;
    notAuthenticated: string;
    lockedOut: string;
    ownerOnly: string;
    transferOwnershipFirst: string;
    generic: string;
  };
}

/**
 * `deleteMode`: "wipe" erases the whole install (the owner, or a hosted
 * account); "self" deletes only this person's profile (a member).
 */
export function SecurityCard({
  personId,
  labels,
  deleteMode = "wipe",
}: {
  /** Whose PIN and data these forms are about; the actions refuse anyone else's session. */
  personId: number;
  labels: SecurityLabels;
  deleteMode?: "wipe" | "self";
}) {
  return (
    <div className="space-y-6">
      <ChangePinForm personId={personId} labels={labels} />
      <DangerZone personId={personId} labels={labels} mode={deleteMode} />
    </div>
  );
}

function ChangePinForm({ personId, labels }: { personId: number; labels: SecurityLabels }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState(false);

  useEffect(() => {
    if (!showSaved) return;
    const id = setTimeout(() => setShowSaved(false), 3000);
    return () => clearTimeout(id);
  }, [showSaved]);

  function mapError(key: string | undefined): string {
    if (!key) return labels.error.generic;
    const m = labels.error as unknown as Record<string, string>;
    return m[key] ?? labels.error.generic;
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set("profileId", String(personId));
    startTransition(async () => {
      const result = await changePinAction(fd);
      if (result.ok) {
        form.reset();
        setShowSaved(true);
      } else {
        setError(mapError(result.error));
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-brand-soft text-brand">
          <KeyRound className="size-4" strokeWidth={2} />
        </div>
        <div>
          <div className="text-headline">{labels.changePinTitle}</div>
          <div className="text-caption text-ink-3">{labels.changePinDescription}</div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <PinField
          name="currentPin"
          label={labels.currentPinLabel}
          autoComplete="current-password"
        />
        <PinField name="newPin" label={labels.newPinLabel} autoComplete="new-password" />
        <PinField name="confirmPin" label={labels.confirmPinLabel} autoComplete="new-password" />
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center gap-1.5 rounded-control bg-brand px-4 py-2 text-subhead font-semibold text-brand-ink hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {labels.changePinSubmit}
        </button>
        {showSaved ? (
          <span
            className="inline-flex items-center gap-1 text-subhead font-medium"
            style={{ color: "var(--gain)" }}
          >
            <Check className="h-3.5 w-3.5" />
            {labels.changePinSuccess}
          </span>
        ) : null}
        {error ? (
          <span className="text-subhead font-medium" style={{ color: "var(--loss)" }}>
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function PinField({
  name,
  label,
  autoComplete,
}: {
  name: string;
  label: string;
  autoComplete: string;
}) {
  return (
    <label className="flex flex-col justify-end gap-1.5">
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

function DangerZone({
  personId,
  labels,
  mode,
}: {
  personId: number;
  labels: SecurityLabels;
  mode: "wipe" | "self";
}) {
  const self = mode === "self";
  const text = {
    title: self ? labels.deleteSelfTitle : labels.deleteAllTitle,
    description: self ? labels.deleteSelfDescription : labels.deleteAllDescription,
    warning: self ? labels.deleteSelfWarning : labels.deleteAllWarning,
    submit: self ? labels.deleteSelfSubmit : labels.deleteAllSubmit,
  };
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function mapError(key: string | undefined): string {
    if (!key) return labels.error.generic;
    const m = labels.error as unknown as Record<string, string>;
    return m[key] ?? labels.error.generic;
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    fd.set("profileId", String(personId));
    startTransition(async () => {
      const result = self ? await deleteMyProfileAction(fd) : await deleteAllDataAction(fd);
      // Successful delete redirects; we only get here on error.
      if (result && !result.ok) setError(mapError(result.error));
    });
  }

  return (
    <div
      className="rounded-card border p-4"
      style={{
        borderColor: "color-mix(in srgb, var(--loss) 30%, transparent)",
        background: "color-mix(in srgb, var(--loss) 6%, transparent)",
      }}
    >
      <div className="flex items-center gap-2.5">
        <div
          className="flex h-9 w-9 items-center justify-center rounded-[10px]"
          style={{
            background: "color-mix(in srgb, var(--loss) 15%, transparent)",
            color: "var(--loss)",
          }}
        >
          <Trash2 className="size-4" strokeWidth={2} />
        </div>
        <div>
          <div className="text-headline" style={{ color: "var(--loss)" }}>
            {labels.dangerZone}
          </div>
          <div
            className="text-caption"
            style={{ color: "color-mix(in srgb, var(--loss) 80%, var(--ink-2))" }}
          >
            {text.description}
          </div>
        </div>
      </div>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 rounded-control border px-3 py-1.5 text-subhead font-semibold transition-colors hover:opacity-90"
          style={{
            borderColor: "color-mix(in srgb, var(--loss) 40%, transparent)",
            background: "transparent",
            color: "var(--loss)",
          }}
        >
          {text.title}
        </button>
      ) : (
        <form onSubmit={onSubmit} className="mt-4 space-y-3">
          <p
            className="flex items-start gap-2 text-subhead font-medium"
            style={{ color: "var(--loss)" }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{text.warning}</span>
          </p>
          <div className="max-w-[200px]">
            <PinField name="pin" label={labels.deleteAllPinLabel} autoComplete="off" />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-control bg-loss px-4 py-2 text-subhead font-semibold text-brand-ink hover:bg-loss/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {text.submit}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              disabled={isPending}
              className="rounded-control px-4 py-2 text-subhead font-semibold text-ink-2 hover:bg-nest"
            >
              {labels.deleteAllCancel}
            </button>
            {error ? (
              <span className="text-subhead font-medium" style={{ color: "var(--loss)" }}>
                {error}
              </span>
            ) : null}
          </div>
        </form>
      )}
    </div>
  );
}
