import { createContext, Fragment, type ReactNode, useContext } from "react";

/**
 * The atlas is written once, in both languages: every piece of prose is a
 * `Text`, so forgetting a translation is a type error, not a gap a reader finds.
 */
export const LANGS = ["en", "es"] as const;
export type Lang = (typeof LANGS)[number];
export interface Text {
  en: string;
  es: string;
}
/** A `Text`, or a string that reads the same in both languages (a name, a path). */
export type Words = Text | string;

const LangContext = createContext<Lang>("en");
export const LangProvider = LangContext.Provider;
export const useLang = (): Lang => useContext(LangContext);

export const inLang = (words: Words, lang: Lang): string =>
  typeof words === "string" ? words : words[lang];

/** The current language's version of some words. */
export function useWords(): (words: Words) => string {
  const lang = useLang();
  return (words) => inLang(words, lang);
}

const REPO = "https://github.com/RubenChirino/financial-coach";

/** A file or folder of this repository, linked to GitHub. The test checks it exists. */
export function RepoFile({ path, children }: { path: string; children?: ReactNode }) {
  const kind = path.endsWith("/") ? "tree" : "blob";
  return (
    <a
      href={`${REPO}/${kind}/main/${encodeURI(path.replace(/\/$/, ""))}`}
      data-file={path}
      className="atlas-file"
    >
      {children ?? path}
    </a>
  );
}

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\))/g;

function token(part: string): ReactNode {
  if (part.startsWith("**")) return <strong>{part.slice(2, -2)}</strong>;
  if (part.startsWith("`")) return <code>{part.slice(1, -1)}</code>;
  if (part.startsWith("[[")) return <RepoFile path={part.slice(2, -2)} />;
  const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
  if (link) return <a href={link[2]}>{link[1]}</a>;
  return part;
}

/** Plain words with `**bold**`, `` `code` ``, `[links](to)` and `[[repo/files]]`. */
export function Rich({ children }: { children: Words }) {
  const words = useWords();
  return (
    <>
      {words(children)
        .split(TOKEN)
        .map((part, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static text, rendered once
          <Fragment key={i}>{token(part)}</Fragment>
        ))}
    </>
  );
}

/** The same words without markup, for titles, labels and the search index. */
export const plain = (s: string): string =>
  s
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
