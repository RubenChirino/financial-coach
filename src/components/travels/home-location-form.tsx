"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { setHomeLocationAction } from "@/lib/travels/actions";

/**
 * The user's home city and country. Used in Settings and the first time they
 * open Travels, filled in with what their transactions suggest.
 */
export function HomeLocationForm({
  initialCity,
  initialCountry,
  countryOptions,
  saveLabel,
}: {
  initialCity: string | null;
  initialCountry: string | null;
  countryOptions: { code: string; name: string }[];
  /** Override the button text (e.g. "Confirm" the first time). */
  saveLabel?: string;
}) {
  const t = useTranslations("travels");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const [city, setCity] = useState(initialCity ?? "");
  const [country, setCountry] = useState(initialCountry ?? countryOptions[0]?.code ?? "ES");
  const [note, setNote] = useState<"saved" | "homeError" | "guestNudge" | null>(null);
  const [pending, startTransition] = useTransition();
  // A change made while saving: "Saved" would be about the old values.
  const edits = useRef(0);
  const edited = () => {
    edits.current++;
    setNote(null);
  };

  function save(e: React.FormEvent) {
    e.preventDefault();
    const edit = edits.current;
    startTransition(async () => {
      const res = await setHomeLocationAction(city, country).catch(() => ({
        ok: false,
        error: undefined,
      }));
      if (res.ok) {
        if (edits.current === edit) setNote("saved");
        router.refresh();
      } else if (res.error === "guestReadOnly") {
        setNote("guestNudge");
      } else if (edits.current === edit) {
        // A failure is about the values sent: edited since, it would sit
        // beside values nobody tried to save.
        setNote("homeError");
      }
    });
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3">
      <div className="min-w-44 flex-1 space-y-1.5">
        <Label htmlFor="home-city">{t("homeCity")}</Label>
        <Input
          id="home-city"
          value={city}
          onChange={(e) => {
            setCity(e.currentTarget.value);
            edited();
          }}
          placeholder={t("homeCityPlaceholder")}
          maxLength={60}
        />
      </div>
      <div className="min-w-44 flex-1 space-y-1.5">
        <Label htmlFor="home-country">{t("homeCountry")}</Label>
        <Select
          id="home-country"
          value={country}
          onChange={(e) => {
            setCountry(e.currentTarget.value);
            edited();
          }}
        >
          {countryOptions.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>
      <Button type="submit" disabled={pending} className="h-11">
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
        {saveLabel ?? tCommon("save")}
      </Button>
      <p role="status" className="m-0 basis-full text-subhead text-ink-2">
        {note ? t(note) : null}
      </p>
    </form>
  );
}
