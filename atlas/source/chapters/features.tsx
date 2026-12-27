import { LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { HubIcon } from "@/components/shell/hub-icon";
import { HUBS } from "@/components/shell/hubs";
import { Bullets, Cards, DataTable, Demo, Files, H, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { SampleAccounts, SampleHero, SampleMonth, SampleSpending } from "../lib/sample";
import { Rich, type Text } from "../lib/text";

/** One line per page of the app. A page without one fails the build. */
const PAGES: Readonly<Record<string, Text>> = {
  "/": {
    en: "Net worth, this month, accounts, budgets and what needs your attention.",
    es: "Patrimonio, este mes, cuentas, presupuestos y lo que pide tu atención.",
  },
  "/transactions": {
    en: "Every payment, searchable, with its category. Export to CSV or PDF.",
    es: "Todos los pagos, con buscador y categoría. Se exportan a CSV o PDF.",
  },
  "/banks": {
    en: "Accounts, manual assets, debts and their payoff plan, interest earned.",
    es: "Cuentas, bienes añadidos a mano, deudas con su plan de pago e intereses.",
  },
  "/subscriptions": {
    en: "What repeats, what it costs a month, what renews next, what went up.",
    es: "Lo que se repite, cuánto cuesta al mes, qué se renueva y qué ha subido.",
  },
  "/travels": {
    en: "Trips found in your payments, on a map and a timeline.",
    es: "Viajes encontrados en tus pagos, en un mapa y una línea de tiempo.",
  },
  "/import": {
    en: "Bring in a CSV or Excel statement, add a payment by hand, undo an import.",
    es: "Trae un extracto CSV o Excel, añade un pago a mano o deshaz una importación.",
  },
  "/categories": {
    en: "A monthly limit per category, and how fast you're using it.",
    es: "Un límite mensual por categoría y a qué ritmo lo gastas.",
  },
  "/goals": {
    en: "Savings targets with a deadline and a gauge that fills up.",
    es: "Metas de ahorro con fecha y un medidor que se va llenando.",
  },
  "/predictions": {
    en: "The next months, built from sums you can open and check.",
    es: "Los próximos meses, hechos con sumas que puedes abrir y comprobar.",
  },
  "/opportunities": {
    en: "Ways to save, each with its amount worked out from your own figures.",
    es: "Formas de ahorrar, cada una con su importe calculado con tus cifras.",
  },
  "/investments": {
    en: "What you hold, what it really earned, a plan by risk level, and alerts.",
    es: "Lo que tienes, lo que ha ganado de verdad, un plan por nivel de riesgo y alertas.",
  },
  "/advisor": {
    en: "A daily brief and a chat that knows your figures.",
    es: "Un resumen diario y un chat que conoce tus cifras.",
  },
};

function HubMap() {
  const t = useTranslations();
  return (
    <div className="gap-4 sm:columns-2 xl:columns-3">
      {HUBS.map((hub) => (
        <article
          key={hub.id}
          data-hub={hub.id}
          className="mb-4 break-inside-avoid overflow-hidden rounded-group border border-stroke bg-abyss"
        >
          <div className="h-full space-y-4 bg-tide p-5">
            <h3 className="flex items-center gap-3 text-title text-ink-1">
              <span className="flex size-10 items-center justify-center rounded-control bg-glass-3 text-hub-accent">
                <HubIcon name={hub.icon} className="size-5" />
              </span>
              {t(hub.label)}
            </h3>
            <ul className="list-none space-y-3 p-0">
              {hub.sections.map((s) => {
                const about = PAGES[s.href];
                if (!about) throw new Error(`features.tsx says nothing about ${s.href}`);
                return (
                  <li key={s.href} data-page={s.href}>
                    <p className="text-callout font-semibold text-ink-1">{t(s.label)}</p>
                    <p className="text-callout text-ink-2">
                      <Rich>{about}</Rich>
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        </article>
      ))}
    </div>
  );
}

export const features: Chapter = {
  slug: "features",
  part: "meet",
  icon: LayoutGrid,
  hub: "money",
  title: { en: "What it does", es: "Qué hace" },
  short: { en: "What it does", es: "Qué hace" },
  summary: {
    en: "Twelve pages in five places. Each place has its own colour, so you know where you are before you read a word.",
    es: "Doce páginas en cinco sitios. Cada sitio tiene su color, así que sabes dónde estás antes de leer una palabra.",
  },
  sections: [
    {
      id: "hubs",
      title: { en: "Five hubs", es: "Cinco zonas" },
      lead: {
        en: "Home, Money, Plan, Invest and Coach. Settings, language, theme and the lock sit behind your avatar.",
        es: "Inicio, Dinero, Plan, Invertir y Coach. Los ajustes, el idioma, el tema y el bloqueo están detrás de tu avatar.",
      },
      body: () => (
        <>
          <HubMap />
          <Files paths={["src/components/shell/hubs.ts"]} />
        </>
      ),
    },
    {
      id: "home",
      title: { en: "Home, piece by piece", es: "Inicio, pieza a pieza" },
      lead: {
        en: "Home answers four questions in the order people ask them: how much do I have, how is this month going, where is it going, and where is it all?",
        es: "Inicio responde cuatro preguntas en el orden en que se hacen: ¿cuánto tengo?, ¿cómo va el mes?, ¿adónde va? y ¿dónde está todo?",
      },
      body: () => (
        <>
          <H en="1. How much do I have?" es="1. ¿Cuánto tengo?" />
          <P
            en="One number, everything you own minus everything you owe, and the line of how it got there. In the app you drag along the line to read any day, or pick a range from a week to all of it."
            es="Un número, todo lo que tienes menos todo lo que debes, y la línea de cómo ha llegado hasta ahí. En la app recorres la línea con el dedo para leer cualquier día, o eliges un periodo, de una semana a todo."
          />
          <Demo
            still
            hub="home"
            label={{
              en: "The net worth hero from Home",
              es: "La cabecera de patrimonio de Inicio",
            }}
          >
            <SampleHero />
          </Demo>
          <H en="2. How is this month going?" es="2. ¿Cómo va este mes?" />
          <P
            en="Income, spending and what's left, then a staircase from one to the other. Below, this month's spending runs against last month's on the same day, because “I've spent €1,500” means little until you know whether that's early or late."
            es="Ingresos, gastos y lo que queda, y una escalera que lleva de uno a otro. Debajo, el gasto de este mes frente al del anterior en el mismo día, porque «he gastado 1.500 €» dice poco hasta que sabes si es pronto o tarde."
          />
          <Demo still hub="home" label={{ en: "The month card", es: "La tarjeta del mes" }}>
            <SampleMonth />
          </Demo>
          <H en="3. Where is it going?" es="3. ¿Adónde va?" />
          <P
            en="The biggest categories, and the budgets closest to their limit first. The small dashed tick on each bar is where you'd be if you spent evenly through the month."
            es="Las categorías más grandes, y primero los presupuestos más cerca de su límite. La marca discontinua de cada barra es donde estarías si gastaras igual cada día del mes."
          />
          <Demo still hub="home" label={{ en: "The spending card", es: "La tarjeta de gastos" }}>
            <SampleSpending />
          </Demo>
          <H en="4. Where is it all?" es="4. ¿Dónde está todo?" />
          <P
            en="Accounts are grouped by what the money is for, not by bank. The emergency fund gets a vessel that fills up to six months of spending."
            es="Las cuentas se agrupan por para qué es el dinero, no por banco. El fondo de emergencia tiene un recipiente que se llena hasta seis meses de gastos."
          />
          <Demo
            still
            hub="home"
            label={{ en: "Accounts, grouped by purpose", es: "Cuentas agrupadas por su propósito" }}
          >
            <SampleAccounts />
          </Demo>
          <Files paths={["src/app/(app)/page.tsx", "src/components/home/"]} />
        </>
      ),
    },
    {
      id: "money",
      title: { en: "Money: what happened", es: "Dinero: lo que ha pasado" },
      lead: {
        en: "Everything that came in and went out, and the patterns hiding in it.",
        es: "Todo lo que entró y salió, y los patrones que esconde.",
      },
      body: () => (
        <Cards
          items={[
            {
              title: { en: "Bank connections", es: "Conexión con bancos" },
              body: {
                en: "Through GoCardless or TrueLayer. A demo mode fills the app with invented data so you can look around without connecting anything.",
                es: "A través de GoCardless o TrueLayer. Un modo de demostración llena la app con datos inventados para que la recorras sin conectar nada.",
              },
              files: [
                "src/lib/gocardless/",
                "src/lib/truelayer/",
                "src/lib/providers/demo/seed.ts",
              ],
            },
            {
              title: { en: "File import", es: "Importar archivos" },
              body: {
                en: "Drop in a bank's CSV or Excel. If the format is unfamiliar, the AI works out which column is which, once, and the app remembers. Each upload can be undone as a whole.",
                es: "Suelta el CSV o Excel de un banco. Si el formato no se conoce, la IA averigua qué es cada columna, una sola vez, y la app lo recuerda. Cada subida se puede deshacer entera.",
              },
              files: ["src/lib/import/"],
            },
            {
              title: { en: "Categories that learn", es: "Categorías que aprenden" },
              body: {
                en: "Correct a shop once, choose “Always”, and it's never wrong again. Uncertain guesses wait in a review list.",
                es: "Corrige un comercio una vez, elige «Siempre», y no vuelve a fallar. Las dudas esperan en una lista de revisión.",
              },
              files: ["src/lib/categorize/"],
            },
            {
              title: { en: "Subscriptions", es: "Suscripciones" },
              body: {
                en: "Finds charges that repeat, adds up their monthly cost, shows the next renewals, and flags one that jumps 15% or more above its average.",
                es: "Encuentra los cargos que se repiten, suma su coste mensual, enseña las próximas renovaciones y avisa si uno sube un 15 % o más sobre su media.",
              },
              files: ["src/lib/recurring/"],
            },
            {
              title: { en: "Travels", es: "Viajes" },
              body: {
                en: "Payments abroad, or outside your home region, that fall close together become a trip with a city, dates and a total.",
                es: "Los pagos en el extranjero, o fuera de tu región, que caen cerca en el tiempo se convierten en un viaje con ciudad, fechas y total.",
              },
              files: ["src/lib/travels/detect.ts"],
            },
            {
              title: { en: "Debts and interest", es: "Deudas e intereses" },
              body: {
                en: "Give a debt its rate and minimum payment, and the app plans its payoff, most expensive first. Give an account its interest rate and it estimates what you'll earn.",
                es: "Pon a una deuda su interés y su cuota mínima, y la app planifica cómo pagarla, primero la más cara. Pon a una cuenta su interés y estima lo que ganarás.",
              },
              files: ["src/lib/debts/payoff.ts", "src/lib/interest/"],
            },
          ]}
        />
      ),
    },
    {
      id: "plan",
      title: { en: "Plan: what's coming", es: "Plan: lo que viene" },
      lead: {
        en: "Limits, targets and an honest look at the next few months.",
        es: "Límites, metas y una mirada honesta a los próximos meses.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**Budgets** compare what you've spent with the limit and with the day of the month.",
                es: "**Los presupuestos** comparan lo gastado con el límite y con el día del mes.",
              },
              {
                en: "**Goals** have a target, an optional deadline and a gauge. You update the saved amount yourself.",
                es: "**Las metas** tienen un objetivo, una fecha opcional y un medidor. Tú actualizas lo ahorrado.",
              },
              {
                en: "**Predictions** add up what's fixed, what's habitual and a typical month of everything else. Every layer can be opened.",
                es: "**Las previsiones** suman lo fijo, lo habitual y un mes normal de todo lo demás. Cada capa se puede abrir.",
              },
              {
                en: "**Opportunities** looks at five things: overlapping subscriptions, a category over its budget, what the next months add up to, whether each goal gets there at that pace, and what your emergency fund still needs. With too little data it says nothing.",
                es: "**Oportunidades** mira cinco cosas: suscripciones que se solapan, una categoría por encima de su presupuesto, cuánto suman los próximos meses, si cada meta llega a ese ritmo y qué le falta a tu fondo de emergencia. Con pocos datos, calla.",
              },
            ]}
          />
          <Files
            paths={["src/lib/predictions/forecast.ts", "src/lib/opportunities/opportunities.ts"]}
          />
        </>
      ),
    },
    {
      id: "invest",
      title: { en: "Invest: what you own", es: "Invertir: lo que tienes" },
      lead: {
        en: "A record of every buy and sell that tells you your real gain, fees and exchange rates included.",
        es: "Un registro de cada compra y venta que te dice tu ganancia real, con comisiones y cambio de moneda incluidos.",
      },
      body: () => (
        <>
          <P
            en="Four tabs. **Portfolio** shows what you hold today. **Ideas** proposes a plan for three risk levels. **History** splits past results by asset, month and year, with a tax estimate for Spain. **Alerts** says when something you hold needs a look, and why."
            es="Cuatro pestañas. **Cartera** enseña lo que tienes hoy. **Ideas** propone un plan para tres niveles de riesgo. **Historial** separa los resultados por activo, mes y año, con una estimación de impuestos para España. **Alertas** dice cuándo algo que tienes necesita atención, y por qué."
          />
          <Note kind="watch">
            {{
              en: "This is automated information, not regulated advice, and the app makes you acknowledge that before you record anything. The [Investments chapter](investments.html) explains how a plan is made.",
              es: "Es información automática, no asesoramiento regulado, y la app te pide que lo aceptes antes de registrar nada. El [capítulo de Inversiones](investments.html) explica cómo se hace un plan.",
            }}
          </Note>
        </>
      ),
    },
    {
      id: "coach",
      title: { en: "Coach: ask in your own words", es: "Coach: pregunta con tus palabras" },
      lead: {
        en: "A daily brief that comes to you, and a chat for when you have a question.",
        es: "Un resumen diario que viene a ti y un chat para cuando tienes una pregunta.",
      },
      body: () => (
        <P
          en="Ask “can I afford a week in Lisbon?” and it answers from a small, anonymous summary of your finances, not from general knowledge. When a picture says it better, it can draw one of your charts inside the conversation. The figures in that chart come from your database, not from the model."
          es="Pregunta «¿puedo permitirme una semana en Lisboa?» y responde con un resumen pequeño y anónimo de tus finanzas, no con generalidades. Cuando una imagen lo explica mejor, puede dibujar uno de tus gráficos dentro de la conversación. Las cifras de ese gráfico salen de tu base de datos, no del modelo."
        />
      ),
    },
    {
      id: "around",
      title: { en: "Around the hubs", es: "Alrededor de las zonas" },
      lead: {
        en: "Tools that work from any page.",
        es: "Herramientas que funcionan desde cualquier página.",
      },
      body: () => (
        <DataTable
          caption={{
            en: "Features available everywhere",
            es: "Funciones disponibles en todas partes",
          }}
          head={[
            { en: "Feature", es: "Función" },
            { en: "What it does", es: "Qué hace" },
          ]}
          rows={[
            [
              { en: "⌘K search", es: "Buscador ⌘K" },
              {
                en: "Jumps to any page, runs an action, or finds a payment, holding, account, goal or category. What you type isn't stored.",
                es: "Salta a cualquier página, ejecuta una acción o encuentra un pago, una posición, una cuenta, una meta o una categoría. Lo que escribes no se guarda.",
              },
            ],
            [
              { en: "Stories and monthly recap", es: "Historias y resumen mensual" },
              {
                en: "Insights as full-screen cards with a small chart each, and a short review of last month.",
                es: "Los avisos como tarjetas a pantalla completa con un pequeño gráfico, y un repaso breve del mes pasado.",
              },
            ],
            [
              { en: "Privacy mode", es: "Modo privado" },
              { en: "One tap blurs every amount.", es: "Un toque difumina todos los importes." },
            ],
            [
              { en: "Backup and restore", es: "Copia y restauración" },
              {
                en: "An encrypted copy of everything. Local installs also save one every week.",
                es: "Una copia cifrada de todo. Las instalaciones locales guardan además una cada semana.",
              },
            ],
            [
              { en: "Several people", es: "Varias personas" },
              {
                en: "Up to eight on one computer, each with a PIN and their own data. In the cloud, a guest can look around with sample data.",
                es: "Hasta ocho en un ordenador, cada una con su PIN y sus datos. En la nube, un invitado puede curiosear con datos de ejemplo.",
              },
            ],
          ]}
        />
      ),
    },
  ],
};
