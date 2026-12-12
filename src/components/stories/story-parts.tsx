import type { ReactNode } from "react";

/** One slide: a small label, the headline, the drawing and a closing line. */
export function Slide({
  label,
  headline,
  children,
  note,
}: {
  label?: ReactNode;
  headline: ReactNode;
  children?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-1.5">
        {label ? <p className="text-subhead font-semibold text-hub-accent">{label}</p> : null}
        <h3 className="text-display text-balance text-ink-1">{headline}</h3>
      </div>
      {children}
      {note ? <p className="text-callout text-ink-2">{note}</p> : null}
    </div>
  );
}

/** A dot and its meaning, for a chart's key. */
export function KeyItem({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      {mark}
      {children}
    </li>
  );
}
