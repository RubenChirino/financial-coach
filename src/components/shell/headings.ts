import { HUBS, sectionFor } from "./hubs";

/**
 * The heading for each route, as message keys, derived from {@link HUBS}.
 *
 * The shell is rendered once by the `(app)` layout, which does not re-render
 * on client navigation and is never told which page it wraps, so the heading
 * is derived from the pathname on the client. Routes outside every hub show
 * the app name and tagline.
 */
export interface Heading {
  title: string;
  subtitle?: string;
  /** Whether the shell renders this heading as the page's h1. */
  inShell: boolean;
}

const DEFAULT: Heading = { title: "app.name", subtitle: "app.tagline", inShell: false };

/**
 * @param hasData whether the user has an account or a transaction — the
 *   dashboard greets a user with data and explains the empty state otherwise.
 */
export function headingFor(pathname: string, hasData: boolean): Heading {
  const found = sectionFor(pathname);
  if (!found) return DEFAULT;
  const { title, subtitle, heading } = found.section;
  if (pathname === "/") {
    return {
      title,
      subtitle: hasData ? "dashboard.subtitleGreeting" : "dashboard.subtitle",
      inShell: true,
    };
  }
  return { title, subtitle, inShell: heading === "shell" };
}

/** Every key {@link headingFor} can return — the client needs these messages. */
export const HEADING_KEYS: readonly string[] = [
  ...new Set(
    [
      DEFAULT,
      headingFor("/", true),
      headingFor("/", false),
      ...HUBS.flatMap((h) => h.sections.map((s) => headingFor(s.href, true))),
    ].flatMap((h) => (h.subtitle ? [h.title, h.subtitle] : [h.title])),
  ),
];
