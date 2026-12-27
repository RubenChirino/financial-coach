import { ArrowLeft, ArrowRight, Languages, Menu, Moon, Search, Sun, X } from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { cn } from "@/lib/utils";
import { type Chapter, PARTS, type Part } from "./chapter";
import { type Lang, Rich, type Text, useLang, useWords } from "./text";

const UI = {
  name: { en: "The Atlas", es: "El Atlas" },
  of: { en: "Financial Coach", es: "Financial Coach" },
  skip: { en: "Skip to the content", es: "Saltar al contenido" },
  chapters: { en: "Chapters", es: "Capítulos" },
  open: { en: "Open the chapters", es: "Abrir los capítulos" },
  close: { en: "Close", es: "Cerrar" },
  search: { en: "Search the atlas", es: "Buscar en el atlas" },
  theme: { en: "Switch between light and dark", es: "Cambiar entre claro y oscuro" },
  onPage: { en: "On this page", es: "En esta página" },
  previous: { en: "Previous", es: "Anterior" },
  next: { en: "Next", es: "Siguiente" },
  top: { en: "In short", es: "En resumen" },
  footer: {
    en: "Made from the project's own code, components and colours. All the figures are invented. To change a page, edit [[atlas/source/]] and run `pnpm atlas:build`.",
    es: "Hecho con el código, los componentes y los colores del propio proyecto. Todas las cifras son inventadas. Para cambiar una página, edita [[atlas/source/]] y ejecuta `pnpm atlas:build`.",
  },
} satisfies Record<string, Text>;

const OTHER: Record<Lang, { lang: Lang; name: string }> = {
  en: { lang: "es", name: "Español" },
  es: { lang: "en", name: "English" },
};

