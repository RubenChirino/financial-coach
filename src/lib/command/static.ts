import type { Hub } from "@/components/shell/hubs";

/**
 * The ⌘K commands that need no server: every section of the app, the
 * actions of the profile sheet, and the Settings cards. Labels come in
 * translated; the synonyms are in both languages, so "spending" finds
 * Movimientos in Spanish too. Client-safe and pure.
 */

export type CommandAction =
  | "theme-light"
  | "theme-dark"
  | "theme-system"
  | "privacy"
  | "currency-EUR"
  | "currency-USD"
  | "language"
  | "tour"
  | "lock";

export type CommandRun = { kind: "href"; href: string } | { kind: "action"; action: CommandAction };

export interface StaticCommand {
  id: string;
  group: "sections" | "actions" | "settings";
  label: string;
  /** Where it lives, e.g. the hub of a section. */
  hint?: string;
  keywords: readonly string[];
  run: CommandRun;
}

/** Other words people use for a section, in both languages. */
export const SECTION_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  "/": ["inicio", "home", "dashboard", "resumen", "overview"],
  "/transactions": ["movimientos", "transacciones", "transactions", "gastos", "spending", "pagos"],
  "/banks": ["bancos", "cuentas", "banks", "accounts", "saldo", "balance", "deudas", "debts"],
  "/subscriptions": ["suscripciones", "subscriptions", "recurrentes", "recurring"],
  "/travels": ["viajes", "travels", "trips", "mapa", "map", "paises", "countries"],
  "/import": ["importar", "import", "csv", "excel", "subir", "upload"],
  "/categories": ["presupuestos", "budgets", "categorias", "categories"],
  "/goals": ["objetivos", "metas", "goals", "ahorro", "savings"],
  "/predictions": ["previsiones", "predicciones", "predictions", "forecast", "futuro"],
  "/opportunities": ["oportunidades", "opportunities", "ahorrar", "save"],
  "/investments": ["inversiones", "invest", "investments", "cartera", "portfolio", "broker"],
  "/advisor": ["coach", "asesor", "advisor", "chat", "ia", "ai"],
};

/** Settings cards ⌘K can open, by the id of their anchor. */
export const SETTINGS_ANCHORS = ["people", "llm", "security", "backup", "rules", "digest"] as const;
export type SettingsAnchor = (typeof SETTINGS_ANCHORS)[number];

/**
 * Settings cards that only some accounts have, with the page's own
 * conditions: the model card is hidden in OAuth mode, the digest needs an
 * email address, People is for local installs and the backup for their owner.
 */
export interface SettingsCards {
  llm: boolean;
  digest: boolean;
  /** Shown only when true. */
  people?: boolean;
  /** Shown unless false. */
  backup?: boolean;
}

const SETTINGS_SYNONYMS: Record<SettingsAnchor, readonly string[]> = {
  people: [
    "personas",
    "people",
    "perfiles",
    "profiles",
    "cuentas",
    "accounts",
    "usuarios",
    "users",
  ],
  llm: ["modelo", "model", "ollama", "ia", "ai", "llm", "proveedor", "provider"],
  security: ["seguridad", "security", "pin", "contraseña", "password", "bloqueo"],
  backup: ["copia", "backup", "exportar", "export", "restaurar", "restore"],
  rules: ["reglas", "rules", "categorizar", "categorize", "automatico"],
  digest: ["resumen", "digest", "correo", "email", "semanal", "weekly"],
};

export interface StaticLabels {
  /** A message key of `HUBS` ("nav.transactions") as text. */
  nav: (key: string) => string;
  action: (id: CommandAction) => string;
  actionKeywords: (id: CommandAction) => readonly string[];
  settings: (id: SettingsAnchor) => string;
  settingsHub: string;
  /** Link a bank, ask the coach and import a file. */
  links: { bank: string; coach: string; import: string };
}

export function staticCommands(
  hubs: readonly Hub[],
  labels: StaticLabels,
  opts: { hasTour: boolean; hasData: boolean; settingsCards: SettingsCards },
): StaticCommand[] {
  const sections: StaticCommand[] = hubs.flatMap((hub) =>
    hub.sections.map((s) => ({
      id: `section:${s.href}`,
      group: "sections" as const,
      label: labels.nav(s.label),
      hint: hub.sections.length > 1 ? labels.nav(hub.label) : undefined,
      keywords: SECTION_SYNONYMS[s.href] ?? [],
      run: { kind: "href" as const, href: s.href },
    })),
  );

  const actions: CommandAction[] = [
    "theme-light",
    "theme-dark",
    "theme-system",
    ...(opts.hasData ? (["privacy"] as const) : []),
    "currency-EUR",
    "currency-USD",
    "language",
    ...(opts.hasTour ? (["tour"] as const) : []),
    "lock",
  ];
  const actionCommands: StaticCommand[] = actions.map((a) => ({
    id: `action:${a}`,
    group: "actions",
    label: labels.action(a),
    keywords: labels.actionKeywords(a),
    run: { kind: "action", action: a },
  }));
  const linkCommands: StaticCommand[] = [
    {
      id: "link:bank",
      group: "actions",
      label: labels.links.bank,
      keywords: ["conectar", "connect", "banco", "bank", "vincular", "link"],
      run: { kind: "href", href: "/settings/bank" },
    },
    {
      id: "link:coach",
      group: "actions",
      label: labels.links.coach,
      keywords: ["preguntar", "ask", "coach", "chat", "asesor"],
      run: { kind: "href", href: "/advisor?tab=chat" },
    },
    {
      id: "link:import",
      group: "actions",
      label: labels.links.import,
      keywords: SECTION_SYNONYMS["/import"] ?? [],
      run: { kind: "href", href: "/import" },
    },
  ];

  const cards = opts.settingsCards;
  const shown = (a: SettingsAnchor) => {
    if (a === "llm") return cards.llm;
    if (a === "digest") return cards.digest;
    if (a === "people") return cards.people === true;
    if (a === "backup") return cards.backup !== false;
    return true;
  };
  const settings: StaticCommand[] = SETTINGS_ANCHORS.filter(shown).map((a) => ({
    id: `settings:${a}`,
    group: "settings",
    label: labels.settings(a),
    hint: labels.settingsHub,
    keywords: SETTINGS_SYNONYMS[a],
    run: { kind: "href", href: `/settings#${a}` },
  }));

  return [...sections, ...actionCommands, ...linkCommands, ...settings];
}
