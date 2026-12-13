"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { PinDots } from "@/components/pin/pin-dots";
import { PinPad } from "@/components/pin/pin-pad";
import { useDelayedCall } from "@/components/pin/use-delayed-call";
import { Button } from "@/components/ui/button";
import { unlockWithPinAction } from "@/lib/auth/actions";
import { announcePerson } from "@/lib/auth/person-channel";

const PIN_LENGTH = 4;
const MAX_TRIES = 5;

interface LockFormProps {
  redirectTo: string;
  /** The person unlocking, when the install has several (see `PeoplePicker`). */
  profileId?: number;
  /** True from the last digit until the PIN is refused: an unlock is on its way. */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * PIN unlock with on-screen pad.
 *
 * Behavior:
 *   - Auto-submits the moment the 4th digit lands.
 *   - On wrong PIN: shakes the dots (400ms), clears input, decrements a
 *     tries counter. After MAX_TRIES consecutive failures the pad is
 *     disabled until the user closes/reopens the app (server-side
 *     rate-limiting is the real defense; this is UX guard-rail only).
 *   - Biometric button is a placeholder — on web there's no platform API we
 *     want to lean on yet; it submits via the existing PIN path only when
 *     wired to a native shell.
 */
export function LockForm({ redirectTo, profileId, onBusyChange }: LockFormProps) {
  const t = useTranslations("lock");
  const tPin = useTranslations("onboarding.pin");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const { schedule, cancel } = useDelayedCall();

  const lockedOut = tries >= MAX_TRIES;
  // After a success the digits stay, so this holds until the page changes.
  const busy = isPending || pin.length === PIN_LENGTH;
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  function submit(finalPin: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("pin", finalPin);
      if (profileId !== undefined) fd.set("profileId", String(profileId));
      const result = await unlockWithPinAction(fd);
      if (!result.ok) {
        const nextTries = tries + 1;
        setTries(nextTries);
        const remaining = MAX_TRIES - nextTries;
        setError(
          remaining <= 0
            ? t("lockedOut")
            : remaining <= 2
              ? t("triesLeft", { count: remaining })
              : t("wrongPin"),
        );
        setPin("");
        return;
      }
      // Also without a choice of people: other tabs may show someone who was removed.
      if (result.personId !== undefined) announcePerson(result.personId);
      // The owner chose this PIN: pick your own before going in.
      router.replace(
        result.mustChangePin
          ? `/lock/choose-pin?from=${encodeURIComponent(redirectTo)}`
          : redirectTo,
      );
      router.refresh();
    });
  }

  function onDigit(digit: number) {
    if (lockedOut || isPending) return;
    setError(null);
    if (pin.length >= PIN_LENGTH) return;
    const next = pin + digit;
    setPin(next);
    if (next.length === PIN_LENGTH) {
      schedule(() => submit(next), 180);
    }
  }

  function onBackspace() {
    if (lockedOut || isPending) return;
    cancel();
    setError(null);
    setPin((p) => p.slice(0, -1));
  }

  return (
    <div className="space-y-4">
      <PinDots filled={pin.length} error={!!error} />
      <div className="h-5 text-center text-subhead text-loss">{error ?? " "}</div>

      <PinPad
        onKey={onDigit}
        onDelete={onBackspace}
        biometricLabel={tPin("biometric")}
        disabled={lockedOut || isPending}
      />

      {lockedOut ? (
        <Button
          type="button"
          className="w-full justify-center mt-4"
          size="lg"
          onClick={() => {
            setTries(0);
            setError(null);
          }}
          variant="outline"
        >
          {t("unlock")}
        </Button>
      ) : null}
    </div>
  );
}
