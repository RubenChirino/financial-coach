"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { AuthFrame } from "@/components/brand/auth-frame";
import { PinDots } from "@/components/pin/pin-dots";
import { PinPad } from "@/components/pin/pin-pad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setupPinAction } from "@/lib/auth/actions";
import { normalizePersonName, PERSON_NAME_MAX } from "@/lib/auth/person-name";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";

interface Dict {
  app: { name: string; tagline: string };
  welcome: { title: string; subtitle: string };
  language: { title: string; subtitle: string; spanish: string; english: string };
  languageCaption: string;
  name: {
    title: string;
    subtitle: string;
    label: string;
    placeholder: string;
    errors: Record<string, string>;
  };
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

type Step = "lang" | "name" | "pinSet" | "pinConfirm" | "done";
const NAME_ERRORS = new Set(["nameRequired", "nameTooLong", "nameInvalid"]);
const PIN_LENGTH = 4;

export function OnboardingFlow({ dict, initialLocale }: { dict: Dict; initialLocale: Locale }) {
  const [step, setStep] = useState<Step>("lang");
  const [language, setLanguage] = useState<Locale>(initialLocale);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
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
    fd.set("name", name);
    startTransition(async () => {
      const result = await setupPinAction(fd);
      if (!result.ok && NAME_ERRORS.has(result.error ?? "")) {
        setPin1("");
        setPin2("");
        setNameError(dict.name.errors[result.error ?? ""] ?? null);
        setStep("name");
        return;
      }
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
            onNext={() => setStep("name")}
          />
        )}

        {step === "name" && (
          <NameScreen
            dict={dict}
            value={name}
            error={nameError}
            onChange={(v) => {
              setName(v);
              setNameError(null);
            }}
            onNext={() => {
              // Measured as the server measures it, so combining accents count once.
              const normalized = normalizePersonName(name);
              if (!normalized) return setNameError(dict.name.errors.nameRequired ?? null);
              if (normalized.length > PERSON_NAME_MAX) {
                return setNameError(dict.name.errors.nameTooLong ?? null);
              }
              setStep("pinSet");
            }}
            onBack={() => setStep("lang")}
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
            onBack={() => setStep("name")}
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
  const order: Step[] = ["lang", "name", "pinSet", "pinConfirm"];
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

/** Your name: it is how you appear on the lock screen once others join. */
function NameScreen({
  dict,
  value,
  error,
  onChange,
  onNext,
  onBack,
}: {
  dict: Dict;
  value: string;
  error: string | null;
  onChange: (v: string) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const id = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <h1 className="text-title font-semibold leading-tight tracking-tight">{dict.name.title}</h1>
      <p className="text-callout text-ink-2">{dict.name.subtitle}</p>
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-caption font-medium text-ink-2">
          {dict.name.label}
        </label>
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={dict.name.placeholder}
          autoComplete="given-name"
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          autoFocus
        />
        <p id={`${id}-error`} className="min-h-5 text-subhead text-loss" role="alert">
          {error ?? ""}
        </p>
      </div>
      <Button type="submit" size="lg" className="w-full justify-center">
        {dict.common.continue}
        <ArrowRight className="h-4 w-4" />
      </Button>
      <Button type="button" variant="ghost" onClick={onBack} className="w-full justify-center">
        <ArrowLeft className="h-4 w-4" />
        {dict.common.back}
      </Button>
    </form>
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
