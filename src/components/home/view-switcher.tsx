import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type HomeView = "overview" | "focus";

const HREF: Record<HomeView, string> = { overview: "/", focus: "/?variant=focus" };

/**
 * Overview or Focus, drawn like a segmented control but made of links: the
 * choice lives in the URL, so it survives a reload and can be bookmarked.
 */
export function ViewSwitcher({ active }: { active: HomeView }) {
  const t = useTranslations("home.view");
  return (
    <nav
      aria-label={t("label")}
      className="inline-flex items-center gap-0.5 rounded-full border border-stroke bg-nest p-0.5"
    >
      {(["overview", "focus"] as const).map((view) => (
        <Link
          key={view}
          href={HREF[view]}
          aria-current={view === active ? "page" : undefined}
          className={cn(
            "inline-flex h-8 items-center rounded-full px-3.5 text-subhead font-semibold transition-colors duration-(--dur-1) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
            view === active ? "bg-glass-3 text-ink-1 shadow-glass" : "text-ink-2 hover:text-ink-1",
          )}
        >
          {t(view)}
        </Link>
      ))}
    </nav>
  );
}
