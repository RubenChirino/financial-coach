import type { ReactNode } from "react";
import { AmbientBackdrop } from "@/components/shell/ambient-backdrop";
import { BrandMark } from "./brand-mark";

/**
 * The screens before the app (Lock, Onboarding): the neutral tide behind one
 * glass card, headed by the brand mark, the app's name and a line under it.
 */
export function AuthFrame({
  name,
  tagline,
  children,
}: {
  name: string;
  tagline: string;
  children: ReactNode;
}) {
  return (
    // `isolate`: a stacking context, so the backdrop's -z-10 stays above the body's fill.
    <div className="isolate flex min-h-dvh items-center justify-center px-4 py-10">
      <AmbientBackdrop hub="neutral" />
      <main className="w-full max-w-md space-y-6 rounded-group glass p-8 shadow-float">
        <div className="flex items-center gap-3">
          <BrandMark />
          <div className="min-w-0">
            <div className="text-callout font-semibold tracking-tight text-ink-1">{name}</div>
            <div className="truncate text-caption text-ink-3">{tagline}</div>
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}
