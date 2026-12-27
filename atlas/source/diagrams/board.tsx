import {
  AppWindow,
  Bot,
  Brain,
  BriefcaseBusiness,
  CandlestickChart,
  Clock3,
  Database,
  FileCog,
  KeyRound,
  Landmark,
  LayoutTemplate,
  Mail,
  MousePointerClick,
  Plug,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { Files } from "../lib/blocks";
import { box, Diagram, Edge, Group, Node } from "../lib/diagram";
import { Rich, type Text, useWords, type Words } from "../lib/text";

interface Panel {
  id: string;
  title: Words;
  what: Text;
  why: Text;
  files: readonly string[];
}

const PANELS: readonly Panel[] = [
  {
    id: "board-ui",
    title: { en: "Screens", es: "Pantallas" },
    what: {
      en: "What you see and touch: React components painted with the Tides design system. Most of the page arrives as finished HTML; only the parts that react to you (a chart you scrub, a form, the ⌘K search) carry JavaScript.",
      es: "Lo que ves y tocas: componentes de React pintados con el sistema de diseño Tides. Casi toda la página llega como HTML terminado; solo llevan JavaScript las partes que reaccionan a ti (un gráfico que recorres con el dedo, un formulario, el buscador ⌘K).",
    },
    why: {
      en: "Less code in the browser means faster pages and fewer places for private data to end up.",
      es: "Menos código en el navegador significa páginas más rápidas y menos sitios donde puedan acabar datos privados.",
    },
    files: ["src/components/", "src/app/(app)/"],
  },
  {
    id: "board-stores",
    title: { en: "Small client state", es: "Estado del cliente" },
    what: {
      en: "Two tiny stores remember things that belong to this browser: whether amounts are blurred, and which currency they are shown in. Everything else lives in the database.",
      es: "Dos almacenes diminutos recuerdan lo que pertenece a este navegador: si los importes están difuminados y en qué moneda se muestran. Todo lo demás vive en la base de datos.",
    },
    why: {
      en: "If the server owns the data, the browser never has a stale copy to keep in step.",
      es: "Si el servidor es el dueño de los datos, el navegador nunca tiene una copia vieja que sincronizar.",
    },
    files: ["src/lib/privacy/", "src/lib/currency/"],
  },
  {
    id: "board-pwa",
    title: { en: "Installable app", es: "App instalable" },
    what: {
      en: "A manifest and a service worker let you install the app on a phone. The worker stores only static files without data: app pages and `/api` answers are never cached.",
      es: "Un manifiesto y un service worker permiten instalar la app en el móvil. El worker guarda solo archivos estáticos sin datos: las páginas de la app y las respuestas de `/api` nunca se cachean.",
    },
    why: {
      en: "A cached page of balances on a shared phone would be a leak, so there isn't one.",
      es: "Una página de saldos cacheada en un móvil compartido sería una fuga, así que no existe.",
    },
    files: ["public/sw.js", "public/manifest.json"],
  },
  {
    id: "board-proxy",
    title: { en: "The front gate", es: "La puerta de entrada" },
    what: {
      en: "Every request passes through `proxy.ts` first. Without a session cookie you are sent to `/lock`. It also creates a one-time code (a nonce) for each response, and the browser runs only the scripts that carry it.",
      es: "Toda petición pasa primero por `proxy.ts`. Sin cookie de sesión, te envía a `/lock`. Además crea un código de un solo uso (un nonce) para cada respuesta, y el navegador ejecuta solo los scripts que lo llevan.",
    },
    why: {
      en: "One gate is easier to get right than a check on every page. The pages still check the session again: the gate only looks for the cookie, not for who it belongs to.",
      es: "Una sola puerta es más fácil de hacer bien que un control en cada página. Aun así, las páginas vuelven a comprobar la sesión: la puerta solo mira que haya cookie, no de quién es.",
    },
    files: ["src/proxy.ts"],
  },
  {
    id: "board-pages",
    title: { en: "Pages that read", es: "Páginas que leen" },
    what: {
      en: "Each page is an async React Server Component: a function that runs on the server, queries the database and returns HTML. There is no JSON endpoint in between.",
      es: "Cada página es un React Server Component asíncrono: una función que se ejecuta en el servidor, consulta la base de datos y devuelve HTML. No hay un endpoint JSON por el medio.",
    },
    why: {
      en: "An endpoint that doesn't exist can't be attacked, and the sensitive query never leaves the server.",
      es: "Un endpoint que no existe no se puede atacar, y la consulta sensible nunca sale del servidor.",
    },
    files: ["src/app/(app)/page.tsx", "src/app/(app)/layout.tsx"],
  },
  {
    id: "board-actions",
    title: { en: "Actions that write", es: "Acciones que escriben" },
    what: {
      en: "Changing a category or adding a goal calls a Server Action: a server function a form can call directly. Each one works out who you are from the session, refuses read-only guests, checks the input with zod and then writes.",
      es: "Cambiar una categoría o añadir una meta llama a una Server Action: una función del servidor que un formulario puede invocar directamente. Cada una deduce quién eres por la sesión, rechaza a los invitados de solo lectura, valida la entrada con zod y después escribe.",
    },
    why: {
      en: "The browser never says which user it is acting for, so it can't lie about it.",
      es: "El navegador nunca dice para qué usuario actúa, así que no puede mentir.",
    },
    files: ["src/lib/transactions/actions.ts", "src/lib/auth/session.ts"],
  },
  {
    id: "board-api",
    title: { en: "The few API routes", es: "Las pocas rutas API" },
    what: {
      en: "Plain HTTP endpoints exist only where pages and actions can't help: streaming the coach's answer, downloading and restoring backups, sign-in callbacks, scheduled jobs, exchange rates and a health check.",
      es: "Solo hay endpoints HTTP donde las páginas y las acciones no llegan: transmitir la respuesta del coach, descargar y restaurar copias, los retornos del inicio de sesión, las tareas programadas, los tipos de cambio y un control de salud.",
    },
    why: {
      en: "The framework protects actions from forged requests, but not these routes, so the ones that write carry their own guard.",
      es: "El framework protege las acciones de peticiones falsificadas, pero no estas rutas, así que las que escriben llevan su propia protección.",
    },
    files: ["src/app/api/advisor/chat/route.ts", "src/lib/security/csrf.ts"],
  },
  {
    id: "board-auth",
    title: { en: "Identity and keys", es: "Identidad y claves" },
    what: {
      en: "Answers two questions for everyone else: who is this, and which key opens their secrets? It covers the PIN, sessions, Google, Microsoft and GitHub sign-in, and encryption.",
      es: "Responde dos preguntas para todos los demás: ¿quién es?, ¿y qué clave abre sus secretos? Cubre el PIN, las sesiones, el acceso con Google, Microsoft y GitHub, y el cifrado.",
    },
    why: {
      en: "Both ways of signing in end in the same object, so the rest of the app doesn't know which one you used.",
      es: "Las dos formas de entrar terminan en el mismo objeto, así que el resto de la app no sabe cuál usaste.",
    },
    files: ["src/lib/auth/", "src/lib/crypto.ts"],
  },
  {
    id: "board-money",
    title: { en: "Everyday money", es: "El dinero del día a día" },
    what: {
      en: "Imports transactions, removes duplicates, puts each one in a category, and derives the rest: subscriptions, transfers between your own accounts, trips, budgets, debts, forecasts and insights.",
      es: "Importa los movimientos, quita duplicados, pone a cada uno en su categoría y deduce el resto: suscripciones, transferencias entre tus cuentas, viajes, presupuestos, deudas, previsiones y avisos.",
    },
    why: {
      en: "It's arithmetic you can check by hand, not a trained model. In a money app, a number you can't explain is a number you won't trust.",
      es: "Es aritmética que puedes comprobar a mano, no un modelo entrenado. En una app de dinero, un número que no se puede explicar es un número en el que no se confía.",
    },
    files: ["src/lib/ingest/pipeline.ts", "src/lib/categorize/", "src/lib/insights/engine.ts"],
  },
  {
    id: "board-invest",
    title: { en: "Investments", es: "Inversiones" },
    what: {
      en: "A ledger of what you bought and sold, plus an advisor that proposes a plan for three risk levels and watches what you hold.",
      es: "Un libro de lo que compraste y vendiste, más un asesor que propone un plan para tres niveles de riesgo y vigila lo que tienes.",
    },
    why: {
      en: "Rules and arithmetic set every weight. The AI gives opinions and explanations, and code checks both.",
      es: "Las reglas y la aritmética fijan cada peso. La IA da opiniones y explicaciones, y el código comprueba ambas.",
    },
    files: ["src/lib/investments/"],
  },
  {
    id: "board-gateway",
    title: { en: "The AI gateway", es: "La pasarela de IA" },
    what: {
      en: "The only file allowed to call a language model. It checks which model you chose, that you agreed to it, and that you are within your limits.",
      es: "El único archivo que puede llamar a un modelo de lenguaje. Comprueba qué modelo elegiste, que diste tu consentimiento y que no superas tus límites.",
    },
    why: {
      en: "The linter fails if any other file imports a model library, so nobody can skip those checks by accident.",
      es: "El linter falla si otro archivo importa una librería de modelos, así que nadie puede saltarse esas comprobaciones sin querer.",
    },
    files: ["src/lib/llm/gateway.ts", "src/lib/redact.ts", "biome.json"],
  },
  {
    id: "board-jobs",
    title: { en: "Background jobs", es: "Tareas en segundo plano" },
    what: {
      en: "At home, a scheduler inside the server refreshes prices and news, reviews holdings, runs the nightly analysis and saves a weekly backup. In the cloud, two timed calls recompute the derived data and send the email digest.",
      es: "En casa, un planificador dentro del servidor actualiza precios y noticias, revisa tus posiciones, hace el análisis nocturno y guarda una copia semanal. En la nube, dos llamadas programadas recalculan los datos derivados y envían el resumen por correo.",
    },
    why: {
      en: "Cloud functions sleep between requests, so a clock inside the server only works at home.",
      es: "Las funciones en la nube se duermen entre peticiones, así que un reloj dentro del servidor solo funciona en casa.",
    },
    files: ["src/instrumentation.ts", "src/lib/investments/scheduler/", "src/lib/cron/jobs.ts"],
  },
  {
    id: "board-db",
    title: { en: "The database", es: "La base de datos" },
    what: {
      en: "One SQLite file on your disk or, in hosted mode, the same thing at Turso. Every part of the server reads and writes it, always filtered by the signed-in user.",
      es: "Un archivo SQLite en tu disco o, en modo alojado, lo mismo en Turso. Todas las partes del servidor lo leen y escriben, siempre filtrando por el usuario que ha entrado.",
    },
    why: {
      en: "A household doesn't need a database server. A file has nothing to run, and you can back it up.",
      es: "Un hogar no necesita un servidor de base de datos. Un archivo no hay que administrarlo, y se puede copiar.",
    },
    files: ["src/db/schema.ts", "src/db/client.ts"],
  },
  {
    id: "board-banks",
    title: { en: "Bank data", es: "Datos bancarios" },
    what: {
      en: "GoCardless and TrueLayer connect to banks under Europe's Open Banking rules (PSD2) and hand over balances and transactions.",
      es: "GoCardless y TrueLayer se conectan a los bancos con las reglas europeas de banca abierta (PSD2) y entregan saldos y movimientos.",
    },
    why: {
      en: "The app asks only for permission to read. It couldn't move your money even if someone took control of it.",
      es: "La app solo pide permiso para leer. No podría mover tu dinero ni aunque alguien tomara su control.",
    },
    files: ["src/lib/gocardless/", "src/lib/truelayer/"],
  },
  {
    id: "board-market",
    title: { en: "Market data", es: "Datos de mercado" },
    what: {
      en: "Prices from EODHD, exchange rates from the European Central Bank, US rates from FRED, company filings from the SEC and headlines from Google News.",
      es: "Precios de EODHD, tipos de cambio del Banco Central Europeo, tipos de EE. UU. de FRED, cuentas de empresas de la SEC y titulares de Google News.",
    },
    why: {
      en: "They receive symbols and fixed search terms, never amounts. EODHD does learn which symbols you follow.",
      es: "Reciben símbolos y búsquedas fijas, nunca importes. EODHD sí sabe qué símbolos sigues.",
    },
    files: ["src/lib/investments/providers/http.ts"],
  },
  {
    id: "board-models",
    title: { en: "AI models", es: "Modelos de IA" },
    what: {
      en: "Ollama runs on your own computer. Claude, OpenAI and Gemini run in the cloud. You choose one in Settings.",
      es: "Ollama funciona en tu propio ordenador. Claude, OpenAI y Gemini, en la nube. Eliges uno en Ajustes.",
    },
    why: {
      en: "Whichever you pick, text from your bank has its account numbers, emails and phone numbers masked first. What you type to the coach goes as you wrote it.",
      es: "Elijas el que elijas, en el texto de tu banco se ocultan antes números de cuenta, correos y teléfonos. Lo que escribes al coach va tal cual.",
    },
    files: ["src/lib/llm/provider.ts"],
  },
  {
    id: "board-mail",
    title: { en: "Email", es: "Correo" },
    what: {
      en: "Resend delivers an optional summary of your insights, in hosted mode only.",
      es: "Resend envía un resumen opcional de tus avisos, solo en modo alojado.",
    },
    why: {
      en: "It needs two switches on: a key on the server and your own opt-in. Investment alerts are never included.",
      es: "Necesita dos interruptores: una clave en el servidor y tu propio permiso. Las alertas de inversión nunca se incluyen.",
    },
    files: ["src/lib/digest/deliver.ts"],
  },
];

const B = {
  ui: box(36, 52, 328, 62),
  stores: box(376, 52, 328, 62),
  pwa: box(716, 52, 328, 62),
  browser: box(20, 14, 1040, 116),
  proxy: box(36, 222, 1008, 60),
  pages: box(36, 326, 328, 64),
  actions: box(376, 326, 328, 64),
  api: box(716, 326, 328, 64),
  lib: box(32, 430, 1016, 142),
  auth: box(44, 464, 186, 94),
  money: box(260, 464, 182, 94),
  invest: box(456, 464, 182, 94),
  gateway: box(652, 464, 182, 94),
  jobs: box(848, 464, 188, 94),
  db: box(44, 650, 186, 84),
  banks: box(260, 650, 182, 84),
  market: box(456, 650, 182, 84),
  models: box(652, 650, 182, 84),
  mail: box(848, 650, 188, 84),
};

/** The whole system on one board. A box opens its card underneath. */
export function SystemBoard() {
  const w = useWords();
  return (
    <div data-panels="board-proxy" className="space-y-4">
      <Diagram
        id="system-board"
        w={1080}
        h={790}
        title={{ en: "The system design board", es: "El plano del sistema" }}
        desc={{
          en: "Read it top to bottom: your browser talks only to the app's server; the server does the work and is the only part that talks to anyone else. Select any box to read what it does and why it exists.",
          es: "Se lee de arriba abajo: tu navegador habla solo con el servidor de la app; el servidor hace el trabajo y es la única parte que habla con otros. Elige una caja para leer qué hace y por qué existe.",
        }}
      >
        <Group at={B.browser} label={{ en: "Your browser", es: "Tu navegador" }} tone="you" />
        <Node
          at={B.ui}
          icon={AppWindow}
          tone="you"
          target="board-ui"
          title={{ en: "Screens", es: "Pantallas" }}
          sub={{ en: "React 19 and the Tides design", es: "React 19 y el diseño Tides" }}
        />
        <Node
          at={B.stores}
          icon={Wallet}
          tone="you"
          target="board-stores"
          title={{ en: "Small client state", es: "Estado del cliente" }}
          sub={{ en: "Privacy blur, display currency", es: "Difuminado, moneda visible" }}
        />
        <Node
          at={B.pwa}
          icon={Smartphone}
          tone="you"
          target="board-pwa"
          title={{ en: "Installable app", es: "App instalable" }}
          sub={{ en: "Service worker, no cached data", es: "Service worker, sin datos en caché" }}
        />

        <Group
          at={box(20, 184, 1040, 402)}
          label={{ en: "The app's server · Next.js 16", es: "El servidor de la app · Next.js 16" }}
          tone="server"
        />
        <Edge
          a={B.browser}
          b={B.proxy}
          sides="bt"
          tone="server"
          flow
          both
          labelRoom={420}
          labelAt={0.3}
          label={{
            en: "Pages, actions and a few /api calls. Nothing else.",
            es: "Páginas, acciones y unas pocas llamadas a /api. Nada más.",
          }}
        />
        <Node
          at={B.proxy}
          icon={ShieldCheck}
          tone="server"
          target="board-proxy"
          title={{ en: "The front gate: proxy.ts", es: "La puerta de entrada: proxy.ts" }}
          sub={{
            en: "Is there a session? If not, to the lock screen. If so, a fresh security code for this response.",
            es: "¿Hay sesión? Si no, a la pantalla de bloqueo. Si la hay, un código de seguridad nuevo para esta respuesta.",
          }}
        />
        {[B.pages, B.actions, B.api].map((door) => (
          <Edge
            key={door.x}
            a={box(door.x, B.proxy.y, door.w, B.proxy.h)}
            b={door}
            sides="bt"
            tone="server"
          />
        ))}
        <Node
          at={B.pages}
          icon={LayoutTemplate}
          tone="server"
          target="board-pages"
          title={{ en: "Pages that read", es: "Páginas que leen" }}
          sub="React Server Components"
        />
        <Node
          at={B.actions}
          icon={MousePointerClick}
          tone="server"
          target="board-actions"
          title={{ en: "Actions that write", es: "Acciones que escriben" }}
          sub="Server Actions"
        />
        <Node
          at={B.api}
          icon={Plug}
          tone="server"
          target="board-api"
          title={{ en: "The few API routes", es: "Las pocas rutas API" }}
          sub={{ en: "Chat stream, backups, sign-in, jobs", es: "Chat, copias, acceso, tareas" }}
        />
        {[B.pages, B.actions, B.api].map((door) => (
          <Edge
            key={door.x}
            a={door}
            b={box(door.x, B.lib.y, door.w, B.lib.h)}
            sides="bt"
            tone="server"
          />
        ))}
        <Group
          at={B.lib}
          label={{ en: "Business logic · src/lib", es: "Lógica de negocio · src/lib" }}
          tone="server"
          dashed
        />
        <Node
          at={B.auth}
          icon={KeyRound}
          tone="safe"
          target="board-auth"
          title={{ en: "Identity and keys", es: "Identidad y claves" }}
          sub={{ en: "PIN, sessions, encryption", es: "PIN, sesiones, cifrado" }}
        />
        <Node
          at={B.money}
          icon={BriefcaseBusiness}
          tone="bank"
          target="board-money"
          title={{ en: "Everyday money", es: "Dinero diario" }}
          sub={{ en: "Import, sort, find patterns", es: "Importa, ordena, busca patrones" }}
        />
        <Node
          at={B.invest}
          icon={CandlestickChart}
          tone="market"
          target="board-invest"
          title={{ en: "Investments", es: "Inversiones" }}
          sub={{ en: "Ledger, plans, alerts", es: "Libro, planes, alertas" }}
        />
        <Node
          at={B.gateway}
          icon={Brain}
          tone="ai"
          target="board-gateway"
          title={{ en: "AI gateway", es: "Pasarela de IA" }}
          sub={{ en: "The only door to a model", es: "La única puerta a un modelo" }}
        />
        <Node
          at={B.jobs}
          icon={Clock3}
          tone="plain"
          target="board-jobs"
          title={{ en: "Background jobs", es: "Tareas de fondo" }}
          sub={{ en: "Scheduler and cron", es: "Planificador y cron" }}
        />

        <Group
          at={box(28, 634, 218, 136)}
          label={{ en: "Your data", es: "Tus datos" }}
          tone="data"
          below
        />
        <Group
          below
          at={box(252, 634, 800, 136)}
          label={{
            en: "Outside services, reached only by the server",
            es: "Servicios externos, a los que solo llega el servidor",
          }}
          tone="out"
          dashed
        />
        <Edge
          a={B.auth}
          b={B.db}
          sides="bt"
          tone="data"
          flow
          both
          labelAt={0.42}
          label={{ en: "always by user", es: "siempre por usuario" }}
        />
        <Edge
          a={B.money}
          b={B.banks}
          sides="bt"
          tone="bank"
          labelAt={0.42}
          label={{ en: "read only", es: "solo lectura" }}
        />
        <Edge
          a={B.invest}
          b={B.market}
          sides="bt"
          tone="market"
          labelAt={0.42}
          label={{ en: "symbols, no amounts", es: "símbolos, sin importes" }}
          labelRoom={160}
        />
        <Edge
          a={B.gateway}
          b={B.models}
          sides="bt"
          tone="ai"
          labelAt={0.42}
          label={{ en: "bank text, masked", es: "texto con datos ocultos" }}
        />
        <Edge
          a={B.jobs}
          b={B.mail}
          sides="bt"
          tone="plain"
          labelAt={0.42}
          label={{ en: "if you opt in", es: "si lo permites" }}
        />
        <Node
          at={B.db}
          icon={Database}
          tone="data"
          target="board-db"
          title={{ en: "Database", es: "Base de datos" }}
          sub={{ en: "A SQLite file, or Turso", es: "Archivo SQLite, o Turso" }}
        />
        <Node
          at={B.banks}
          icon={Landmark}
          tone="bank"
          target="board-banks"
          title={{ en: "Bank data", es: "Datos bancarios" }}
          sub="GoCardless, TrueLayer"
        />
        <Node
          at={B.market}
          icon={FileCog}
          tone="market"
          target="board-market"
          title={{ en: "Market data", es: "Datos de mercado" }}
          sub={{ en: "EODHD, ECB, FRED, SEC", es: "EODHD, BCE, FRED, SEC" }}
        />
        <Node
          at={B.models}
          icon={Bot}
          tone="ai"
          target="board-models"
          title={{ en: "AI models", es: "Modelos de IA" }}
          sub={{ en: "Ollama, Claude, OpenAI, Gemini", es: "Ollama, Claude, OpenAI, Gemini" }}
        />
        <Node
          at={B.mail}
          icon={Mail}
          tone="plain"
          target="board-mail"
          title={{ en: "Email", es: "Correo" }}
          sub="Resend"
        />
      </Diagram>
      {PANELS.map((p) => (
        <section
          key={p.id}
          id={p.id}
          data-panel=""
          className="scroll-mt-24 scroll-mb-6 space-y-3 rounded-card glass p-6"
        >
          <h3 className="text-title text-ink-1">{w(p.title)}</h3>
          <p className="atlas-prose">
            <Rich>{p.what}</Rich>
          </p>
          <p className="atlas-prose">
            <strong>{w({ en: "Why: ", es: "Por qué: " })}</strong>
            <Rich>{p.why}</Rich>
          </p>
          <Files paths={p.files} />
        </section>
      ))}
    </div>
  );
}
