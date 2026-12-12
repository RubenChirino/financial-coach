"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useState, useTransition } from "react";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { Goal } from "@/db/schema";
import { parseCents } from "@/lib/format/parse-cents";
import { type CreateGoalInput, createGoalAction, updateGoalAction } from "@/lib/goals/actions";
import { toInputNumber } from "@/lib/investments/input";

const EMOJIS = ["🎯", "🏠", "✈️", "🚗", "💍", "📚", "🎓", "🏖️", "💰", "🎸", "🐶", "🌱"];

type FieldError = "missingTitle" | "invalidTarget" | "invalidSaved" | "invalidDeadline";

/** The form's fields as an action input, or the first thing that's wrong. */
function readForm(
  fd: FormData,
): { input: Omit<CreateGoalInput, "currency"> } | { error: FieldError } {
  const text = (name: string) => String(fd.get(name) ?? "").trim();
  // Strict: "1,500" or "1.500" is refused, not read as 1.50 or 1.5, since
  // this form saves without showing back the amount it understood.
  const title = text("title");
  const targetCents = parseCents(text("target"));
  const savedCents = text("saved") === "" ? 0 : parseCents(text("saved"));
  if (!title) return { error: "missingTitle" };
  if (!targetCents) return { error: "invalidTarget" };
  if (savedCents === null) return { error: "invalidSaved" };
  const deadline = text("deadline");
  return {
    input: {
      title,
      emoji: text("emoji"),
      targetCents,
      savedCents,
      deadline: deadline ? Date.parse(deadline) : null,
      notes: text("notes") || null,
    },
  };
}

/** Adds a goal or changes one, in a sheet. */
export function GoalForm({
  goal,
  currency,
  intlLocale,
  onClose,
}: {
  goal: Goal | null;
  /** What the amounts are in: the goal's own currency, or the home one for a new goal. */
  currency: string;
  intlLocale: string;
  /** Once the sheet has slid out, so the parent can unmount it. */
  onClose: () => void;
}) {
  const t = useTranslations("goals");
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<FieldError | "failed" | null>(null);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    // A half-typed date reads as "", which would save as no deadline at all.
    const deadline = form.elements.namedItem("deadline");
    const read =
      deadline instanceof HTMLInputElement && deadline.validity.badInput
        ? ({ error: "invalidDeadline" } as const)
        : readForm(new FormData(form));
    if ("error" in read) {
      setError(read.error);
      const field = {
        missingTitle: "title",
        invalidTarget: "target",
        invalidSaved: "saved",
        invalidDeadline: "deadline",
      };
      form.querySelector<HTMLElement>(`[name="${field[read.error]}"]`)?.focus();
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await (goal
        ? updateGoalAction({ ...read.input, id: goal.id })
        : createGoalAction({ ...read.input, currency })
      ).catch(() => ({ ok: false }));
      if (!res.ok) {
        setError("failed");
        return;
      }
      toast.success({ title: t(goal ? "updated" : "created"), description: read.input.title });
      router.refresh();
      setOpen(false);
    });
  }

  const id = goal ? `goal-${goal.id}` : "goal-new";
  const emojis = goal && !EMOJIS.includes(goal.emoji) ? [goal.emoji, ...EMOJIS] : EMOJIS;
  const amount = (cents: number | undefined) =>
    cents ? toInputNumber(cents / 100, 2, intlLocale) : "";
  const invalid = (field: FieldError) =>
    error === field ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent locked={pending} onCloseAutoFocus={onClose}>
        <SheetHeader>
          <SheetTitle>{goal ? t("editGoal") : t("newGoal")}</SheetTitle>
          <SheetDescription>{t("form.hint")}</SheetDescription>
        </SheetHeader>
        <form
          onSubmit={onSubmit}
          // Edited: what was wrong may be right now, and is checked again on save.
          onChange={() => setError(null)}
          noValidate
          className="flex flex-1 flex-col gap-4"
        >
          <Field id={`${id}-title`} label={t("form.titleLabel")}>
            <Input
              id={`${id}-title`}
              name="title"
              autoComplete="off"
              defaultValue={goal?.title ?? ""}
              placeholder={t("form.titlePlaceholder")}
              {...invalid("missingTitle")}
            />
          </Field>

          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-1.5 p-0 text-subhead font-medium text-ink-2">
              {t("form.emojiLabel")}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {emojis.map((emoji, i) => (
                <label
                  key={emoji}
                  className="relative flex size-11 cursor-pointer items-center justify-center rounded-control bg-glass-2 text-title transition-colors hover:bg-glass-3 has-checked:bg-brand-soft has-checked:ring-2 has-checked:ring-brand has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand"
                >
                  <input
                    type="radio"
                    name="emoji"
                    value={emoji}
                    defaultChecked={goal ? goal.emoji === emoji : i === 0}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                  {emoji}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-2 items-end gap-3">
            <Field id={`${id}-target`} label={`${t("form.targetLabel")} (${currency})`}>
              <Input
                id={`${id}-target`}
                name="target"
                inputMode="decimal"
                autoComplete="off"
                defaultValue={amount(goal?.targetCents)}
                placeholder="0"
                className="sensitive-input tnum"
                {...invalid("invalidTarget")}
              />
            </Field>
            <Field id={`${id}-saved`} label={`${t("form.savedLabel")} (${currency})`}>
              <Input
                id={`${id}-saved`}
                name="saved"
                inputMode="decimal"
                autoComplete="off"
                defaultValue={amount(goal?.savedCents)}
                placeholder="0"
                className="sensitive-input tnum"
                {...invalid("invalidSaved")}
              />
            </Field>
          </div>

          <Field id={`${id}-deadline`} label={t("form.deadlineLabel")}>
            <Input
              id={`${id}-deadline`}
              name="deadline"
              type="date"
              defaultValue={goal?.deadline?.toISOString().slice(0, 10) ?? ""}
              {...invalid("invalidDeadline")}
            />
          </Field>

          <Field id={`${id}-notes`} label={t("form.notesLabel")}>
            <textarea
              id={`${id}-notes`}
              name="notes"
              rows={3}
              defaultValue={goal?.notes ?? ""}
              placeholder={t("form.notesPlaceholder")}
              className="block w-full resize-none rounded-control border border-stroke bg-nest px-3.5 py-2.5 text-base text-ink-1 placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 md:text-callout"
            />
          </Field>

          {error ? (
            <p
              id={`${id}-error`}
              role="alert"
              className="m-0 rounded-control bg-loss-soft px-3.5 py-2.5 text-subhead text-ink-1"
            >
              {error === "failed" ? t("errorGeneric") : t(`form.${error}`)}
            </p>
          ) : null}

          <SheetFooter>
            <Button type="button" variant="glass" onClick={() => setOpen(false)} disabled={pending}>
              {t("form.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              {t("form.save")}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