function ChapterList({ chapters, current }: { chapters: readonly Chapter[]; current: Chapter }) {
  const w = useWords();
  return (
    <nav aria-label={w(UI.chapters)} className="space-y-6">
      {(Object.keys(PARTS) as Part[]).map((part) => (
        <div key={part} className="space-y-1">
          <p className="px-3 pb-1 text-caption font-medium text-ink-3">{w(PARTS[part])}</p>
          <ul className="list-none space-y-0.5 p-0">
            {chapters.map((c, i) => {
              if (c.part !== part) return null;
              const here = c === current;
              return (
                <li key={c.slug}>
                  <a
                    href={`${c.slug}.html`}
                    aria-current={here ? "page" : undefined}
                    className="atlas-chapter"
                  >
                    <span aria-hidden className="w-5 shrink-0 text-right text-caption tnum">
                      {i + 1}
                    </span>
                    <span className="min-w-0">{w(c.short)}</span>
                  </a>
                  {here ? (
                    <ul className="atlas-toc" aria-label={w(UI.onPage)}>
                      {c.sections.map((s) => (
                        <li key={s.id}>
                          <a href={`#${s.id}`} data-toc={s.id}>
                            {w(s.title)}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  const w = useWords();
  return (
    <a href="index.html" className="flex items-center gap-3 rounded-control px-2 py-1">
      <BrandMark className="size-9" />
      <span className="leading-tight">
        <span className="block text-headline text-ink-1">{w(UI.name)}</span>
        <span className="block text-caption text-ink-3">{w(UI.of)}</span>
      </span>
    </a>
  );
}

function Tools({ chapter }: { chapter: Chapter }) {
  const w = useWords();
  const other = OTHER[useLang()];
  return (
    <div className="flex items-center gap-1">
      <button type="button" data-search="" className="atlas-icon-button" aria-label={w(UI.search)}>
        <Search aria-hidden className="size-4.5" />
      </button>
      <button type="button" data-theme="" className="atlas-icon-button" aria-label={w(UI.theme)}>
        <Moon aria-hidden className="size-4.5 light:hidden" />
        <Sun aria-hidden className="hidden size-4.5 light:block" />
      </button>
      <a
        href={`../${other.lang}/${chapter.slug}.html`}
        hrefLang={other.lang}
        lang={other.lang}
        data-lang={other.lang}
        className="atlas-icon-button w-auto! gap-2 px-3"
      >
        <Languages aria-hidden className="size-4.5" />
        <span className="text-callout">{other.name}</span>
      </a>
    </div>
  );
}

function Turn({ chapter, forward }: { chapter: Chapter; forward: boolean }) {
  const w = useWords();
  const Arrow = forward ? ArrowRight : ArrowLeft;
  return (
    <a
      href={`${chapter.slug}.html`}
      rel={forward ? "next" : "prev"}
      className={cn(
        "flex items-center gap-4 rounded-card glass p-5 transition-colors hover:bg-glass-2",
        forward ? "justify-end text-right sm:col-start-2" : "flex-row-reverse justify-end",
      )}
    >
      <span className="min-w-0">
        <span className="block text-caption text-ink-3">{w(forward ? UI.next : UI.previous)}</span>
        <span className="block text-headline text-ink-1">{w(chapter.title)}</span>
      </span>
      <Arrow aria-hidden className="size-5 shrink-0 text-hub-accent" />
    </a>
  );
}

/** One chapter as a whole page: chapters on the left, the reading column on the right. */
export function Page({ chapters, chapter }: { chapters: readonly Chapter[]; chapter: Chapter }) {
  const w = useWords();
  const at = chapters.indexOf(chapter);
  const [previous, next] = [chapters[at - 1], chapters[at + 1]];
  return (
    <>
      <a href="#content" className="atlas-skip">
        {w(UI.skip)}
      </a>
      <div aria-hidden className="fixed inset-0 -z-10 bg-tide" />
      <aside className="atlas-side">
        <div className="space-y-6 px-4 py-5">
          <Brand />
          <ChapterList chapters={chapters} current={chapter} />
        </div>
      </aside>

      <div className="lg:pl-76">
        <header className="atlas-bar chrome-glass">
          <div className="flex items-center gap-1 lg:invisible">
            <button
              type="button"
              popoverTarget="chapters"
              className="atlas-icon-button"
              aria-label={w(UI.open)}
            >
              <Menu aria-hidden className="size-5" />
            </button>
            <span className="text-headline text-ink-1">{w(UI.name)}</span>
          </div>
          <Tools chapter={chapter} />
        </header>

        <div id="chapters" popover="auto" className="atlas-drawer">
          <div className="space-y-5 p-4">
            <div className="flex items-center justify-between">
              <Brand />
              <button
                type="button"
                popoverTarget="chapters"
                popoverTargetAction="hide"
                className="atlas-icon-button"
                aria-label={w(UI.close)}
              >
                <X aria-hidden className="size-5" />
              </button>
            </div>
            <ChapterList chapters={chapters} current={chapter} />
          </div>
        </div>

        <main id="content" className="mx-auto max-w-272 px-4 pb-20 sm:px-6 lg:px-10">
          <header className="space-y-5 pt-8 pb-12 md:pt-14">
            <div className="flex items-center gap-3 text-callout text-ink-2">
              <chapter.icon aria-hidden className="size-5 text-hub-accent" />
              <span>{w(PARTS[chapter.part])}</span>
            </div>
            <h1 className="max-w-3xl text-hero text-balance text-ink-1">{w(chapter.title)}</h1>
            <p className="max-w-2xl text-title font-normal text-pretty text-ink-2">
              <Rich>{chapter.summary}</Rich>
            </p>
          </header>

          <div className="space-y-20">
            {chapter.sections.map((s) => (
              <section
                key={s.id}
                id={s.id}
                aria-labelledby={`${s.id}-h`}
                className="scroll-mt-24 space-y-6"
              >
                <header className="space-y-3">
                  <h2 id={`${s.id}-h`} className="text-display text-balance text-ink-1">
                    <a href={`#${s.id}`} className="atlas-anchor">
                      {w(s.title)}
                    </a>
                  </h2>
                  <p className="max-w-2xl text-headline font-normal text-pretty text-ink-2 atlas-inline">
                    <Rich>{s.lead}</Rich>
                  </p>
                </header>
                <s.body />
              </section>
            ))}
          </div>

          <footer className="mt-20 space-y-8">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {previous ? <Turn chapter={previous} forward={false} /> : null}
              {next ? <Turn chapter={next} forward /> : null}
            </div>
            <p className="max-w-2xl text-callout text-ink-3 atlas-inline">
              <Rich>{UI.footer}</Rich>
            </p>
          </footer>
        </main>
      </div>
    </>
  );
}
