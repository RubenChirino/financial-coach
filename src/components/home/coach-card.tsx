import { Sparkles } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** The coach's line for today, on the Coach hub's coral tide. */
export function CoachCard({ headline, body }: { headline: ReactNode; body: ReactNode }) {
  const t = useTranslations("home.coach");
  return (
    <section
      data-hub="coach"
      aria-labelledby="home-coach"
      className="glass relative isolate flex h-full flex-col justify-between gap-5 overflow-hidden rounded-card p-5 text-ink-1"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-1/2 -right-1/4 -z-10 aspect-square w-full bg-tide-blob"
      />
      <div>
        <h2
          id="home-coach"
          className="flex items-center gap-2 text-subhead font-semibold text-hub-accent"
        >
          <Sparkles aria-hidden className="size-4" />
          {t("title")}
        </h2>
        <p className="mt-3 text-title">{headline}</p>
        <p className="mt-2 text-callout text-ink-2">{body}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href="/advisor">{t("open")}</Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href="/advisor?tab=chat">{t("ask")}</Link>
        </Button>
      </div>
    </section>
  );
}
