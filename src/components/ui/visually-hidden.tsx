import type { ReactNode } from "react";

/** Text for screen readers only: a value's meaning, a chart's summary. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>;
}
