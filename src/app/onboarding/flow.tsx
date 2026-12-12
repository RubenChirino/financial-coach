"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AuthFrame } from "@/components/brand/auth-frame";
import { PinDots } from "@/components/pin/pin-dots";
import { PinPad } from "@/components/pin/pin-pad";
import { Button } from "@/components/ui/button";
import { setupPinAction } from "@/lib/auth/actions";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";

interface Dict {
  app: { name: string; tagline: string };
  welcome: { title: string; subtitle: string };
  language: { title: string; subtitle: string; spanish: string; english: string };
  languageCaption: string;
  pin: {
    setTitle: string;
    setSubtitle: string;
    confirmTitle: string;
    confirmSubtitle: string;
    mismatch: string;
  };
  done: { title: string; subtitle: string; goDashboard: string };
  common: { continue: string; back: string };
}

type Step = "lang" | "pinSet" | "pinConfirm" | "done";
const PIN_LENGTH = 4;

export function OnboardingFlow({ dict, initialLocale }: { dict: Dict; initialLocale: Locale }) {
  const [step, setStep] = useState<Step>("lang");
  const [language, setLanguage] = useState<Locale>(initialLocale);
  const [pin1, setPin1] = useState("");
  const [pin2, setPin2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function finishPin(finalPin: string) {
    const fd = new FormData();
    fd.set("pin", finalPin);
    fd.set("confirm", finalPin);
    fd.set("language", language);
    startTransition(async () => {
      const result = await setupPinAction(fd);
      if (!result.ok) {
        setError(result.error ?? "error");
        // Reset both PINs so the user starts fresh.
        setPin1("");
        setPin2("");
        setStep("pinSet");
        return;
      }
      setError(null);
      setStep("done");
    });
  }

  function onDigit(digit: number, which: "set" | "confirm") {
    setError(null);
    if (which === "set") {
      if (pin1.length >= PIN_LENGTH) return;
      const next = pin1 + digit;
      setPin1(next);
      if (next.length === PIN_LENGTH) {
        // Auto-advance to the confirm step.
        setTimeout(() => {
          setPin2("");
          setStep("pinConfirm");
        }, 200);
      }
    } else {
      if (pin2.length >= PIN_LENGTH) return;
      const next = pin2 + digit;
      setPin2(next);
      if (next.length === PIN_LENGTH) {
        setTimeout(() => {
          if (next === pin1) {
            finishPin(next);
          } else {
            setError(dict.pin.mismatch);
            setPin2("");
          }
        }, 180);
      }
    }
  }

  function onBackspace(which: "set" | "confirm") {
    setError(null);
    if (which === "set") setPin1(pin1.slice(0, -1));
    else setPin2(pin2.slice(0, -1));
  }

  return (
    <AuthFrame name={dict.app.name} tagline={dict.app.tagline}>
      <div>
        <Steps step={step} />

        {step === "lang" && (
          <LanguageScreen
            dict={dict}
            value={language}
            onChange={setLanguage}
            onNext={() => setStep("pinSet")}
          />
        )}

        {step === "pinSet" && (
          <PinStep
            title={dict.pin.setTitle}
            subtitle={dict.pin.setSubtitle}
            pin={pin1}
            length={PIN_LENGTH}
            error={null}
            disabled={isPending}
            onDigit={(d) => onDigit(d, "set")}
            onBackspace={() => onBackspace("set")}
            onBack={() => setStep("lang")}
            backLabel={dict.common.back}
          />
        )}

        {step === "pinConfirm" && (
          <PinStep
            title={dict.pin.confirmTitle}
            subtitle={dict.pin.confirmSubtitle}
            pin={pin2}
            length={PIN_LENGTH}
            error={error}
            disabled={isPending}
            onDigit={(d) => onDigit(d, "confirm")}
            onBackspace={() => onBackspace("confirm")}
            onBack={() => {
              setPin1("");
              setPin2("");
              setError(null);
              setStep("pinSet");
            }}
            backLabel={dict.common.back}
          />
        )}

        {step === "done" && <Done dict={dict} onGo={() => router.replace("/")} />}
      </div>
    </AuthFrame>
  );
}

function Steps({ step }: { step: Step }) {
  const order: Step[] = ["lang", "pinSet", "pinConfirm"];
  // `done` is a terminal state outside the stepper — treat it like all-filled.
  const idx = step === "done" ? order.length : order.indexOf(step);
  return (
    <div className="mb-6 flex items-center gap-1.5">
      {order.map((s, i) => (
        <span
          key={s}
          className={cn(
            "h-1 flex-1 rounded-full transition-all",
            i < idx ? "bg-brand" : i === idx ? "bg-brand" : "bg-brand-soft",
          )}
        />
      ))}
    </div>
  );
}

function LanguageScreen({
  dict,
  value,
  onChange,
  onNext,
}: {
  dict: Dict;
  value: Locale;
  onChange: (l: Locale) => void;
  onNext: () => void;
}) {
  const options: { code: Locale; flag: string; title: string; sub: string }[] = [
    {
      code: "en",
      flag: "🇬🇧",
      title: dict.language.english,
      sub: "United Kingdom / United States",
    },
    {
      code: "es",
      flag: "🇪🇸",
      title: dict.language.spanish,
      sub: "España / Latinoamérica",
    },
  ];

  return (
    <div className="space-y-3">
      <h1 className="text-title font-semibold leading-tight tracking-tight">
        {dict.welcome.title}
      </h1>
      <p className="text-callout text-ink-2">{dict.welcome.subtitle}</p>

      <div className="pt-1 space-y-2">
        {options.map((o) => (
          <button
            key={o.code}
            type="button"
            onClick={() => onChange(o.code)}
            aria-pressed={value === o.code}
            className={cn(
              "flex w-full items-center gap-3 rounded-card border p-3 text-left transition-colors",
              value === o.code
                ? "border-brand bg-brand-soft"
                : "border-stroke hover:border-brand/40",
            )}
          >
            <span className="text-2xl leading-none" aria-hidden>
              {o.flag}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-headline">{o.title}</span>
              <span className="block text-caption text-ink-3 truncate">{o.sub}</span>
            </span>
            <span
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full border transition-colors",
                value === o.code ? "border-brand bg-brand text-brand-ink" : "border-stroke",
              )}
              aria-hidden
            >
              {value === o.code ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
            </span>
          </button>
        ))}
      </div>

      <Button onClick={onNext} size="lg" className="w-full justify-center">
        {dict.common.continue}
        <ArrowRight className="h-4 w-4" />
      </Button>

      <p className="pt-3 text-center text-caption text-ink-3">{dict.languageCaption}</p>
    </div>
  );
}

