"use client";

import { PillLinks } from "@/components/ui/pill-tabs";

export type CoachTab = "digest" | "chat";

/**
 * Underlined-tab bar — pure-link navigation so the tab change re-runs the
 * server component (digest fetches fresh data, chat picks up new messages
 * from URL ?c= param). No client state lives here on purpose.
 */
export function CoachTabs({
  active,
  digestLabel,
  chatLabel,
  /** Optional preserve param when switching (e.g. ?c=42 in the chat tab). */
  preserveSearchParams,
  label,
}: {
  active: CoachTab;
  /** Names the tab list, e.g. "Coach sections". */
  label: string;
  digestLabel: string;
  chatLabel: string;
  preserveSearchParams?: Record<string, string>;
}) {
  const buildHref = (tab: CoachTab) => {
    const params = new URLSearchParams();
    if (tab !== "digest") params.set("tab", tab);
    if (preserveSearchParams) {
      for (const [k, v] of Object.entries(preserveSearchParams)) {
        if (k !== "tab") params.set(k, v);
      }
    }
    const qs = params.toString();
    return qs ? `/advisor?${qs}` : "/advisor";
  };

  return (
    <PillLinks
      label={label}
      className="-mx-4 mb-5 px-4 md:mx-0 md:px-0"
      items={[
        { href: buildHref("digest"), label: digestLabel, active: active === "digest" },
        { href: buildHref("chat"), label: chatLabel, active: active === "chat" },
      ]}
    />
  );
}
