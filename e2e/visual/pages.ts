/**
 * The screens the visual review photographs, at each viewport in
 * visual.spec.ts. Add a page here when one is added to the app; the name is
 * the image's file name, so keep it stable.
 */
export const PAGES: { name: string; path: string }[] = [
  { name: "home", path: "/" },
  { name: "transactions", path: "/transactions" },
  { name: "accounts", path: "/banks" },
  { name: "subscriptions", path: "/subscriptions" },
  { name: "travels", path: "/travels" },
  { name: "import", path: "/import" },
  { name: "budgets", path: "/categories" },
  { name: "goals", path: "/goals" },
  { name: "predictions", path: "/predictions" },
  { name: "opportunities", path: "/opportunities" },
  { name: "invest-portfolio", path: "/investments" },
  { name: "invest-history", path: "/investments?tab=history" },
  { name: "invest-alerts", path: "/investments?tab=alerts" },
  { name: "coach-brief", path: "/advisor" },
  { name: "coach-chat", path: "/advisor?tab=chat" },
  { name: "settings", path: "/settings" },
];