function PinStep({
  title,
  subtitle,
  pin,
  length,
  error,
  disabled,
  onDigit,
  onBackspace,
  onBack,
  backLabel,
}: {
  title: string;
  subtitle: string;
  pin: string;
  length: number;
  error: string | null;
  disabled?: boolean;
  onDigit: (d: number) => void;
  onBackspace: () => void;
  onBack: () => void;
  backLabel: string;
}) {
  return (
    <div className="space-y-4">
      <h1 className="text-title font-semibold leading-tight tracking-tight">{title}</h1>
      <p className="text-callout text-ink-2">{subtitle}</p>

      <PinDots filled={pin.length} length={length} error={!!error} />
      <div className="h-5 text-center text-subhead text-loss">{error ?? " "}</div>

      <PinPad onKey={onDigit} onDelete={onBackspace} disabled={disabled} />

      <Button
        type="button"
        variant="ghost"
        onClick={onBack}
        className="w-full justify-center mt-2"
        disabled={disabled}
      >
        <ArrowLeft className="h-4 w-4" />
        {backLabel}
      </Button>
    </div>
  );
}

function Done({ dict, onGo }: { dict: Dict; onGo: () => void }) {
  return (
    <div className="space-y-5 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-soft text-brand">
        <Check className="h-7 w-7" strokeWidth={2.5} />
      </div>
      <div className="space-y-1.5">
        <h2 className="text-title font-semibold tracking-tight">{dict.done.title}</h2>
        <p className="text-subhead text-ink-2">{dict.done.subtitle}</p>
      </div>
      <Button onClick={onGo} size="lg" className="w-full justify-center">
        {dict.done.goDashboard}
        <ArrowRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
