import { getTranslations } from "next-intl/server";
import { GlassCard } from "@/components/ui/glass-card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shown inside the shell while a page's data loads: shaped like the hero
 * every screen opens with (a label, the big figure, its chart) and the
 * cards under it, so the page lands where the placeholder was.
 */
export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">{t("loading")}</span>
      <GlassCard padding="md" className="space-y-3">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-10 w-56 rounded-control" />
        <Skeleton className="h-3 w-40" />
        <Skeleton className="mt-2 h-36 w-full rounded-control" />
      </GlassCard>
      <div className="grid gap-4 md:grid-cols-3">
        {["a", "b", "c"].map((k) => (
          <GlassCard key={k} padding="md" className="space-y-3">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-32 rounded-control" />
            <Skeleton className="h-2 w-full rounded-full" />
          </GlassCard>
        ))}
      </div>
      <GlassCard padding="sm" className="space-y-2">
        {["a", "b", "c", "d"].map((k) => (
          <div key={k} className="flex items-center gap-3 py-1.5">
            <Skeleton className="size-9 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-1/3" />
              <Skeleton className="h-3 w-1/5" />
            </div>
            <Skeleton className="h-3.5 w-16" />
          </div>
        ))}
      </GlassCard>
    </div>
  );
}
