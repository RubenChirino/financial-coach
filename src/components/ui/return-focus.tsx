"use client";

import { type RefObject, useRef, useState } from "react";

/**
 * Gives the focus back to whatever opened a sheet or dialog. Radix does it
 * only for its own triggers, and most of ours are opened from state.
 */
export function useReturnFocus(onCloseAutoFocus?: (e: Event) => void) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    opener,
    onCloseAutoFocus(e: Event) {
      onCloseAutoFocus?.(e);
      if (e.defaultPrevented || !opener.current?.isConnected) return;
      e.preventDefault();
      opener.current.focus({ preventScroll: true });
    },
  };
}

/**
 * Goes first inside the panel: it only exists while the panel is open, and it
 * renders before anything in there can take the focus.
 */
export function RememberOpener({ opener }: { opener: RefObject<HTMLElement | null> }) {
  useState(() => {
    opener.current = openerOf(document.activeElement);
  });
  return null;
}

/** A popover closes when a menu item in it opens a panel, so its button gets the focus back. */
function openerOf(el: Element | null): HTMLElement | null {
  const popover = el?.closest("[popover]");
  const opener = popover
    ? document.querySelector(
        `[popovertarget="${CSS.escape(popover.id)}"]:not([popovertargetaction="hide"])`,
      )
    : el;
  return opener instanceof HTMLElement && opener !== document.body ? opener : null;
}
