/**
 * The app's map: five hubs, each with its sections. The single source of
 * truth for the rail, the tab bar, the hub pill tabs, page headings, the
 * ambient tide and (later) ⌘K.
 *
 * Every URL is unchanged from before the redesign: hubs only group them.
 * Labels and headings are message keys; icons are names, so this module
 * stays plain data that server and client code can both import.
 */

export type HubId = "home" | "money" | "plan" | "invest" | "coach";

/** What `data-hub` takes: a hub, or "neutral" for pages outside every hub. */
export type HubTide = HubId | "neutral";

export type HubIcon = "home" | "wallet" | "target" | "chart" | "sparkles";

export interface Section {
  /** The section's own URL. */
  href: string;
  /** Short label for pill tabs, as a message key. */
  label: string;
  /** Page title and subtitle, as message keys. */
  title: string;
  subtitle?: string;
  /**
   * "shell": the shell renders this page's h1 (title and subtitle).
   * "page": the page renders its own h1 for now; its screen PR moves it to
   * the shell. Either way there is exactly one h1.
   */
  heading: "shell" | "page";
}

export interface Hub {
  id: HubId;
  /** Where the rail and tab bar link to: the hub's first section. */
  href: string;
  /** Message key. */
  label: string;
  icon: HubIcon;
  sections: readonly Section[];
}

export const HUBS: readonly Hub[] = [
  {
    id: "home",
    href: "/",
    label: "nav.hubs.home",
    icon: "home",
    sections: [
      {
        href: "/",
        label: "nav.dashboard",
        title: "dashboard.title",
        subtitle: "dashboard.subtitleGreeting",
        heading: "shell",
      },
    ],
  },
  {
    id: "money",
    href: "/transactions",
    label: "nav.hubs.money",
    icon: "wallet",
    sections: [
      {
        href: "/transactions",
        label: "nav.transactions",
        title: "transactions.title",
        heading: "shell",
      },
      {
        href: "/banks",
        label: "nav.banks",
        title: "bank.accountsTitle",
        subtitle: "bank.accountsSubtitle",
        heading: "shell",
      },
      {
        href: "/subscriptions",
        label: "nav.subscriptions",
        title: "subscriptions.title",
        subtitle: "subscriptions.subtitle",
        heading: "shell",
      },
      {
        href: "/travels",
        label: "nav.travels",
        title: "travels.title",
        subtitle: "travels.subtitle",
        heading: "shell",
      },
      {
        href: "/import",
        label: "nav.import",
        title: "import.title",
        subtitle: "import.subtitle",
        heading: "shell",
      },
    ],
  },
  {
    id: "plan",
    href: "/categories",
    label: "nav.hubs.plan",
    icon: "target",
    sections: [
      {
        href: "/categories",
        label: "nav.budgets",
        title: "categories.title",
        subtitle: "categories.subtitle",
        heading: "shell",
      },
      {
        href: "/goals",
        label: "nav.goals",
        title: "goals.title",
        subtitle: "goals.subtitle",
        heading: "shell",
      },
      {
        href: "/predictions",
        label: "nav.predictions",
        title: "predictions.title",
        subtitle: "predictions.subtitle",
        heading: "shell",
      },
      {
        href: "/opportunities",
        label: "nav.opportunities",
        title: "opportunities.title",
        subtitle: "opportunities.subtitle",
        heading: "shell",
      },
    ],
  },
  {
    id: "invest",
    href: "/investments",
    label: "nav.hubs.invest",
    icon: "chart",
    sections: [
      {
        href: "/investments",
        label: "nav.investments",
        title: "investments.title",
        subtitle: "investments.subtitle",
        heading: "shell",
      },
    ],
  },
  {
    id: "coach",
    href: "/advisor",
    label: "nav.hubs.coach",
    icon: "sparkles",
    // Brief and Chat are tabs of one page (?tab=chat), switched by the page.
    sections: [{ href: "/advisor", label: "nav.advisor", title: "advisor.title", heading: "page" }],
  },
];

/** True when `pathname` is `href` or below it; "/" only matches itself. */
export function matches(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The hubs to show: Invest only when investments are enabled. */
export function visibleHubs({ investEnabled }: { investEnabled: boolean }): readonly Hub[] {
  return investEnabled ? HUBS : HUBS.filter((h) => h.id !== "invest");
}

/** The section a path belongs to, or null (settings, unknown pages). */
export function sectionFor(pathname: string): { hub: Hub; section: Section } | null {
  for (const hub of HUBS) {
    for (const section of hub.sections) {
      if (matches(pathname, section.href)) return { hub, section };
    }
  }
  return null;
}

/** The tide for a path: its hub, or "neutral" outside every hub. */
export function hubFor(pathname: string): HubTide {
  return sectionFor(pathname)?.hub.id ?? "neutral";
}
