import { createHash } from "node:crypto";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { CHAPTERS } from "./chapters";
import { LiveDemos } from "./lib/blocks";
import type { Chapter } from "./lib/chapter";
import { Page } from "./lib/page";
import { LANGS, type Lang, LangProvider, plain } from "./lib/text";

/** Sets the theme before the first paint, so a dark page never flashes light. */
const FIRST_PAINT = `(function(){var d=document.documentElement,s={};try{s=JSON.parse(localStorage.getItem("fc-atlas")||"{}")}catch(e){}
d.classList.remove("dark","light");d.classList.add(s.theme||(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"));
if(matchMedia("(prefers-reduced-motion: reduce)").matches)d.dataset.motion="reduce";
if(matchMedia("(prefers-reduced-transparency: reduce)").matches)d.dataset.transparency="reduce"})()`;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

interface Document {
  lang: Lang;
  chapter: Chapter;
  body: string;
  words: string;
}

function document({ lang, chapter, body, words }: Document) {
  const title = escapeHtml(`${chapter.title[lang]} · Financial Coach Atlas`);
  return `<!doctype html>
<html lang="${lang}" class="dark" data-hub="${chapter.hub}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${escapeHtml(plain(chapter.summary[lang]))}">
<meta name="atlas-words" content="${words}">
<link rel="icon" href="../assets/mark.svg" type="image/svg+xml">
<script>${FIRST_PAINT}</script>
<link rel="stylesheet" href="../assets/atlas.css">
</head>
<body>
${body}
<script src="search.js"></script>
<script src="../assets/atlas.js"></script>
</body>
</html>
`;
}

function bodyOf(chapter: Chapter, lang: Lang, demos: boolean): string {
  return (
    renderToStaticMarkup(
      <NextIntlClientProvider
        locale={lang}
        messages={lang === "en" ? en : es}
        timeZone="UTC"
        onError={(e) => {
          throw e;
        }}
      >
        <LangProvider value={lang}>
          <LiveDemos value={demos}>
            <Page chapters={CHAPTERS} chapter={chapter} />
          </LiveDemos>
        </LangProvider>
      </NextIntlClientProvider>,
    )
      // The app's components link to its own pages, which don't exist here.
      .replace(/ href="\/[^"]*"/g, "")
  );
}

/**
 * Identifies what a page says in its own words, so the test can tell that a
 * page wasn't rebuilt after an edit. The app's components are left out: a
 * restyled button must not make every other change rebuild the atlas.
 */
function fingerprint(chapter: Chapter, lang: Lang): string {
  const words = bodyOf(chapter, lang, false)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return createHash("sha256").update(words).digest("hex").slice(0, 16);
}

function chapterHtml(chapter: Chapter, lang: Lang): string {
  const body = bodyOf(chapter, lang, true);
  return document({ lang, chapter, body, words: fingerprint(chapter, lang) });
}

/** What the search box looks through: every section's title and summary. */
function searchIndex(lang: Lang): string {
  const entries = CHAPTERS.flatMap((c) =>
    c.sections.map((s) => ({
      href: `${c.slug}.html#${s.id}`,
      title: s.title[lang],
      chapter: c.short[lang],
      text: plain(s.lead[lang]),
    })),
  );
  return `window.ATLAS_SEARCH=${JSON.stringify(entries)};\n`;
}

/** The front door: sends the reader to their language, with links when it can't. */
const FRONT = `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Financial Coach Atlas</title>
<link rel="icon" href="assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/atlas.css">
<script>(function(){var l;try{l=JSON.parse(localStorage.getItem("fc-atlas")||"{}").lang}catch(e){}
location.replace((l||((navigator.language||"en").toLowerCase().indexOf("es")===0?"es":"en"))+"/index.html")})()</script>
</head>
<body>
<main class="atlas-front">
<h1>Financial Coach Atlas</h1>
<p><a href="en/index.html" lang="en">English</a> <a href="es/index.html" lang="es">Español</a></p>
</main>
</body>
</html>
`;

/** Every generated page and search index, by its path inside `atlas/`. */
export function renderAtlas(): Map<string, string> {
  const files = new Map([["index.html", FRONT]]);
  for (const lang of LANGS) {
    for (const chapter of CHAPTERS) {
      files.set(`${lang}/${chapter.slug}.html`, chapterHtml(chapter, lang));
    }
    files.set(`${lang}/search.js`, searchIndex(lang));
  }
  return files;
}
