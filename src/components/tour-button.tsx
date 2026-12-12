"use client";

import { HelpCircle } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { tourStore } from "@/components/shell/tour-store";
import { IconButton } from "@/components/ui/icon-button";

export interface TourStep {
  /** CSS selector of the element to highlight. Omit for a centred modal step. */
  element?: string;
  title: string;
  description: string;
  /** driver.js side — defaults to auto */
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
}

export interface TourButtonProps {
  steps: TourStep[];
  /** The button's name and tooltip — defaults to "Tour" */
  label?: string;
  /** Shown in the driver.js progress bar, e.g. "Step {{current}} of {{total}}" */
  progressText?: string;
  /** Prev / Next / Done button labels */
  prevBtnText?: string;
  nextBtnText?: string;
  doneBtnText?: string;
}

/**
 * A round "?" button that launches a driver.js guided tour.
 *
 * Usage: import and drop anywhere in a page. Steps with `element` point to CSS
 * selectors of highlighted DOM nodes; steps without `element` are centred
 * overlay modals (good for intro/outro).
 *
 * driver.js and its stylesheet are loaded on the first click, not with every
 * page that shows the button — most visits never start a tour.
 */
export function TourButton({
  steps,
  label = "Tour",
  progressText,
  prevBtnText = "←",
  nextBtnText = "→",
  doneBtnText = "✓",
}: TourButtonProps) {
  // False once this page's button is gone: a tour asked for just before
  // leaving must not start with the old page's steps.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const startTour = useCallback(async () => {
    const [{ driver }] = await Promise.all([
      import("driver.js"),
      import("driver.js/dist/driver.css"),
    ]);
    if (!mounted.current) return;
    const driverObj = driver({
      showProgress: true,
      animate: true,
      smoothScroll: true,
      allowClose: true,
      overlayOpacity: 0.55,
      stagePadding: 6,
      stageRadius: 8,
      popoverClass: "fc-tour-popover",
      progressText: progressText ?? "{{current}}/{{total}}",
      prevBtnText,
      nextBtnText,
      doneBtnText,
      steps: steps.map((s) => ({
        ...(s.element ? { element: s.element } : {}),
        popover: {
          title: s.title,
          description: s.description,
          side: s.side,
          align: s.align ?? "start",
        },
      })),
    });
    driverObj.drive();
  }, [steps, progressText, prevBtnText, nextBtnText, doneBtnText]);

  // The profile sheet offers "Take the tour" while this page's button is mounted.
  useEffect(() => tourStore.register(() => void startTour()), [startTour]);

  return (
    <IconButton label={label} size="sm" onClick={() => void startTour()}>
      <HelpCircle aria-hidden />
    </IconButton>
  );
}
