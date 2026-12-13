"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { PinDots } from "@/components/pin/pin-dots";
import { PinPad } from "@/components/pin/pin-pad";
import { useDelayedCall } from "@/components/pin/use-delayed-call";
import { Button } from "@/components/ui/button";
import { guardPersonRequests } from "@/lib/auth/person-guard";
import { chooseOwnPinAction } from "@/lib/auth/security-actions";

const PIN_LENGTH = 4;

// Before hydration: this page's requests name the person it is for.
guardPersonRequests();

/** Two PIN pads: the new PIN, then the same again. */
export function ChoosePinForm({
  redirectTo,
  personId,
  name,
}: {
  redirectTo: string;
  /** Whose PIN this is: the action refuses it once someone else is signed in. */
  personId: number;
  name: string | null;
}) {
  const t = useTranslations("lock.choosePin");
  const [step, setStep] = useState<"set" | "confirm">("set");
  const [pin1, setPin1] = useState("");
  const [pin2, setPin2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const { schedule, cancel } = useDelayedCall();

  function restart(message: string | null) {
    cancel();
    setPin1("");
    setPin2("");
    setStep("set");
    setError(message);
  }

  function submit(finalPin: string) {
    const fd = new FormData();
    fd.set("newPin", finalPin);
    fd.set("confirmPin", finalPin);
    fd.set("profileId", String(personId));
    startTransition(async () => {
      const result = await chooseOwnPinAction(fd).catch(() => ({ ok: false, error: "failed" }));
      if (result.error === "notAuthenticated") {
        // The session ended, or another tab switched person: start over.
        window.location.assign("/lock");
        return;
      }
      if (!result.ok) {
        restart(result.error === "samePin" ? t("samePin") : t("failed"));
        return;
      }
      router.replace(redirectTo);
      router.refresh();
    });
  }

  function onDigit(digit: number) {
    if (isPending) return;
    setError(null);
    if (step === "set") {
      if (pin1.length >= PIN_LENGTH) return;
      const next = pin1 + digit;
      setPin1(next);
      if (next.length === PIN_LENGTH) schedule(() => setStep("confirm"), 200);
      return;
    }
    if (pin2.length >= PIN_LENGTH) return;
    const next = pin2 + digit;
    setPin2(next);
    if (next.length === PIN_LENGTH) {
      schedule(() => (next === pin1 ? submit(next) : restart(t("mismatch"))), 180);
    }
  }

  function onBackspace() {
    if (isPending) return;
    cancel();
    setError(null);
    if (step === "set") setPin1((p) => p.slice(0, -1));
    else setPin2((p) => p.slice(0, -1));
  }

  const pin = step === "set" ? pin1 : pin2;
  return (
    // Whom this page is for (see `@/lib/auth/person-guard`).
    <div className="space-y-4" data-fc-person={personId}>
      <header className="space-y-1">
        <h1 className="text-title font-semibold leading-tight tracking-tight">
          {step === "set" ? t("title") : t("confirmTitle")}
        </h1>
        <p className="text-callout text-ink-2">
          {step === "set"
            ? name
              ? t("subtitleNamed", { name })
              : t("subtitle")
            : t("confirmSubtitle")}
        </p>
      </header>
      <PinDots filled={pin.length} length={PIN_LENGTH} error={!!error} />
      <div className="h-5 text-center text-subhead text-loss" role="alert">
        {error ?? " "}
      </div>
      <PinPad onKey={onDigit} onDelete={onBackspace} disabled={isPending} />
      {step === "confirm" ? (
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-center"
          disabled={isPending}
          onClick={() => restart(null)}
        >
          <ArrowLeft className="h-4 w-4" />
          {t("back")}
        </Button>
      ) : null}
    </div>
  );
}
