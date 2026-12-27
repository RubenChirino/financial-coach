import {
  ArrowRight,
  Compass,
  CornerDownLeft,
  Languages,
  MousePointerClick,
  Receipt,
  Search,
  Sun,
} from "lucide-react";
import { AreaLine } from "@/components/charts/area-line";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import { Bullets, Cards, DataTable, Demo, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { SampleMonth, useMoney, wobble } from "../lib/sample";
import { type Text, useWords } from "../lib/text";

/** The search palette, drawn from its real behaviour (accents and case aside). */
function Palette() {
  const w = useWords();
  const m = useMoney();
  const rows = [
    { Icon: Compass, title: { en: "Travels", es: "Viajes" }, hint: { en: "Money", es: "Dinero" } },
    { Icon: Receipt, title: { en: "Trains to Lisbon", es: "Tren a Lisboa" }, hint: null },
    {
      Icon: Sun,
      title: { en: "Light theme", es: "Tema claro" },
      hint: { en: "Action", es: "Acción" },
    },
  ];
  return (
    <div className="mx-auto max-w-xl overflow-hidden rounded-group border border-stroke bg-sheet shadow-float">
      <div className="flex items-center gap-3 border-b border-stroke px-5 py-4 text-body text-ink-1">
        <Search aria-hidden className="size-5 text-ink-3" />
        <span>
          {w({ en: "tr", es: "vi" })}
          <span aria-hidden className="ml-px inline-block h-5 w-0.5 translate-y-1 bg-brand" />
        </span>
      </div>
      <ul className="list-none p-2">
        {rows.map(({ Icon, title, hint }, i) => (
          <li
            key={title.en}
            className={`flex items-center gap-3 rounded-control px-3 py-3 text-callout ${i === 0 ? "bg-glass-3 text-ink-1" : "text-ink-2"}`}
          >
            <Icon aria-hidden className="size-4.5 text-hub-accent" />
            <span className="min-w-0 flex-1 truncate">{w(title)}</span>
            {hint ? (
              <span className="text-caption text-ink-3">{w(hint)}</span>
            ) : (
              <Money cents={-4_250} {...m} />
            )}
            {i === 0 ? <CornerDownLeft aria-hidden className="size-4 text-ink-3" /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One insight as a full-screen card. */
function Story() {
  const w = useWords();
  return (
    <div className="mx-auto flex h-120 w-full max-w-72 flex-col overflow-hidden rounded-sheet border border-stroke bg-abyss shadow-float">
      <div className="flex h-full flex-col bg-tide p-5">
        <div aria-hidden className="flex gap-1.5">
          {[1, 0.45, 0, 0].map((v, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: four fixed bars
            <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-glass-3">
              <span className="block h-full bg-ink-1" style={{ width: `${v * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="mt-8 space-y-3">
          <p className="text-callout text-ink-2">{w({ en: "Price up", es: "Ha subido" })}</p>
          <p className="text-title text-ink-1">
            {w({
              en: "Your gym charged 18% more than usual",
              es: "Tu gimnasio cobró un 18 % más de lo normal",
            })}
          </p>
        </div>
        <div className="mt-auto space-y-5">
          <AreaLine values={wobble(10, 2_990, 3_020, 0).concat([3_530])} tone="warn" height={110} />
          <span className="flex h-11 items-center justify-center gap-2 rounded-full bg-brand text-callout font-semibold text-brand-ink">
            {w({ en: "See subscriptions", es: "Ver suscripciones" })}
            <ArrowRight aria-hidden className="size-4" />
          </span>
        </div>
      </div>
    </div>
  );
}

function PrivacyButton() {
  const w = useWords();
  return (
    <div className="space-y-4">
      <button
        type="button"
        data-privacy-toggle=""
        aria-pressed="false"
        className="inline-flex h-10 cursor-pointer items-center rounded-full bg-brand px-5 text-callout font-semibold text-brand-ink hover:bg-brand-strong"
      >
        {w({ en: "Blur the amounts", es: "Difuminar los importes" })}
      </button>
      <div inert>
        <SampleMonth />
      </div>
    </div>
  );
}

function TwoLanguages() {
  const w = useWords();
  const rows: readonly { name: Text; locale: "es-ES" | "en-GB"; date: string; plural: string }[] = [
    {
      name: { en: "Spanish", es: "Español" },
      locale: "es-ES",
      date: "20 dic 2026",
      plural: "1 cuenta · 3 cuentas",
    },
    {
      name: { en: "English", es: "Inglés" },
      locale: "en-GB",
      date: "20 Dec 2026",
      plural: "1 account · 3 accounts",
    },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {rows.map((r) => (
        <GlassCard key={r.locale} className="space-y-2">
          <p className="text-callout text-ink-2">{w(r.name)}</p>
          <p className="text-display text-ink-1">
            <Money cents={1_234_550} currency="EUR" intlLocale={r.locale} />
          </p>
          <p className="text-callout text-ink-2">{r.date}</p>
          <p className="text-callout text-ink-2">{r.plural}</p>
        </GlassCard>
      ))}
    </div>
  );
}

export const ux: Chapter = {
  slug: "ux",
  part: "looks",
  icon: MousePointerClick,
  hub: "coach",
  title: { en: "How it feels to use", es: "Cómo es usarla" },
  short: { en: "UX patterns", es: "Patrones de UX" },
  summary: {
    en: "The habits that repeat across the app, so that learning one page teaches you the rest.",
    es: "Las costumbres que se repiten en toda la app, para que aprender una página te enseñe las demás.",
  },
  sections: [
    {
      id: "layers",
      title: { en: "Glance, look, study", es: "Ver, mirar, estudiar" },
      lead: {
        en: "Each page works at three depths. You choose how far to go.",
        es: "Cada página funciona a tres profundidades. Tú eliges hasta dónde llegar.",
      },
      body: () => (
        <DataTable
          caption={{ en: "Three depths of every page", es: "Tres profundidades de cada página" }}
          head={[
            { en: "You have", es: "Tienes" },
            { en: "You get", es: "Obtienes" },
            { en: "Example", es: "Ejemplo" },
          ]}
          rows={[
            [
              { en: "Two seconds", es: "Dos segundos" },
              { en: "One figure and its direction", es: "Una cifra y hacia dónde va" },
              { en: "Net worth, up this month", es: "Patrimonio, sube este mes" },
            ],
            [
              { en: "Half a minute", es: "Medio minuto" },
              { en: "The shape: a chart, a few cards", es: "La forma: un gráfico, unas tarjetas" },
              { en: "Rent took a third", es: "El alquiler se llevó un tercio" },
            ],
            [
              { en: "An evening", es: "Una tarde" },
              {
                en: "Every payment, and how each sum was made",
                es: "Cada pago, y cómo se hizo cada suma",
              },
              { en: "Open a layer of the forecast", es: "Abrir una capa de la previsión" },
            ],
          ]}
        />
      ),
    },
    {
      id: "search",
      title: { en: "⌘K: go anywhere", es: "⌘K: ir a cualquier parte" },
      lead: {
        en: "Type two letters and press Enter. It finds pages, actions and your own data.",
        es: "Escribe dos letras y pulsa Intro. Encuentra páginas, acciones y tus propios datos.",
      },
      body: () => (
        <>
          <Demo
            still
            drawn
            hub="money"
            label={{
              en: "The palette. Open the app and press ⌘K for the real one",
              es: "El buscador. Abre la app y pulsa ⌘K para ver el real",
            }}
          >
            <Palette />
          </Demo>
          <Bullets
            items={[
              {
                en: "**It forgives.** Capitals and accents don't matter, and synonyms work in both languages: “spending” finds Movimientos.",
                es: "**Perdona.** Dan igual mayúsculas y tildes, y los sinónimos valen en los dos idiomas: «spending» encuentra Movimientos.",
              },
              {
                en: "**It forgets.** What you type isn't stored, and a term sent to Transactions travels in memory, not in the address.",
                es: "**Olvida.** Lo que escribes no se guarda, y un término enviado a Movimientos viaja en memoria, no en la dirección.",
              },
            ]}
          />
          <Files
            paths={["src/components/command/command-palette.tsx", "src/lib/command/match.ts"]}
          />
        </>
      ),
    },
    {
      id: "stories",
      title: { en: "Stories: one thing at a time", es: "Historias: una cosa cada vez" },
      lead: {
        en: "A list of warnings feels like homework. The same warnings as cards, one per screen, feel like news.",
        es: "Una lista de avisos parece un deber. Los mismos avisos en tarjetas, una por pantalla, parecen noticias.",
      },
      body: () => (
        <>
          <Demo
            still
            drawn
            hub="money"
            label={{
              en: "A story, with one of the app's charts inside",
              es: "Una historia, con un gráfico de la app dentro",
            }}
          >
            <Story />
          </Demo>
          <P
            en="Each has one sentence, one small chart and one thing to do. The monthly recap works the same way. A “See all” list is there for people who prefer lists."
            es="Cada una tiene una frase, un gráfico pequeño y una cosa que hacer. El resumen mensual funciona igual. Hay una lista de «Ver todo» para quien prefiera listas."
          />
          <Files paths={["src/components/stories/story-viewer.tsx", "src/lib/recap/recap.ts"]} />
        </>
      ),
    },
    {
      id: "privacy",
      title: { en: "Privacy in public", es: "Privacidad en público" },
      lead: {
        en: "You're on a train and want to check one thing. The eye in the top bar hides every amount.",
        es: "Vas en el tren y quieres mirar una cosa. El ojo de la barra superior oculta todos los importes.",
      },
      body: () => (
        <>
          <Demo
            hub="home"
            label={{
              en: "Press it. This is the app's own blur",
              es: "Púlsalo. Es el difuminado de la propia app",
            }}
          >
            <PrivacyButton />
          </Demo>
          <Bullets
            items={[
              {
                en: "**From the first instant.** A tiny script sets it before anything is painted, so a reload never flashes your balance.",
                es: "**Desde el primer instante.** Un script diminuto lo aplica antes de pintar nada, así que al recargar nunca asoma tu saldo.",
              },
              {
                en: "**Sentences too.** “You've saved €340” is blurred like a figure, and bars whose length would give an amount away are left empty.",
                es: "**También las frases.** «Has ahorrado 340 €» se difumina como una cifra, y las barras cuya longitud delataría un importe se quedan vacías.",
              },
            ]}
          />
          <Files
            paths={["src/lib/privacy/", "src/lib/prefs/script.ts", "src/styles/tides/base.css"]}
          />
        </>
      ),
    },
    {
      id: "words",
      title: { en: "Words and languages", es: "Palabras e idiomas" },
      lead: {
        en: "Spanish and English, complete in both. Amounts, dates and plurals follow each language's habits.",
        es: "Español e inglés, completos los dos. Importes, fechas y plurales siguen las costumbres de cada idioma.",
      },
      body: () => (
        <>
          <Demo
            still
            hub="plan"
            label={{
              en: "The same amount, written for each reader",
              es: "El mismo importe, escrito para cada lector",
            }}
          >
            <TwoLanguages />
          </Demo>
          <Cards
            columns={2}
            items={[
              {
                Icon: Languages,
                title: { en: "Nothing half translated", es: "Nada a medio traducir" },
                body: {
                  en: "Any text added in one language must be added in the other. Only the words a page needs are sent to the browser.",
                  es: "Todo texto que se añade en un idioma debe añadirse en el otro. Al navegador solo se envían las palabras que necesita la página.",
                },
                files: ["src/messages/es.json", "src/messages/en.json"],
              },
              {
                Icon: Compass,
                title: { en: "A guide when you want one", es: "Una guía cuando la quieras" },
                body: {
                  en: "Pages with a lot in them have a short tour, started from your profile. It never starts by itself.",
                  es: "Las páginas con mucho contenido tienen una visita corta, que se inicia desde tu perfil. Nunca empieza sola.",
                },
                files: ["src/components/tour-button.tsx"],
              },
            ]}
          />
        </>
      ),
    },
    {
      id: "everyone",
      title: { en: "For everyone", es: "Para todo el mundo" },
      lead: {
        en: "Accessibility here is a set of rules, several of them enforced by tests.",
        es: "Aquí la accesibilidad es un conjunto de reglas, y varias se comprueban con pruebas.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "Accessibility rules", es: "Reglas de accesibilidad" }}
            head={[
              { en: "If you", es: "Si tú" },
              { en: "The app", es: "La app" },
            ]}
            rows={[
              [
                { en: "can't tell red from green", es: "no distingues rojo y verde" },
                {
                  en: "Uses coral and mint, plus ▲ ▼ and signs",
                  es: "Usa coral y menta, más ▲ ▼ y signos",
                },
              ],
              [
                { en: "use a screen reader", es: "usas un lector de pantalla" },
                {
                  en: "Describes every chart in a sentence and offers its figures as a table",
                  es: "Describe cada gráfico en una frase y ofrece sus cifras en una tabla",
                },
              ],
              [
                { en: "don't use a mouse", es: "no usas ratón" },
                {
                  en: "Shows where you are, keeps you inside open panels and returns you afterwards",
                  es: "Muestra dónde estás, te mantiene en los paneles abiertos y te devuelve después",
                },
              ],
              [
                { en: "get dizzy with movement", es: "te mareas con el movimiento" },
                {
                  en: "Stops all of it, if your device or your profile says so",
                  es: "Lo para todo, si lo dice tu dispositivo o tu perfil",
                },
              ],
              [
                { en: "find glass hard to read", es: "lees mal sobre cristal" },
                { en: "Makes every surface solid", es: "Hace sólidas todas las superficies" },
              ],
              [
                { en: "need bigger letters", es: "necesitas letra más grande" },
                {
                  en: "Follows your browser's text size",
                  es: "Sigue el tamaño de texto de tu navegador",
                },
              ],
            ]}
          />
          <Files
            paths={["src/test/tides-contrast.test.ts", "src/components/charts/chart-frame.tsx"]}
          />
        </>
      ),
    },
    {
      id: "phone",
      title: { en: "On a phone", es: "En el móvil" },
      lead: {
        en: "Installed from the browser, it opens like any other app.",
        es: "Instalada desde el navegador, se abre como cualquier otra app.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**In reach of your thumb.** Navigation floats at the bottom, and panels rise from below.",
                es: "**Al alcance del pulgar.** La navegación flota abajo y los paneles suben desde el borde.",
              },
              {
                en: "**Pull down to refresh.** As you'd expect.",
                es: "**Tira hacia abajo para actualizar.** Como cabe esperar.",
              },
              {
                en: "**Offline, it says so.** It shows a plain “no connection” page instead of an old copy of your balances. Those are never saved on the phone.",
                es: "**Sin conexión, lo dice.** Muestra una página sencilla de «sin conexión» en vez de una copia antigua de tus saldos. Esos nunca se guardan en el móvil.",
              },
            ]}
          />
          <Note kind="tip" title={{ en: "First day", es: "El primer día" }}>
            {{
              en: "Starting takes a language, a name and a PIN. Then you can connect a bank, import a file, add an account by hand, or fill the app with invented data just to look around.",
              es: "Para empezar hacen falta un idioma, un nombre y un PIN. Después puedes conectar un banco, importar un archivo, añadir una cuenta a mano o llenar la app con datos inventados para curiosear.",
            }}
          </Note>
          <Files paths={["public/manifest.json", "public/sw.js", "src/app/onboarding/flow.tsx"]} />
        </>
      ),
    },
  ],
};
