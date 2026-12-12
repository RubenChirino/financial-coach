"use client";

import { Loader2, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { importSampleDataAction } from "@/lib/import/actions";

type Outcome = { inserted: number; duplicates: number } | "error";

/** Imports the bundled `docs/sample-transactions.csv`. The one import guests can run. */
export function SampleDataButton({ primary = false }: { primary?: boolean }) {
  const t = useTranslations("import");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  function load() {
    setOutcome(null);
    startTransition(async () => {
      const res = await importSampleDataAction().catch(() => null);
      if (!res?.ok) {
        setOutcome("error");
        return;
      }
      setOutcome({ inserted: res.data.inserted, duplicates: res.data.duplicates });
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <Button variant={primary ? "default" : "glass"} onClick={load} disabled={pending}>
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Sparkles aria-hidden />}
        {pending ? t("submitting") : t("sampleCta")}
      </Button>
      <p role="status" className="m-0 text-subhead text-ink-2 empty:hidden">
        {outcome === "error" ? t("genericError") : outcome ? t("sampleDone", outcome) : null}
      </p>
    </div>
  );
}
