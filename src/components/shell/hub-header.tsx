"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { PillLinks } from "@/components/ui/pill-tabs";
import { headingFor } from "./headings";
import { matches, sectionFor } from "./hubs";

/**
 * The top of every page: the hub's sections as pill tabs (Money, Plan), then
 * the page's h1 and subtitle where the shell owns the heading. Pages that
 * still render their own h1 get only the pills, so there is always one h1.
 */
export function HubHeader({ hasData }: { hasData: boolean }) {
  const t = useTranslations();
  const pathname = usePathname();
  const found = sectionFor(pathname);
  const heading = headingFor(pathname, hasData);
  const sections = found && found.hub.sections.length > 1 ? found.hub.sections : null;
  if (!sections && !heading.inShell) return null;
  return (
    <header className="mx-auto mb-5 flex w-full max-w-6xl flex-col gap-4">
      {sections && found ? (
        <PillLinks
          label={t("shell.sectionsOf", { hub: t(found.hub.label) })}
          className="-mx-4 px-4 md:mx-0 md:px-0"
          items={sections.map((s) => ({
            href: s.href,
            label: t(s.label),
            active: matches(pathname, s.href),
          }))}
        />
      ) : null}
      {heading.inShell ? (
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-semibold tracking-tight text-ink-1">
            {t(heading.title)}
          </h1>
          {heading.subtitle ? (
            <p className="text-callout text-ink-2">{t(heading.subtitle)}</p>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
