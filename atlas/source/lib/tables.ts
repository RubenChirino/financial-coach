import type { Text } from "./text";

export interface TableNote {
  /** The table's name in the database. */
  name: string;
  about: Text;
  /** Whose rows these are. */
  scope: "person" | "shared";
}

export interface TableFamily {
  id: string;
  title: Text;
  tables: readonly TableNote[];
}

/** Every table. The atlas test compares this with src/db/schema.ts. */
export const TABLES: readonly TableFamily[] = [
  {
    id: "people",
    title: { en: "People and access", es: "Personas y acceso" },
    tables: [
      {
        name: "users",
        scope: "person",
        about: {
          en: "One row per person: PIN check or email, language, currency, chosen AI model, and their wrapped key.",
          es: "Una fila por persona: comprobación del PIN o correo, idioma, moneda, modelo de IA elegido y su clave envuelta.",
        },
      },
      {
        name: "sessions",
        scope: "person",
        about: {
          en: "Who is signed in now. Holds a fingerprint of the cookie, not the cookie.",
          es: "Quién ha entrado. Guarda una huella de la cookie, no la cookie.",
        },
      },
      {
        name: "provider_credentials",
        scope: "person",
        about: {
          en: "Bank-service keys typed in the app, encrypted.",
          es: "Claves de servicios bancarios escritas en la app, cifradas.",
        },
      },
      {
        name: "audit_log",
        scope: "shared",
        about: {
          en: "Meant for a trail of notable events. Nothing writes to it yet.",
          es: "Pensada para dejar rastro de sucesos importantes. Aún no la usa nada.",
        },
      },
    ],
  },
  {
    id: "banking",
    title: { en: "Accounts and payments", es: "Cuentas y pagos" },
    tables: [
      {
        name: "institutions",
        scope: "shared",
        about: { en: "Banks: name, logo, country.", es: "Bancos: nombre, logo, país." },
      },
      {
        name: "requisitions",
        scope: "person",
        about: {
          en: "A connection to a bank, with its permission and end date.",
          es: "Una conexión con un banco, con su permiso y fecha de fin.",
        },
      },
      {
        name: "accounts",
        scope: "person",
        about: {
          en: "Anything with a balance: bank, cash, investments, house, car, loan. Debts are negative.",
          es: "Todo lo que tiene saldo: banco, efectivo, inversiones, casa, coche, préstamo. Las deudas van en negativo.",
        },
      },
      {
        name: "account_link_choices",
        scope: "person",
        about: {
          en: "“Is this the same account as before?”, waiting for your answer.",
          es: "«¿Es la misma cuenta que antes?», a la espera de tu respuesta.",
        },
      },
      {
        name: "transactions",
        scope: "person",
        about: {
          en: "Every payment in and out: the heart of the app.",
          es: "Cada pago que entra o sale: el corazón de la app.",
        },
      },
      {
        name: "import_batches",
        scope: "person",
        about: {
          en: "One row per file you upload, so it can be undone.",
          es: "Una fila por archivo subido, para poder deshacerlo.",
        },
      },
      {
        name: "import_mappings",
        scope: "person",
        about: {
          en: "Which column means what in your bank's file.",
          es: "Qué significa cada columna del archivo de tu banco.",
        },
      },
      {
        name: "balance_history",
        scope: "person",
        about: {
          en: "Each account's balance, once a day. This draws net worth over time.",
          es: "El saldo de cada cuenta, una vez al día. Con esto se dibuja el patrimonio.",
        },
      },
      {
        name: "account_interest_rates",
        scope: "person",
        about: {
          en: "The interest an account pays, and since when.",
          es: "El interés que paga una cuenta, y desde cuándo.",
        },
      },
    ],
  },
  {
    id: "meaning",
    title: { en: "Meaning", es: "Significado" },
    tables: [
      {
        name: "categories",
        scope: "shared",
        about: {
          en: "Groceries, rent, transport… in both languages, the same for everyone.",
          es: "Supermercado, alquiler, transporte… en los dos idiomas, iguales para todos.",
        },
      },
      {
        name: "category_rules",
        scope: "shared",
        about: {
          en: "“This shop is that category.” Some are built in; yours carry your id and win.",
          es: "«Este comercio es esa categoría.» Algunas vienen de serie; las tuyas llevan tu id y ganan.",
        },
      },
      {
        name: "budgets",
        scope: "person",
        about: {
          en: "Your monthly limit for a category.",
          es: "Tu límite mensual para una categoría.",
        },
      },
      {
        name: "recurring_subscriptions",
        scope: "person",
        about: { en: "Charges and income that repeat.", es: "Cargos e ingresos que se repiten." },
      },
      { name: "goals", scope: "person", about: { en: "Savings targets.", es: "Metas de ahorro." } },
      {
        name: "insight_dismissals",
        scope: "person",
        about: {
          en: "Warnings you've dismissed. The warnings themselves are never stored.",
          es: "Avisos que has descartado. Los avisos en sí nunca se guardan.",
        },
      },
      {
        name: "insights",
        scope: "person",
        about: {
          en: "Retired: kept so old databases still open.",
          es: "Retirada: se conserva para que las bases antiguas sigan abriendo.",
        },
      },
      {
        name: "travel_city_labels",
        scope: "person",
        about: {
          en: "The city of each trip, guessed or typed by you.",
          es: "La ciudad de cada viaje, deducida o escrita por ti.",
        },
      },
      {
        name: "city_countries",
        scope: "shared",
        about: {
          en: "Which country a city is in, so the AI is asked only once.",
          es: "En qué país está una ciudad, para preguntar a la IA solo una vez.",
        },
      },
      {
        name: "investor_profiles",
        scope: "person",
        about: {
          en: "Your answers about age, horizon and risk.",
          es: "Tus respuestas sobre edad, plazo y riesgo.",
        },
      },
      {
        name: "advisor_conversations",
        scope: "person",
        about: { en: "Your chats with the coach.", es: "Tus conversaciones con el coach." },
      },
      {
        name: "advisor_messages",
        scope: "person",
        about: { en: "What was said in them.", es: "Lo que se dijo en ellas." },
      },
    ],
  },
  {
    id: "market",
    title: { en: "The market, the same for everyone", es: "El mercado, igual para todos" },
    tables: [
      {
        name: "invest_securities",
        scope: "shared",
        about: {
          en: "What an instrument is: a fund, a share, gold.",
          es: "Qué es un instrumento: un fondo, una acción, oro.",
        },
      },
      {
        name: "invest_listings",
        scope: "shared",
        about: {
          en: "Where it trades, in which currency, and its last price.",
          es: "Dónde cotiza, en qué moneda, y su último precio.",
        },
      },
      {
        name: "invest_price_bars",
        scope: "shared",
        about: {
          en: "Daily prices, exactly as traded.",
          es: "Precios diarios, tal como cotizaron.",
        },
      },
      {
        name: "invest_corporate_actions",
        scope: "shared",
        about: { en: "Splits and dividends.", es: "Splits y dividendos." },
      },
      {
        name: "invest_fx_rates",
        scope: "shared",
        about: { en: "Daily exchange rates.", es: "Tipos de cambio diarios." },
      },
      {
        name: "invest_macro_points",
        scope: "shared",
        about: {
          en: "Interest rates, inflation, credit.",
          es: "Tipos de interés, inflación, crédito.",
        },
      },
      {
        name: "invest_fundamentals",
        scope: "shared",
        about: {
          en: "Figures from companies' own filings.",
          es: "Cifras de las cuentas de las empresas.",
        },
      },
      {
        name: "invest_news",
        scope: "shared",
        about: { en: "Headlines, kept for 90 days.", es: "Titulares, guardados 90 días." },
      },
      {
        name: "invest_jobs",
        scope: "shared",
        about: {
          en: "The scheduler's diary: what ran, when, and what's next.",
          es: "La agenda del planificador: qué se hizo, cuándo, y qué toca.",
        },
      },
    ],
  },
  {
    id: "investing",
    title: { en: "Your investments", es: "Tus inversiones" },
    tables: [
      {
        name: "invest_transactions",
        scope: "person",
        about: {
          en: "The ledger: every buy, sell, dividend, fee and transfer.",
          es: "El libro: cada compra, venta, dividendo, comisión y traspaso.",
        },
      },
      {
        name: "invest_brokers",
        scope: "person",
        about: {
          en: "Your brokers and their order rules.",
          es: "Tus brókeres y sus reglas de compra.",
        },
      },
      {
        name: "invest_settings",
        scope: "person",
        about: {
          en: "Risk level, tax country and other preferences.",
          es: "Nivel de riesgo, país fiscal y otras preferencias.",
        },
      },
      {
        name: "invest_analyses",
        scope: "person",
        about: {
          en: "Each analysis: what the model was shown, answered and cost.",
          es: "Cada análisis: qué vio el modelo, qué respondió y cuánto costó.",
        },
      },
      {
        name: "invest_recommendations",
        scope: "person",
        about: {
          en: "What each plan advised. Never deleted.",
          es: "Qué aconsejó cada plan. Nunca se borra.",
        },
      },
      {
        name: "invest_alerts",
        scope: "person",
        about: {
          en: "Warnings about what you hold, with the evidence.",
          es: "Avisos sobre lo que tienes, con sus pruebas.",
        },
      },
      {
        name: "invest_journal",
        scope: "person",
        about: {
          en: "The advisor's memory: what was said and what you did.",
          es: "La memoria del asesor: qué se dijo y qué hiciste.",
        },
      },
    ],
  },
];
