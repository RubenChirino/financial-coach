import { FileCode2, Lightbulb, type LucideIcon, Scale, TriangleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import type { HubTide } from "@/components/shell/hubs";
import { cn } from "@/lib/utils";
import { RepoFile, Rich, type Text, useWords, type Words } from "./text";

export function P({ en, es }: Text) {
  return (
    <p className="atlas-prose">
      <Rich>{{ en, es }}</Rich>
    </p>
  );
}

/** A heading inside a section. */
export function H({ en, es }: Text) {
  return (
    <h3 className="pt-3 text-headline text-ink-1">
      <Rich>{{ en, es }}</Rich>
    </h3>
  );
}

export function Bullets({ items }: { items: readonly Text[] }) {
  return (
    <ul className="atlas-prose atlas-list">
      {items.map((t) => (
        <li key={t.en}>
          <Rich>{t}</Rich>
        </li>
      ))}
    </ul>
  );
}

export interface Step {
  title: Words;
  body: Text;
}

/** Things that happen in order. */
export function Steps({ items }: { items: readonly Step[] }) {
  const w = useWords();
  return (
    <ol className="atlas-steps">
      {items.map((s) => (
        <li key={w(s.title)}>
          <div className="min-w-0 space-y-1">
            <p className="text-headline text-ink-1">
              <Rich>{s.title}</Rich>
            </p>
            <p className="atlas-prose">
              <Rich>{s.body}</Rich>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const NOTES = {
  why: { Icon: Scale, label: { en: "Why it's this way", es: "Por qué es así" }, tone: "brand" },
  tip: { Icon: Lightbulb, label: { en: "In plain words", es: "En pocas palabras" }, tone: "hub" },
  watch: {
    Icon: TriangleAlert,
    label: { en: "Good to know", es: "A tener en cuenta" },
    tone: "warn",
  },
} as const;

/** A decision, an analogy or a caveat, set apart from the running text. */
export function Note({
  kind,
  title,
  children,
}: {
  kind: keyof typeof NOTES;
  title?: Text;
  children: Text;
}) {
  const { Icon, label, tone } = NOTES[kind];
  return (
    <aside className="flex gap-4 rounded-card glass p-5">
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-control",
          tone === "brand" && "bg-brand-soft text-brand",
          tone === "hub" && "bg-glass-3 text-hub-accent",
          tone === "warn" && "bg-warn-soft text-warn",
        )}
      >
        <Icon aria-hidden className="size-4.5" />
      </span>
      <div className="min-w-0 space-y-1">
        <p className="text-headline text-ink-1">
          <Rich>{title ?? label}</Rich>
        </p>
        <p className="atlas-prose">
          <Rich>{children}</Rich>
        </p>
      </div>
    </aside>
  );
}

type Cell = Words | { node: ReactNode };

function CellContent({ cell }: { cell: Cell }) {
  if (typeof cell === "object" && "node" in cell) return cell.node;
  return <Rich>{cell}</Rich>;
}

export function DataTable({
  caption,
  head,
  rows,
  wide,
}: {
  caption: Text;
  head: readonly Words[];
  rows: readonly (readonly Cell[])[];
  /** Gives the first column more room. */
  wide?: boolean;
}) {
  const w = useWords();
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area needs keyboard focus
    <section className="atlas-table" tabIndex={0} aria-label={w(caption)}>
      <table>
        <caption className="sr-only">{w(caption)}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={w(h)} scope="col">
                {w(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static rows, rendered once
            <tr key={i}>
              {r.map((c, j) =>
                j === 0 ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static cells
                  <th key={j} scope="row" className={wide ? "min-w-56" : "min-w-36"}>
                    <CellContent cell={c} />
                  </th>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static cells
                  <td key={j}>
                    <CellContent cell={c} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export interface Card {
  id?: string;
  Icon?: LucideIcon;
  title: Words;
  body: Text;
  /** A small line above the title. */
  eyebrow?: Words;
  files?: readonly string[];
  extra?: ReactNode;
}

export function Cards({ items, columns = 2 }: { items: readonly Card[]; columns?: 1 | 2 | 3 }) {
  const w = useWords();
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4",
        columns === 2 && "md:grid-cols-2",
        columns === 3 && "md:grid-cols-2 xl:grid-cols-3",
      )}
    >
      {items.map(({ id, Icon, title, body, eyebrow, files, extra }) => (
        <article
          key={w(title)}
          id={id}
          className="flex min-w-0 scroll-mt-24 flex-col gap-3 rounded-card glass p-5"
        >
          <div className="flex items-start gap-3">
            {Icon ? (
              <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-glass-3 text-hub-accent">
                <Icon aria-hidden className="size-4.5" />
              </span>
            ) : null}
            <div className="min-w-0">
              {eyebrow ? <p className="text-caption text-ink-3">{w(eyebrow)}</p> : null}
              <h3 className="text-headline break-words text-ink-1">
                <Rich>{title}</Rich>
              </h3>
            </div>
          </div>
          <p className="text-body text-ink-2 atlas-inline">
            <Rich>{body}</Rich>
          </p>
          {extra}
          {files ? <Files paths={files} compact /> : null}
        </article>
      ))}
    </div>
  );
}

/** Where to read the code behind what was just explained. */
export function Files({ paths, compact }: { paths: readonly string[]; compact?: boolean }) {
  const w = useWords();
  return (
    <p className={cn("atlas-files", compact && "mt-auto pt-1")}>
      <FileCode2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
      <span className="sr-only">{w({ en: "In the code: ", es: "En el código: " })}</span>
      <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
        {paths.map((p) => (
          <RepoFile key={p} path={p} />
        ))}
      </span>
    </p>
  );
}

/** Off when only the atlas's own words are wanted (see `fingerprint` in render.tsx). */
export const LiveDemos = createContext(true);

/**
 * A stage for the app's real components, on the tide they live on. `still`
 * demos hold links and buttons that lead nowhere here, so they are inert.
 * `drawn` marks a picture of a component that can't run outside the app.
 */
export function Demo({
  label,
  hub,
  still,
  drawn,
  className,
  children,
}: {
  label: Text;
  hub?: HubTide;
  still?: boolean;
  drawn?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const w = useWords();
  const live = useContext(LiveDemos);
  return (
    <figure className="atlas-demo" data-hub={hub}>
      <div className="bg-tide p-4 md:p-6">
        <div inert={still} className={className}>
          {live ? children : null}
        </div>
      </div>
      <figcaption>
        <span className="atlas-live" data-drawn={drawn || undefined}>
          {w(drawn ? { en: "Drawing", es: "Dibujo" } : { en: "Live", es: "En vivo" })}
        </span>
        <Rich>{w(label)}</Rich>
      </figcaption>
    </figure>
  );
}
