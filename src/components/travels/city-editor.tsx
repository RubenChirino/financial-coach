"use client";

import { Loader2, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type CityActionResult, guessCityAction, setCityAction } from "@/lib/travels/actions";

type Note = "saved" | "aiSourceNote" | "guessEmpty" | "consentNote" | "cityError" | "guessError";

const failed = (): CityActionResult => ({ ok: false });

/**
 * The trip's city, typed by the user or guessed by the AI from the merchants.
 * What the user types always wins over a guess.
 */
export function CityEditor({
  tripKey,
  initialCity,
  initialSource,
  aiAvailable,
}: {
  tripKey: string;
  initialCity: string | null;
  initialSource: "ai" | "user" | null;
  /** False when a cloud LLM is configured but consent hasn't been granted. */
  aiAvailable: boolean;
}) {
  const t = useTranslations("travels");
  const tCommon = useTranslations("common");
  const [city, setCity] = useState(initialCity ?? "");
  const [note, setNote] = useState<Note | null>(initialSource === "ai" ? "aiSourceNote" : null);
  const [saving, startSave] = useTransition();
  const [guessing, startGuess] = useTransition();
  const busy = saving || guessing;
  // What was typed while an answer was on its way wins over that answer.
  const edits = useRef(0);

  function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = city.trim();
    if (!trimmed) return;
    const edit = edits.current;
    startSave(async () => {
      const res = await setCityAction(tripKey, trimmed).catch(failed);
      if (edits.current !== edit) return;
      setNote(res.ok ? "saved" : "cityError");
    });
  }

  function guess() {
    const edit = edits.current;
    startGuess(async () => {
      const res = await guessCityAction(tripKey).catch(failed);
      if (edits.current !== edit) return;
      if (!res.ok) {
        setNote(res.error === "cloudConsentRequired" ? "consentNote" : "guessError");
        return;
      }
      if (res.city) setCity(res.city);
      setNote(res.city ? "aiSourceNote" : "guessEmpty");
    });
  }

  return (
    <form onSubmit={save} className="space-y-1.5">
      <Label htmlFor="trip-city">{t("city")}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="trip-city"
          value={city}
          onChange={(e) => {
            edits.current++;
            setCity(e.currentTarget.value);
            setNote(null);
          }}
          placeholder={t("cityPlaceholder")}
          autoComplete="off"
          maxLength={60}
          aria-describedby="trip-city-note"
          className="min-w-40 flex-1"
        />
        <Button type="submit" variant="glass" disabled={busy || !city.trim()}>
          {saving ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {tCommon("save")}
        </Button>
      </div>
      {aiAvailable ? (
        <Button type="button" size="sm" variant="ghost" onClick={guess} disabled={busy}>
          {guessing ? <Loader2 aria-hidden className="animate-spin" /> : <Sparkles aria-hidden />}
          {guessing ? t("guessing") : t("guessCity")}
        </Button>
      ) : null}
      {/* Never hidden while empty: a live region that appears with its text
          may not be announced. */}
      <p id="trip-city-note" role="status" className="m-0 text-subhead text-ink-2">
        {note ? t(note) : null}
      </p>
    </form>
  );
}
