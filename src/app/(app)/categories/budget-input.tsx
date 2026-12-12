"use client";

import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { Money } from "@/components/money/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setCategoryBudgetAction } from "@/lib/categories/actions";
import { parseCents, toInputNumber } from "@/lib/investments/input";
import { cn } from "@/lib/utils";

/**
 * A category's monthly budget. Takes "42.50" or "42,50" and saves on Enter or
 * when leaving the field; empty removes the budget. Leaving it as it was saves
 * nothing, so a budget set in another currency stays in it until changed. One
 * that can't be converted leaves the field empty, so it has a button to go.
 */
export function BudgetInput({
  categoryId,
  budgetCents,
  setIn,
  currency,
  intlLocale,
}: {
  categoryId: number;
  /** In `currency`; null without a budget, or when it can't be converted. */
  budgetCents: number | null;
  /** The budget as typed, when that was in another currency. */
  setIn: { cents: number; currency: string } | null;
  currency: string;
  intlLocale: string;
}) {
  const t = useTranslations("categories");
  const id = `budget-${categoryId}`;
  const [value, setValue] = useState(
    budgetCents ? toInputNumber(budgetCents / 100, 2, intlLocale) : "",
  );
  // The last value sent, so the same one isn't sent twice; undefined after a
  // failure. Each save is numbered: only the latest one's answer is shown.
  const sent = useRef<number | null | undefined>(budgetCents || null);
  const latest = useRef(0);
  // Typing since a save was sent: its answer is about a value no longer shown,
  // unless the field went back to it. `shown` is what the field holds now.
  const edits = useRef(0);
  const shown = useRef(value);
  const [state, setState] = useState<"idle" | "saved" | "invalid" | "failed">("idle");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (state !== "saved") return;
    const timer = setTimeout(() => setState("idle"), 2_000);
    return () => clearTimeout(timer);
  }, [state]);

  function commit() {
    const cents = centsOf(value);
    if (cents === undefined) return setState("invalid");
    if (cents === sent.current) return setState("idle");
    save(cents);
  }

  function save(cents: number | null) {
    sent.current = cents;
    const request = ++latest.current;
    const edit = edits.current;
    startTransition(async () => {
      const ok = await setCategoryBudgetAction(categoryId, cents, currency).then(
        (r) => r.ok,
        () => false,
      );
      // An older answer says nothing about what the field holds now, even
      // when it was for the same amount.
      if (latest.current !== request) return;
      // Still retryable after a failure, whatever the field holds now.
      if (!ok) sent.current = undefined;
      if (edits.current !== edit && centsOf(shown.current) !== cents) return;
      setState(ok ? "saved" : "failed");
    });
  }

  const unconverted = setIn !== null && !budgetCents;
  const error = state === "invalid" || state === "failed";
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {t("budget")} ({currency})
      </Label>
      <div className="relative">
        <Input
          id={id}
          value={value}
          onChange={(e) => {
            edits.current++;
            shown.current = e.currentTarget.value;
            setValue(e.currentTarget.value);
            setState("idle");
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder={t("noBudget")}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={error || undefined}
          aria-describedby={`${id}-hint`}
          className="sensitive-input pr-10 tnum"
        />
        <span aria-hidden className="absolute inset-y-0 right-3.5 flex items-center">
          {pending ? <Loader2 className="size-4 animate-spin text-ink-3" /> : null}
          {state === "saved" ? <Check className="size-4 text-gain" /> : null}
        </span>
      </div>
      <p
        id={`${id}-hint`}
        aria-live="polite"
        className={cn("text-caption", error ? "text-loss" : "text-ink-3")}
      >
        {state === "invalid"
          ? t("budgetInvalid")
          : state === "failed"
            ? t("budgetFailed")
            : state === "saved"
              ? t("budgetSaved")
              : setIn
                ? t.rich("budgetSetIn", {
                    amount: () => (
                      <Money
                        cents={setIn.cents}
                        currency={setIn.currency}
                        intlLocale={intlLocale}
                        convert={false}
                      />
                    ),
                    currency,
                  })
                : t("budgetHint")}
      </p>
      {unconverted ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={pending}
          onClick={() => save(null)}
        >
          {t("budgetRemove")}
        </Button>
      ) : null}
    </div>
  );
}

/** The budget a field's text stands for: null for none (empty or zero), undefined if unreadable. */
function centsOf(text: string): number | null | undefined {
  const typed = text.trim() === "" ? null : parseCents(text);
  if (typed === undefined) return undefined;
  return typed || null;
}
