import { Palette, RotateCcw } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { CategoryTile } from "@/components/money/category-tile";
import { Delta } from "@/components/money/delta";
import { DEFAULT_CATEGORIES } from "@/db/seed-categories";
import { GlassLayers, MarkGrid, TokenFlow } from "../diagrams/design";
import { Bullets, DataTable, Demo, Files, H, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { useMoney } from "../lib/sample";
import { Rich, type Text, useLang, useWords } from "../lib/text";
import { THEMES, type Theme, type Tide, token, tokens, worstContrast } from "../lib/tokens";

const THEME_NAME: Record<Theme, Text> = {
  dark: { en: "Dark", es: "Oscuro" },
  light: { en: "Light", es: "Claro" },
};

/** A panel pinned to one theme, whatever theme the page is in. */
function pinned(theme: Theme, tide?: Tide): CSSProperties {
  return tokens(theme, tide) as CSSProperties;
}

const TIDE_ABOUT: Record<Tide, { name: Text; mood: Text; why: Text }> = {
  home: {
    name: { en: "Home", es: "Inicio" },
    mood: { en: "Indigo", es: "Índigo" },
    why: {
      en: "Cool and calm, behind the page you open most.",
      es: "Fresco y tranquilo, tras la página que más abres.",
    },
  },
  money: {
    name: { en: "Money", es: "Dinero" },
    mood: { en: "Teal", es: "Verde azulado" },
    why: {
      en: "Green water, for what comes in and goes out.",
      es: "Agua verde, para lo que entra y sale.",
    },
  },
  plan: {
    name: { en: "Plan", es: "Plan" },
    mood: { en: "Violet", es: "Violeta" },
    why: {
      en: "Dusk, for what hasn't happened yet.",
      es: "Anochecer, para lo que aún no ha pasado.",
    },
  },
  invest: {
    name: { en: "Invest", es: "Invertir" },
    mood: { en: "Deep aqua", es: "Aguamarina profunda" },
    why: {
      en: "The faintest light of the five, so gains and losses stand out.",
      es: "La luz más tenue de las cinco, así resaltan ganancias y pérdidas.",
    },
  },
  coach: {
    name: { en: "Coach", es: "Coach" },
    mood: { en: "Coral", es: "Coral" },
    why: {
      en: "The only warm one, where somebody answers.",
      es: "La única cálida, donde alguien responde.",
    },
  },
  neutral: {
    name: { en: "Everything else", es: "Todo lo demás" },
    mood: { en: "Slate", es: "Pizarra" },
    why: {
      en: "Settings and the lock screen, outside every hub.",
      es: "Ajustes y la pantalla de bloqueo, fuera de las zonas.",
    },
  },
};

function TideWall() {
  const w = useWords();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {(["home", "money", "plan", "invest", "coach", "neutral"] as const).map((tide) => {
        const about = TIDE_ABOUT[tide];
        return (
          <article key={tide} className="overflow-hidden rounded-group border border-stroke">
            <div className="grid grid-cols-2">
              {THEMES.map((theme) => (
                <div key={theme} style={pinned(theme, tide)} className="bg-abyss">
                  <div className="flex h-40 flex-col justify-between bg-tide p-4">
                    <span className="text-caption font-medium text-ink-2">
                      {w(THEME_NAME[theme])}
                    </span>
                    <span className="space-y-2">
                      <span aria-hidden className="block h-2 w-12 rounded-full bg-hub-accent" />
                      <code className="block text-caption text-ink-1">
                        {token("--hub-accent", theme, tide)}
                      </code>
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1 p-4">
              <h3 className="text-headline text-ink-1">
                {w(about.name)} <span className="font-normal text-ink-3">· {w(about.mood)}</span>
              </h3>
              <p className="text-callout text-ink-2">{w(about.why)}</p>
            </div>
          </article>
        );
      })}
    </div>
  );
}

interface Swatch {
  name: string;
  role: Text;
  use: Text;
}

/** One row per token: both themes, the value, and what it's for. */
function Swatches({ items, contrast }: { items: readonly Swatch[]; contrast?: boolean }) {
  const w = useWords();
  return (
    <div className="space-y-3">
      {items.map((s) => (
        <div
          key={s.name}
          className="grid grid-cols-1 items-center gap-x-6 gap-y-3 rounded-card glass p-4 md:grid-cols-[19rem_1fr]"
        >
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((theme) => (
              <div
                key={theme}
                style={pinned(theme)}
                className="overflow-hidden rounded-control border border-stroke bg-abyss"
              >
                <div aria-hidden className="h-12" style={{ background: `var(${s.name})` }} />
                <p className="px-2.5 py-1.5 font-mono text-micro font-normal tracking-normal break-all text-ink-2">
                  {token(s.name, theme)}
                </p>
              </div>
            ))}
          </div>
          <div className="min-w-0 space-y-1">
            <h4 className="flex flex-wrap items-baseline gap-x-3 text-headline text-ink-1">
              {w(s.role)}
              <code className="text-caption font-normal text-ink-3">{s.name}</code>
            </h4>
            <p className="text-callout text-ink-2">
              <Rich>{s.use}</Rich>
            </p>
            {contrast ? (
              <p className="text-caption text-ink-3 tnum">
                {w({ en: "Lowest contrast", es: "Contraste mínimo" })}:{" "}
                {worstContrast(s.name, "dark").toFixed(1)} {w({ en: "dark", es: "oscuro" })},{" "}
                {worstContrast(s.name, "light").toFixed(1)} {w({ en: "light", es: "claro" })}
              </p>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

const INK: readonly Swatch[] = [
  {
    name: "--ink-1",
    role: { en: "Main text", es: "Texto principal" },
    use: {
      en: "Titles, figures, anything that must be read.",
      es: "Títulos, cifras, todo lo que hay que leer.",
    },
  },
  {
    name: "--ink-2",
    role: { en: "Supporting text", es: "Texto de apoyo" },
    use: { en: "Explanations and labels.", es: "Explicaciones y etiquetas." },
  },
  {
    name: "--ink-3",
    role: { en: "Quiet text", es: "Texto discreto" },
    use: {
      en: "Dates, notes, units. The faintest text allowed.",
      es: "Fechas, notas, unidades. El texto más tenue permitido.",
    },
  },
];
const STATUS: readonly Swatch[] = [
  {
    name: "--brand",
    role: { en: "Aqua, the brand", es: "Aguamarina, la marca" },
    use: {
      en: "The main button, the selected tab, links. If it's aqua, it's something you can press or something you've chosen.",
      es: "El botón principal, la pestaña elegida, los enlaces. Si es aguamarina, se puede pulsar o lo has elegido.",
    },
  },
  {
    name: "--gain",
    role: { en: "Mint, going well", es: "Menta, va bien" },
    use: {
      en: "Gains and savings. Always with ▲ or a sign.",
      es: "Ganancias y ahorro. Siempre con ▲ o un signo.",
    },
  },
  {
    name: "--loss",
    role: { en: "Coral, going down", es: "Coral, va mal" },
    use: {
      en: "Losses, overspending, deleting. A soft coral instead of an alarm red.",
      es: "Pérdidas, excesos, borrar. Un coral suave en lugar de un rojo de alarma.",
    },
  },
  {
    name: "--warn",
    role: { en: "Amber, look at this", es: "Ámbar, mira esto" },
    use: {
      en: "Ahead of budget pace, a price that rose, an incomplete figure.",
      es: "Un gasto por encima del ritmo, un precio que sube, una cifra incompleta.",
    },
  },
];
const SERIES_ABOUT: readonly Text[] = [
  { en: "Aqua", es: "Aguamarina" },
  { en: "Periwinkle", es: "Azul lavanda" },
  { en: "Coral", es: "Coral" },
  { en: "Amber", es: "Ámbar" },
  { en: "Orchid", es: "Orquídea" },
  { en: "Mint", es: "Menta" },
  { en: "Rose", es: "Rosa" },
  { en: "Slate, always “Other”", es: "Pizarra, siempre «Otros»" },
];

function Series() {
  const w = useWords();
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {THEMES.map((theme) => (
        <div
          key={theme}
          style={pinned(theme)}
          className="rounded-card border border-stroke bg-abyss p-5"
        >
          <p className="pb-3 text-callout font-semibold text-ink-1">{w(THEME_NAME[theme])}</p>
          <ol className="list-none space-y-2 p-0">
            {SERIES_ABOUT.map((name, i) => (
              <li key={name.en} className="flex items-center gap-3 text-callout text-ink-2">
                <span
                  aria-hidden
                  className="h-6 w-14 shrink-0 rounded-md"
                  style={{ background: `var(--series-${i + 1})` }}
                />
                <span className="w-4 text-ink-3 tnum">{i + 1}</span>
                <span className="min-w-0 flex-1">{w(name)}</span>
                <code className="text-caption text-ink-3">{token(`--series-${i + 1}`, theme)}</code>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

function Categories() {
  const lang = useLang();
  return (
    <ul className="grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-4">
      {DEFAULT_CATEGORIES.map((c) => (
        <li key={c.slug} className="flex items-center gap-3 text-callout text-ink-1">
          <CategoryTile icon={c.icon} color={c.color} />
          {lang === "en" ? c.nameEn : c.nameEs}
        </li>
      ))}
    </ul>
  );
}

const TYPE: readonly { cls: string; name: string; sample: Text; use: Text }[] = [
  {
    cls: "text-hero",
    name: "hero",
    sample: { en: "€34,862", es: "34.862 €" },
    use: {
      en: "The one figure a page is about. Grows with the screen, 40 to 56 px.",
      es: "La cifra de la que trata la página. Crece con la pantalla, de 40 a 56 px.",
    },
  },
  {
    cls: "text-display",
    name: "display",
    sample: { en: "Good evening", es: "Buenas tardes" },
    use: { en: "Page titles. 32 px.", es: "Títulos de página. 32 px." },
  },
  {
    cls: "text-title",
    name: "title",
    sample: { en: "Emergency fund", es: "Fondo de emergencia" },
    use: { en: "Sheets and dialogs. 22 px.", es: "Paneles y diálogos. 22 px." },
  },
  {
    cls: "text-headline",
    name: "headline",
    sample: { en: "Where it went", es: "En qué se fue" },
    use: { en: "Card titles. 17 px.", es: "Títulos de tarjeta. 17 px." },
  },
  {
    cls: "text-body",
    name: "body",
    sample: {
      en: "You've spent less than by this day last month.",
      es: "Has gastado menos que a estas alturas del mes pasado.",
    },
    use: { en: "Reading text. 15 px.", es: "Texto para leer. 15 px." },
  },
  {
    cls: "text-callout",
    name: "callout",
    sample: { en: "3 accounts", es: "3 cuentas" },
    use: { en: "Most of the interface. 14 px.", es: "Casi toda la interfaz. 14 px." },
  },
  {
    cls: "text-subhead",
    name: "subhead",
    sample: { en: "Every 30 days", es: "Cada 30 días" },
    use: { en: "Second lines in lists. 13 px.", es: "Segundas líneas en listas. 13 px." },
  },
  {
    cls: "text-caption",
    name: "caption",
    sample: { en: "Updated today", es: "Actualizado hoy" },
    use: { en: "Notes and legends. 12 px.", es: "Notas y leyendas. 12 px." },
  },
  {
    cls: "text-micro",
    name: "micro",
    sample: { en: "NVDA", es: "NVDA" },
    use: {
      en: "Codes inside small marks. 11 px, never sentences.",
      es: "Códigos dentro de marcas pequeñas. 11 px, nunca frases.",
    },
  },
];

function TypeScale() {
  const w = useWords();
  return (
    <div className="divide-y divide-stroke rounded-card glass">
      {TYPE.map((t) => (
        <div
          key={t.name}
          className="grid grid-cols-1 items-baseline gap-x-6 gap-y-1 p-5 md:grid-cols-[1fr_17rem]"
        >
          <p className={`${t.cls} min-w-0 text-ink-1`}>{w(t.sample)}</p>
          <p className="text-callout text-ink-2">
            <code className="text-ink-1">{t.name}</code> · {w(t.use)}
          </p>
        </div>
      ))}
    </div>
  );
}

const RADII = [
  ["rounded-chip", "10", { en: "Chips", es: "Etiquetas" }],
  ["rounded-control", "14", { en: "Fields, tiles", es: "Campos, iconos" }],
  ["rounded-card", "22", { en: "Cards", es: "Tarjetas" }],
  ["rounded-group", "28", { en: "Groups of cards", es: "Grupos de tarjetas" }],
  ["rounded-sheet", "32", { en: "Sheets", es: "Paneles" }],
  ["rounded-full", "∞", { en: "Buttons, tabs", es: "Botones, pestañas" }],
] as const;

function Shapes() {
  const w = useWords();
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {RADII.map(([cls, px, name]) => (
        <figure key={cls} className="space-y-2">
          <div className={`flex h-24 items-end border border-stroke-strong bg-glass-2 p-3 ${cls}`}>
            <span className="mx-auto text-title text-ink-1 tnum">{px}</span>
          </div>
          <figcaption className="text-callout text-ink-2">{w(name)}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function Elevation() {
  const w = useWords();
  const items = [
    [
      "shadow-glass",
      { en: "Resting", es: "En reposo" },
      {
        en: "Cards. A bright top edge does most of the work.",
        es: "Tarjetas. El borde superior brillante hace casi todo.",
      },
    ],
    [
      "shadow-float",
      { en: "Floating", es: "Flotando" },
      { en: "The tab bar, sheets, menus.", es: "La barra de pestañas, paneles, menús." },
    ],
    [
      "shadow-glow",
      { en: "Glowing", es: "Con brillo" },
      { en: "Only the main button.", es: "Solo el botón principal." },
    ],
  ] as const;
  return (
    <div className="grid grid-cols-1 gap-8 px-2 py-4 sm:grid-cols-3">
      {items.map(([cls, name, use]) => (
        <div
          key={cls}
          className={`space-y-1 rounded-card border border-stroke bg-glass-2 p-5 ${cls}`}
        >
          <p className="text-headline text-ink-1">{w(name)}</p>
          <p className="text-callout text-ink-2">{w(use)}</p>
        </div>
      ))}
    </div>
  );
}

const MOTION: readonly { cls: string; time: string; name: Text; use: Text }[] = [
  {
    cls: "animate-fade-in",
    time: "200 ms",
    name: { en: "Fade", es: "Aparecer" },
    use: { en: "Backgrounds behind a dialog", es: "El fondo tras un diálogo" },
  },
  {
    cls: "animate-rise",
    time: "320 ms",
    name: { en: "Rise", es: "Subir" },
    use: { en: "New content settling in", es: "Contenido nuevo que se asienta" },
  },
  {
    cls: "animate-dialog-in",
    time: "320 ms",
    name: { en: "Open", es: "Abrir" },
    use: { en: "Dialogs", es: "Diálogos" },
  },
  {
    cls: "animate-grow-y origin-bottom",
    time: "480 ms",
    name: { en: "Grow", es: "Crecer" },
    use: { en: "Bars, from their base", es: "Barras, desde su base" },
  },
  {
    cls: "animate-reveal-x",
    time: "700 ms",
    name: { en: "Reveal", es: "Descubrir" },
    use: { en: "Lines, from left to right", es: "Líneas, de izquierda a derecha" },
  },
];

function Motion() {
  const w = useWords();
  return (
    <div data-motion-set="" className="space-y-5 rounded-card glass p-5">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {MOTION.map((m) => (
          <figure key={m.cls} className="space-y-2">
            <div className="flex h-24 items-end justify-center overflow-hidden rounded-control bg-nest p-3">
              <div
                data-motion-sample=""
                className={`h-full w-full rounded-chip bg-hub-accent opacity-90 ${m.cls}`}
              />
            </div>
            <figcaption className="text-callout text-ink-2">
              <span className="block font-semibold text-ink-1">
                {w(m.name)} <span className="font-normal text-ink-3 tnum">{m.time}</span>
              </span>
              {w(m.use)}
            </figcaption>
          </figure>
        ))}
      </div>
      <button
        type="button"
        data-replay=""
        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-stroke bg-glass-2 px-5 text-callout font-semibold text-ink-1 hover:bg-glass-3"
      >
        <RotateCcw aria-hidden className="size-4" />
        {w({ en: "Play them again", es: "Verlas otra vez" })}
      </button>
    </div>
  );
}

const COIN = [
  ["#5389ff", { en: "Action blue", es: "Azul de acción" }],
  ["#ffd1dc", { en: "Creative pink", es: "Rosa creativo" }],
  ["#eff5fe", { en: "App background", es: "Fondo de la app" }],
  ["#ffffff", { en: "Cards", es: "Tarjetas" }],
  ["#0f1421", { en: "Text", es: "Texto" }],
] as const;
const NOW = ["--abyss", "--hub-accent", "--brand", "--gain", "--loss"] as const;

function Chip({ color, children }: { color: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 text-callout">
      <span
        aria-hidden
        className="size-8 shrink-0 rounded-chip border border-stroke-strong"
        style={{ background: color }}
      />
      {children}
    </li>
  );
}

function Evolution() {
  const w = useWords();
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div
        style={pinned("light")}
        className="space-y-4 rounded-group border border-stroke bg-[#eff5fe] p-6 text-ink-1"
      >
        <h3 className="text-headline">{w({ en: "Before: “Coin”", es: "Antes: «Coin»" })}</h3>
        <ul className="list-none space-y-2 p-0">
          {COIN.map(([hex, name]) => (
            <Chip key={hex} color={hex}>
              {w(name)} <code className="text-caption text-ink-3">{hex}</code>
            </Chip>
          ))}
        </ul>
        <p className="text-callout text-ink-2">
          {w({
            en: "Light first, blue and pink, white cards in a grid, a sidebar with eight entries.",
            es: "Primero en claro, azul y rosa, tarjetas blancas en cuadrícula, una barra lateral con ocho entradas.",
          })}
        </p>
      </div>
      <div
        style={pinned("dark", "home")}
        className="overflow-hidden rounded-group border border-stroke bg-abyss text-ink-1"
      >
        <div className="h-full space-y-4 bg-tide p-6">
          <h3 className="text-headline">{w({ en: "Now: “Tides”", es: "Ahora: «Tides»" })}</h3>
          <ul className="list-none space-y-2 p-0">
            {NOW.map((name) => (
              <Chip key={name} color={`var(${name})`}>
                {name.slice(2)}{" "}
                <code className="text-caption text-ink-3">{token(name, "dark", "home")}</code>
              </Chip>
            ))}
          </ul>
          <p className="text-callout text-ink-2">
            {w({
              en: "Dark first, one ambient colour per hub, translucent cards, five hubs instead of a long menu.",
              es: "Primero en oscuro, un color ambiental por zona, tarjetas translúcidas, cinco zonas en vez de un menú largo.",
            })}
          </p>
        </div>
      </div>
    </div>
  );
}

function ColourAlone() {
  const { intlLocale } = useMoney();
  return (
    <div className="flex flex-wrap items-center gap-6 text-title">
      <Delta ratio={0.089} intlLocale={intlLocale} />
      <Delta ratio={-0.024} intlLocale={intlLocale} />
      <Delta ratio={0.0001} intlLocale={intlLocale} />
      <Delta ratio={0.12} intlLocale={intlLocale} pill />
      <Delta ratio={0.18} intlLocale={intlLocale} pill cost />
    </div>
  );
}

export const design: Chapter = {
  slug: "design",
  part: "looks",
  icon: Palette,
  hub: "home",
  title: { en: "Tides, the design system", es: "Tides, el sistema de diseño" },
  short: { en: "Design system", es: "Sistema de diseño" },
  summary: {
    en: "Money moves like water, so the app looks like deep water with light on it. Here is each colour, size and movement, and the job it was given.",
    es: "El dinero se mueve como el agua, así que la app parece agua profunda con luz encima. Aquí está cada color, tamaño y movimiento, y el trabajo que tiene.",
  },
  sections: [
    {
      id: "idea",
      title: { en: "One idea, five rules", es: "Una idea, cinco reglas" },
      lead: {
        en: "A finance app is opened when people are a little worried. Tides is meant to lower the shoulders first and inform second.",
        es: "Una app de dinero se abre con un poco de preocupación. Tides quiere primero relajar los hombros y después informar.",
      },
      body: () => (
        <Bullets
          items={[
            {
              en: "**The figure is the hero.** Each page has one number that matters, large and alone.",
              es: "**La cifra es la protagonista.** Cada página tiene un número que importa, grande y solo.",
            },
            {
              en: "**Colour says where, not only what.** The background tells you which hub you're in.",
              es: "**El color dice dónde, no solo qué.** El fondo te dice en qué zona estás.",
            },
            {
              en: "**Never colour alone.** A gain has an arrow, a sign and words for a screen reader.",
              es: "**Nunca solo color.** Una ganancia lleva flecha, signo y palabras para un lector de pantalla.",
            },
            {
              en: "**Quiet by default.** Things move once, to explain, and then stay still.",
              es: "**Calma por defecto.** Las cosas se mueven una vez, para explicar, y se quedan quietas.",
            },
            {
              en: "**Your settings win.** Less motion, less transparency, bigger text: the design adapts.",
              es: "**Tus ajustes mandan.** Menos movimiento, menos transparencia, texto más grande: el diseño se adapta.",
            },
          ]}
        />
      ),
    },
    {
      id: "tides",
      title: { en: "The tides", es: "Las mareas" },
      lead: {
        en: "Each hub has its own light in the water. Move between hubs and one fades into the next over 0.7 seconds.",
        es: "Cada zona tiene su propia luz en el agua. Al cambiar de zona, una se funde en la otra en 0,7 segundos.",
      },
      body: () => (
        <>
          <TideWall />
          <P
            en="This atlas does the same thing: look at the background as you change chapter."
            es="Este atlas hace lo mismo: fíjate en el fondo al cambiar de capítulo."
          />
        </>
      ),
    },
    {
      id: "palette",
      title: { en: "The palette and its jobs", es: "La paleta y sus trabajos" },
      lead: {
        en: "Dark on the left of each pair, light on the right. The values are read from the app's own file.",
        es: "Oscuro a la izquierda de cada pareja, claro a la derecha. Los valores se leen del archivo de la propia app.",
      },
      body: () => (
        <>
          <H en="Text" es="Texto" />
          <Swatches items={INK} contrast />
          <H en="Meaning" es="Significado" />
          <Swatches items={STATUS} contrast />
          <Note
            kind="why"
            title={{ en: "What “lowest contrast” means", es: "Qué es el «contraste mínimo»" }}
          >
            {{
              en: "Text on glass changes with whatever is behind it. So each colour is measured on every kind of glass, at the brightest point of every tide, and this is the worst result. The accessibility standard asks for 4.5 or more. A test repeats the measurement on every change.",
              es: "El texto sobre cristal cambia según lo que haya detrás. Así que cada color se mide sobre cada tipo de cristal, en el punto más brillante de cada marea, y este es el peor resultado. La norma de accesibilidad pide 4,5 o más. Una prueba repite la medida en cada cambio.",
            }}
          </Note>
          <Demo
            label={{
              en: "Up, down, no change, and two pills. The last is a cost, where up is bad",
              es: "Sube, baja, sin cambios y dos píldoras. La última es un gasto, donde subir es malo",
            }}
          >
            <ColourAlone />
          </Demo>
          <H en="Charts" es="Gráficos" />
          <P
            en="Eight slots, always used in this order, so neighbouring colours are easy to tell apart. The eighth is grey and always means “Other”."
            es="Ocho huecos que se usan siempre en este orden, para que los colores vecinos se distingan bien. El octavo es gris y siempre significa «Otros»."
          />
          <Series />
          <H en="Categories" es="Categorías" />
          <P
            en="Each category has its own icon and colour. The colour is mixed with the text colour, so it stays readable in both themes."
            es="Cada categoría tiene su icono y su color. El color se mezcla con el del texto, así se lee bien en los dos temas."
          />
          <Demo label={{ en: "The 26 built-in categories", es: "Las 26 categorías incluidas" }}>
            <Categories />
          </Demo>
        </>
      ),
    },
    {
      id: "type",
      title: { en: "Type", es: "Letra" },
      lead: {
        en: "One family, Inter, in nine sizes. It's stored with the app, so no font service learns that you opened it.",
        es: "Una familia, Inter, en nueve tamaños. Va incluida en la app, así que ningún servicio de fuentes sabe que la has abierto.",
      },
      body: () => (
        <>
          <TypeScale />
          <P
            en="In every amount, all digits take the same width. Without that, a column of figures wobbles and a changing number jitters. Cents are drawn smaller, because nobody compares cents first."
            es="En los importes, todas las cifras ocupan el mismo ancho. Sin eso, una columna de números baila y una cifra que cambia tiembla. Los céntimos se dibujan más pequeños, porque nadie compara primero los céntimos."
          />
          <Files paths={["src/styles/tides/theme.css", "src/app/fonts.ts"]} />
        </>
      ),
    },
    {
      id: "depth",
      title: { en: "Glass, corners and shadow", es: "Cristal, esquinas y sombra" },
      lead: {
        en: "Depth tells you what is on top of what. Nothing here is decoration alone.",
        es: "La profundidad dice qué está encima de qué. Nada es solo decoración.",
      },
      body: () => (
        <>
          <GlassLayers />
          <Note
            kind="why"
            title={{ en: "Why cards aren't blurred", es: "Por qué las tarjetas no se desenfocan" }}
          >
            {{
              en: "Blur is expensive to draw. With twenty blurred cards, an older phone stutters as you scroll. So only the few things that float over content are blurred. If you ask your device for less transparency, every glass becomes solid.",
              es: "Desenfocar cuesta mucho dibujarlo. Con veinte tarjetas desenfocadas, un móvil antiguo va a tirones. Por eso solo se desenfoca lo poco que flota sobre el contenido. Si pides a tu dispositivo menos transparencia, todo el cristal se vuelve sólido.",
            }}
          </Note>
          <H en="Corners, in pixels" es="Esquinas, en píxeles" />
          <Shapes />
          <P
            en="The bigger the thing, the rounder its corner. A card inside a group has a smaller radius than the group, so their curves run parallel."
            es="Cuanto más grande es algo, más redonda su esquina. Una tarjeta dentro de un grupo tiene un radio menor que el grupo, así sus curvas van en paralelo."
          />
          <H en="Three heights" es="Tres alturas" />
          <Elevation />
          <Files paths={["src/styles/tides/glass.css", "src/styles/tides/tokens.css"]} />
        </>
      ),
    },
    {
      id: "motion",
      title: { en: "Motion", es: "Movimiento" },
      lead: {
        en: "Movement answers a question: where did this come from, what changed, which way does it read?",
        es: "El movimiento responde a una pregunta: ¿de dónde viene esto?, ¿qué ha cambiado?, ¿en qué sentido se lee?",
      },
      body: () => (
        <>
          <Motion />
          <Bullets
            items={[
              {
                en: "**Fast out, slow in.** Things leave their place quickly and settle gently, as if through water.",
                es: "**Sale rápido, llega despacio.** Las cosas arrancan con brío y se posan con suavidad, como en el agua.",
              },
              {
                en: "**Leaving is quicker than arriving.** A sheet takes 320 ms to open and 200 to close: when you've finished, you shouldn't wait.",
                es: "**Irse es más rápido que llegar.** Un panel tarda 320 ms en abrirse y 200 en cerrarse: cuando has acabado, no deberías esperar.",
              },
              {
                en: "**Two things never stop:** the slow light behind the page and the water in a gauge. Both stop if you ask for less motion.",
                es: "**Dos cosas no paran:** la luz lenta tras la página y el agua de un medidor. Ambas se detienen si pides menos movimiento.",
              },
            ]}
          />
          <Files paths={["src/styles/tides/motion.css"]} />
        </>
      ),
    },
    {
      id: "tokens",
      title: { en: "Roles, not colours", es: "Papeles, no colores" },
      lead: {
        en: "The code says “gain”, never “light green”. That's what lets two themes and five tides share every component.",
        es: "El código dice «ganancia», nunca «verde claro». Eso permite que dos temas y cinco mareas compartan todos los componentes.",
      },
      body: () => (
        <>
          <TokenFlow />
          <Files paths={["src/test/tides-contrast.test.ts", "src/test/design-tokens.test.ts"]} />
        </>
      ),
    },
    {
      id: "logo",
      title: { en: "The mark and the icons", es: "El símbolo y los iconos" },
      lead: {
        en: "A wave that becomes a rising line.",
        es: "Una ola que se convierte en una línea que sube.",
      },
      body: () => (
        <>
          <MarkGrid />
          <P
            en="The other icons come from Lucide: thin, rounded lines at one weight. An icon never replaces a word when the meaning could be missed. Shops and funds get a coloured circle with initials instead of a logo, because asking a logo service for one would tell it where you shop and what you own."
            es="Los demás iconos son de Lucide: líneas finas y redondeadas, de un solo grosor. Un icono nunca sustituye a una palabra si se puede malinterpretar. Los comercios y los fondos llevan un círculo de color con iniciales en vez de logo, porque pedirlo a un servicio de logos le diría dónde compras y qué tienes."
          />
          <Files
            paths={[
              "src/components/brand/mark-geometry.ts",
              "scripts/brand/render-icons.tsx",
              "src/components/money/monogram.tsx",
            ]}
          />
        </>
      ),
    },
    {
      id: "history",
      title: { en: "How it got here", es: "Cómo llegó hasta aquí" },
      lead: {
        en: "The first design, called “Coin”, is still in the repository as a clickable prototype.",
        es: "El primer diseño, llamado «Coin», sigue en el repositorio como prototipo navegable.",
      },
      body: () => (
        <>
          <Evolution />
          <DataTable
            caption={{ en: "What changed between the designs", es: "Qué cambió entre los diseños" }}
            head={[
              { en: "It used to be", es: "Antes" },
              { en: "It became", es: "Ahora" },
              { en: "Because", es: "Porque" },
            ]}
            rows={[
              [
                { en: "A long sidebar", es: "Una barra lateral larga" },
                { en: "Five hubs", es: "Cinco zonas" },
                {
                  en: "Eight choices is a menu; five is a map",
                  es: "Ocho opciones son un menú; cinco, un mapa",
                },
              ],
              [
                { en: "Bars for budgets", es: "Barras en los presupuestos" },
                { en: "Bars with a pace mark", es: "Barras con marca de ritmo" },
                {
                  en: "“Half spent” means nothing without the date",
                  es: "«La mitad gastada» no dice nada sin la fecha",
                },
              ],
              [
                { en: "The same background everywhere", es: "El mismo fondo en todas partes" },
                { en: "A tide per hub", es: "Una marea por zona" },
                { en: "You know where you are without reading", es: "Sabes dónde estás sin leer" },
              ],
            ]}
          />
          <Files paths={["design/README.md", "design/colors_and_type.css"]} />
        </>
      ),
    },
  ],
};
