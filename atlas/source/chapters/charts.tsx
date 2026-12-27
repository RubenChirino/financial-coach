import { ChartSpline } from "lucide-react";
import type { ReactNode } from "react";
import { AreaLine } from "@/components/charts/area-line";
import { BarList } from "@/components/charts/bar-list";
import { Bars } from "@/components/charts/bars";
import { Bullet } from "@/components/charts/bullet";
import { CalendarHeatmap } from "@/components/charts/calendar-heatmap";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Donut } from "@/components/charts/donut";
import { FanChart } from "@/components/charts/fan-chart";
import { Legend } from "@/components/charts/legend";
import { LiquidGauge } from "@/components/charts/liquid-gauge";
import { MultiLine } from "@/components/charts/multi-line";
import { PaceLines } from "@/components/charts/pace-lines";
import { ProgressRing } from "@/components/charts/progress-ring";
import { Sankey } from "@/components/charts/sankey";
import { SeriesSummary } from "@/components/charts/series-summary";
import { Sparkline } from "@/components/charts/sparkline";
import { StackedArea } from "@/components/charts/stacked-area";
import { Timeline } from "@/components/charts/timeline";
import { Treemap } from "@/components/charts/treemap";
import { Waterfall } from "@/components/charts/waterfall";
import { WorldMap } from "@/components/charts/world-map";
import { Money } from "@/components/money/money";
import { levelOf, quantileThresholds } from "@/lib/charts/bins";
import { Bullets, DataTable, Demo, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { CATEGORY, PACE, SampleHero, useMoney, wobble } from "../lib/sample";
import { Rich, type Text, useLang, useWords } from "../lib/text";

type Hub = "home" | "money" | "plan" | "invest" | "coach";

/** A chart with the question it answers, how to read it and where it lives. */
function Chart({
  file,
  question,
  read,
  where,
  hub,
  children,
}: {
  /** File in src/components/charts, without the extension. */
  file: string;
  question: Text;
  read: Text;
  where: Text;
  hub: Hub;
  children: ReactNode;
}) {
  const w = useWords();
  return (
    <article data-chart={file} className="space-y-4">
      <h3 className="text-title text-ink-1">{w(question)}</h3>
      <Demo still hub={hub} label={{ en: `\`${file}\``, es: `\`${file}\`` }}>
        {children}
      </Demo>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
        <div>
          <dt className="text-callout font-semibold text-ink-1">
            {w({ en: "How to read it", es: "Cómo se lee" })}
          </dt>
          <dd className="text-body text-ink-2">
            <Rich>{read}</Rich>
          </dd>
        </div>
        <div>
          <dt className="text-callout font-semibold text-ink-1">
            {w({ en: "You'll find it in", es: "Está en" })}
          </dt>
          <dd className="text-body text-ink-2">
            <Rich>{where}</Rich>
          </dd>
        </div>
      </dl>
    </article>
  );
}

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 11, 20);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function MonthBars() {
  const lang = useLang();
  const months =
    lang === "en"
      ? ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
      : ["jul", "ago", "sept", "oct", "nov", "dic"];
  const flow = [
    [285_000, -248_000],
    [285_000, -296_500],
    [291_000, -231_200],
    [285_000, -239_800],
    [285_000, -222_100],
    [285_000, -154_700],
  ];
  const w = useWords();
  return (
    <Bars
      mode="stacked"
      height={200}
      highlight={5}
      categories={months.map((m) => ({ key: m, label: m }))}
      series={[
        { key: "in", label: w({ en: "Income", es: "Ingresos" }), tone: "gain" },
        { key: "out", label: w({ en: "Spending", es: "Gastos" }), tone: "loss" },
      ]}
      values={flow}
    />
  );
}

function MonthWaterfall() {
  const w = useWords();
  const m = useMoney();
  const steps = [
    { key: "in", label: w({ en: "Income", es: "Ingresos" }), value: 285_000 },
    { key: "rent", label: w(CATEGORY.rent), value: -95_000 },
    { key: "food", label: w(CATEGORY.groceries), value: -24_300 },
    { key: "rest", label: w({ en: "The rest", es: "El resto" }), value: -35_430 },
    { key: "left", label: w({ en: "Left", es: "Queda" }), value: 0, total: true },
  ];
  return (
    <Waterfall
      steps={steps.map((s) =>
        s.key === "in" || s.total
          ? { ...s, display: <Money cents={s.total ? 130_270 : s.value} {...m} round /> }
          : s,
      )}
    />
  );
}

function SpendingDonut() {
  const w = useWords();
  const m = useMoney();
  const money = (cents: number) => <Money cents={cents} {...m} round />;
  const segments = [
    { key: "rent", label: w(CATEGORY.rent), value: 95_000, tone: 1 },
    { key: "food", label: w(CATEGORY.groceries), value: 24_300, tone: 2 },
    { key: "eat", label: w(CATEGORY.eatingOut), value: 19_860, tone: 3 },
    { key: "bus", label: w(CATEGORY.transport), value: 9_480, tone: 4 },
    { key: "other", label: w({ en: "Other", es: "Otros" }), value: 8_340, tone: 8 },
  ];
  return (
    <Donut
      intlLocale={m.intlLocale}
      size={150}
      segments={segments.map((s) => ({ ...s, display: money(s.value) }))}
      center={
        <>
          <span className="text-caption text-ink-3">{w({ en: "Spent", es: "Gastado" })}</span>
          <span className="text-headline figure">{money(156_980)}</span>
        </>
      }
    />
  );
}

function Merchants() {
  const w = useWords();
  const m = useMoney();
  const items = [
    { key: "a", label: "Mercado Central", value: 21_440, n: 14 },
    { key: "b", label: "Café Norte", value: 9_870, n: 22 },
    { key: "c", label: w({ en: "Rail pass", es: "Abono de tren" }), value: 6_400, n: 1 },
    { key: "d", label: w({ en: "Films", es: "Películas" }), value: 1_799, n: 1 },
  ];
  return (
    <BarList
      items={items.map((i) => ({
        key: i.key,
        label: i.label,
        value: i.value,
        display: <Money cents={i.value} {...m} />,
        sub:
          i.n === 1
            ? w({ en: "1 payment", es: "1 pago" })
            : w({ en: `${i.n} payments`, es: `${i.n} pagos` }),
      }))}
    />
  );
}

function Budgets() {
  const w = useWords();
  const m = useMoney();
  const rows = [
    { name: CATEGORY.groceries, value: 24_300, target: 40_000, pace: 25_800 },
    { name: CATEGORY.transport, value: 12_400, target: 15_000, pace: 9_700 },
    { name: CATEGORY.eatingOut, value: 19_860, target: 18_000, pace: 11_600 },
  ];
  return (
    <div className="space-y-5">
      {rows.map((b) => (
        <div key={b.name.en} className="space-y-1.5">
          <div className="flex justify-between text-subhead">
            <span className="text-ink-2">{w(b.name)}</span>
            <span className="text-ink-1 tnum">
              <Money cents={b.value} {...m} round />{" "}
              <span className="text-ink-3">
                / <Money cents={b.target} {...m} round />
              </span>
            </span>
          </div>
          <Bullet value={b.value} target={b.target} pace={b.pace} />
        </div>
      ))}
    </div>
  );
}

function Gauges() {
  const w = useWords();
  return (
    <div className="flex flex-wrap items-center justify-around gap-6">
      <LiquidGauge value={0.68}>
        <span className="text-title figure">68%</span>
        <span className="text-caption">{w({ en: "of the goal", es: "de la meta" })}</span>
      </LiquidGauge>
      <LiquidGauge value={0.22} tone="warn" size={100}>
        <span className="text-headline figure">22%</span>
      </LiquidGauge>
      <LiquidGauge value={1} tone="gain" size={100}>
        <span className="text-headline">{w({ en: "Done", es: "Listo" })}</span>
      </LiquidGauge>
    </div>
  );
}

function Rings() {
  const w = useWords();
  return (
    <div className="flex flex-wrap items-center justify-around gap-6 text-callout text-ink-2">
      {(
        [
          [0.82, "74", "hub"],
          [0.12, "11", "warn"],
        ] as const
      ).map(([value, days, tone]) => (
        <span key={days} className="flex items-center gap-3">
          <ProgressRing value={value} tone={tone}>
            <span className="text-caption font-semibold">{days}</span>
          </ProgressRing>
          {w({ en: "days of bank access left", es: "días de acceso al banco" })}
        </span>
      ))}
    </div>
  );
}

function Heatmap() {
  const m = useMoney();
  const days = Array.from({ length: 183 }, (_, i) => {
    const r = Math.abs(Math.sin(i * 12.9898) * 43_758.5453) % 1;
    return { day: iso(TODAY - (182 - i) * DAY), v: r < 0.22 ? 0 : Math.round((r - 0.6) * 12_000) };
  });
  const cuts = quantileThresholds(
    days.map((d) => d.v),
    4,
  );
  return (
    <CalendarHeatmap
      from={iso(TODAY - 182 * DAY)}
      to={iso(TODAY)}
      levels={Object.fromEntries(days.map((d) => [d.day, levelOf(d.v, cuts)]))}
      intlLocale={m.intlLocale}
    />
  );
}

function Trips() {
  const w = useWords();
  const m = useMoney();
  return (
    <Timeline
      intlLocale={m.intlLocale}
      from="2026-01-01"
      to="2026-12-31"
      today="2026-12-20"
      todayLabel={w({ en: "Today", es: "Hoy" })}
      items={[
        {
          key: "a",
          label: w({ en: "Lisbon", es: "Lisboa" }),
          start: "2026-02-12",
          end: "2026-02-16",
          tone: 1,
        },
        {
          key: "b",
          label: w({ en: "Tokyo", es: "Tokio" }),
          start: "2026-04-02",
          end: "2026-04-19",
          tone: 2,
        },
        { key: "c", label: "Galicia", start: "2026-07-20", end: "2026-08-02", tone: 4 },
      ]}
    />
  );
}

function Countries() {
  const w = useWords();
  const trips = [
    ["PT", 4],
    ["FR", 2],
    ["IT", 3],
    ["JP", 1],
    ["MA", 1],
    ["DE", 2],
    ["US", 1],
  ] as const;
  return (
    <WorldMap
      home="ES"
      homeLabel={w({ en: "Home", es: "Casa" })}
      legend={[w({ en: "Fewer trips", es: "Menos viajes" }), w({ en: "More", es: "Más" })]}
      countries={trips.map(([code, value]) => ({ code, value, title: `${code} · ${value}` }))}
    />
  );
}

function Holdings() {
  const w = useWords();
  const m = useMoney();
  const items = [
    { key: "w", label: w({ en: "World shares", es: "Bolsa mundial" }), value: 628_120, tone: 1 },
    { key: "g", label: w({ en: "Gold", es: "Oro" }), value: 186_255, tone: 4 },
    { key: "b", label: w({ en: "Euro bonds", es: "Bonos en euros" }), value: 241_400, tone: 2 },
    { key: "e", label: w({ en: "Emerging", es: "Emergentes" }), value: 96_640, tone: 6 },
    { key: "c", label: w({ en: "Cash", es: "Efectivo" }), value: 52_015, tone: 8 },
  ];
  return (
    <Treemap
      items={items.map((i) => ({ ...i, display: <Money cents={i.value} {...m} round /> }))}
    />
  );
}

function Projection() {
  const w = useWords();
  const years = Array.from({ length: 21 }, (_, i) => i);
  const p50 = years.map((y) => Math.round(1_204_430 * 1.045 ** y + 240_000 * y));
  const spread = (y: number, k: number) =>
    Math.round((p50[y] ?? 0) * (1 + k * Math.sqrt(y) * 0.09));
  return (
    <FanChart
      p50={p50}
      p10={years.map((y) => spread(y, -1.3))}
      p90={years.map((y) => spread(y, 1.3))}
      p25={years.map((y) => spread(y, -0.6))}
      p75={years.map((y) => spread(y, 0.6))}
      target={7_500_000}
      targetLabel={w({ en: "Your target", es: "Tu objetivo" })}
      startLabel="2026"
      endLabel="2046"
    />
  );
}

function Compared() {
  const w = useWords();
  const line = (to: number, size: number) =>
    wobble(40, 10_000, to, size).map((v, i) => ({ x: i, y: v / 10_000 }));
  return (
    <MultiLine
      height={160}
      reference={1}
      series={[
        {
          key: "you",
          label: w({ en: "What you hold", es: "Lo que tienes" }),
          tone: "ink",
          points: line(10_720, 0.012),
        },
        {
          key: "plan",
          label: w({ en: "The plan", es: "El plan" }),
          tone: "brand",
          points: line(10_910, 0.01),
        },
        {
          key: "rules",
          label: w({ en: "Rules only", es: "Solo reglas" }),
          tone: 2,
          dashed: true,
          points: line(10_640, 0.009),
        },
      ]}
    />
  );
}

function Debts() {
  const w = useWords();
  const points = Array.from({ length: 25 }, (_, i) => ({
    x: i,
    values: [Math.max(0, 640_000 - i * 26_600), Math.max(0, 210_000 - i * 23_000)],
  }));
  return (
    <div className="space-y-3">
      <StackedArea points={points} tones={[2, 3]} height={170} />
      <Legend
        items={[
          { key: "car", label: w({ en: "Car loan", es: "Préstamo del coche" }), tone: 2 },
          {
            key: "card",
            label: w({ en: "Card, paid first", es: "Tarjeta, se paga primero" }),
            tone: 3,
          },
        ]}
      />
    </div>
  );
}

function Flow() {
  const w = useWords();
  const m = useMoney();
  const money = (cents: number) => <Money cents={cents} {...m} round />;
  return (
    <Sankey
      nodes={[
        {
          id: "salary",
          column: 0,
          label: w({ en: "Salary", es: "Nómina" }),
          tone: "gain",
          display: money(285_000),
        },
        {
          id: "spent",
          column: 1,
          label: w({ en: "Spent", es: "Gastado" }),
          tone: "loss",
          display: money(155_000),
        },
        {
          id: "saved",
          column: 1,
          label: w({ en: "Saved", es: "Ahorrado" }),
          tone: "brand",
          display: money(130_000),
        },
        { id: "rent", column: 2, label: w(CATEGORY.rent), tone: 3, display: money(95_000) },
        {
          id: "rest",
          column: 2,
          label: w({ en: "Everything else", es: "Todo lo demás" }),
          tone: 8,
          display: money(60_000),
        },
      ]}
      links={[
        { source: "salary", target: "spent", value: 155_000 },
        { source: "salary", target: "saved", value: 130_000 },
        { source: "spent", target: "rent", value: 95_000 },
        { source: "spent", target: "rest", value: 60_000 },
      ]}
    />
  );
}

function Sparks() {
  const w = useWords();
  const m = useMoney();
  const rows = [
    { name: { en: "Everyday", es: "Diaria" }, v: wobble(30, 312_000, 284_120) },
    { name: { en: "Cushion", es: "Colchón" }, v: wobble(30, 745_000, 780_000) },
  ];
  return (
    <div className="space-y-4">
      {rows.map((r) => (
        <div key={r.name.en} className="flex items-center gap-4">
          <span className="w-24 text-callout text-ink-2">{w(r.name)}</span>
          <Sparkline values={r.v} className="flex-1" />
          <span className="text-callout font-semibold">
            <Money cents={r.v[r.v.length - 1] ?? 0} {...m} />
          </span>
        </div>
      ))}
    </div>
  );
}

function Framed() {
  const w = useWords();
  const m = useMoney();
  const values = wobble(12, 612_000, 780_000);
  const title = w({
    en: "Emergency fund, last 12 months",
    es: "Fondo de emergencia, últimos 12 meses",
  });
  return (
    <ChartFrame
      title={title}
      showTitle
      summary={<SeriesSummary values={values} {...m} />}
      table={{
        columns: [w({ en: "Month", es: "Mes" }), w({ en: "Balance", es: "Saldo" })],
        rows: values.map((v, i) => ({
          key: String(i),
          cells: [String(i + 1), <Money key="v" cents={v} {...m} />],
        })),
      }}
    >
      <AreaLine values={values} height={140} />
    </ChartFrame>
  );
}

export const charts: Chapter = {
  slug: "charts",
  part: "looks",
  icon: ChartSpline,
  hub: "plan",
  title: {
    en: "Every chart, and the question it answers",
    es: "Cada gráfico, y la pregunta que responde",
  },
  short: { en: "Charts", es: "Gráficos" },
  summary: {
    en: "A chart earns its place by answering something faster than a number could. These are the app's own, drawn here with invented figures.",
    es: "Un gráfico se gana su sitio si responde a algo más rápido que un número. Estos son los de la app, dibujados aquí con cifras inventadas.",
  },
  sections: [
    {
      id: "pick",
      title: { en: "Which chart for which question", es: "Qué gráfico para qué pregunta" },
      lead: {
        en: "Start from the question. The shape follows.",
        es: "Empieza por la pregunta. La forma viene sola.",
      },
      body: () => (
        <DataTable
          caption={{ en: "Choosing a chart", es: "Elegir un gráfico" }}
          head={[
            { en: "You're asking", es: "Te preguntas" },
            { en: "Use", es: "Usa" },
          ]}
          rows={[
            [
              { en: "How has this changed?", es: "¿Cómo ha cambiado?" },
              { en: "[A line](#time)", es: "[Una línea](#time)" },
            ],
            [
              { en: "Am I on track?", es: "¿Voy bien?" },
              {
                en: "[A bar with a mark, or a vessel](#target)",
                es: "[Una barra con marca, o un recipiente](#target)",
              },
            ],
            [
              { en: "What is it made of?", es: "¿De qué se compone?" },
              {
                en: "[A ring, tiles or a staircase](#parts)",
                es: "[Un anillo, un mosaico o una escalera](#parts)",
              },
            ],
            [
              { en: "Which is bigger?", es: "¿Cuál es mayor?" },
              { en: "[Bars](#compare)", es: "[Barras](#compare)" },
            ],
            [
              { en: "When, and where?", es: "¿Cuándo y dónde?" },
              {
                en: "[A calendar, a timeline, a map](#when)",
                es: "[Un calendario, una línea de tiempo, un mapa](#when)",
              },
            ],
          ]}
        />
      ),
    },
    {
      id: "time",
      title: { en: "How has it changed?", es: "¿Cómo ha cambiado?" },
      lead: {
        en: "Lines, because the eye follows a line without being told to.",
        es: "Líneas, porque el ojo sigue una línea sin que se lo pidan.",
      },
      body: () => (
        <div className="space-y-14">
          <Chart
            file="hero-chart"
            hub="home"
            question={{
              en: "How much do I have, and how did I get here?",
              es: "¿Cuánto tengo y cómo he llegado aquí?",
            }}
            read={{
              en: "No axes: the figure above gives the value. In the app you drag along the line, or use the arrow keys, and the figure changes to that day.",
              es: "Sin ejes: la cifra de arriba da el valor. En la app recorres la línea con el dedo o con las flechas, y la cifra cambia a la de ese día.",
            }}
            where={{
              en: "Home and Investments, at the top.",
              es: "Inicio e Inversiones, arriba del todo.",
            }}
          >
            <SampleHero />
          </Chart>
          <Chart
            file="pace-lines"
            hub="home"
            question={{
              en: "Am I spending faster than last month?",
              es: "¿Gasto más rápido que el mes pasado?",
            }}
            read={{
              en: "Solid is this month, up to today. Dashed is all of last month. Below the dashes is good.",
              es: "La continua es este mes, hasta hoy. La discontinua, todo el mes pasado. Por debajo de ella, vas bien.",
            }}
            where={{
              en: "Home, stories and the monthly recap.",
              es: "Inicio, historias y el resumen mensual.",
            }}
          >
            <PaceLines
              current={PACE.current}
              previous={PACE.previous}
              days={PACE.days}
              height={160}
            />
          </Chart>
          <Chart
            file="sparkline"
            hub="home"
            question={{
              en: "Roughly, which way is this going?",
              es: "A grandes rasgos, ¿hacia dónde va?",
            }}
            read={{
              en: "Only the shape matters. Mint if it ended higher than it began, coral if lower.",
              es: "Solo importa la forma. Menta si acabó más alto de lo que empezó, coral si acabó más bajo.",
            }}
            where={{
              en: "Beside each account and in some stories.",
              es: "Junto a cada cuenta y en algunas historias.",
            }}
          >
            <Sparks />
          </Chart>
          <Chart
            file="multi-line"
            hub="invest"
            question={{
              en: "Did the advice beat doing nothing clever?",
              es: "¿El consejo ganó a no hacer nada especial?",
            }}
            read={{
              en: "Every line starts from the same point, marked by the level line. The dashed one is the plain rules, the rival to beat.",
              es: "Todas las líneas salen del mismo punto, marcado por la línea horizontal. La discontinua son las reglas simples, el rival a batir.",
            }}
            where={{
              en: "Investments, in the track record.",
              es: "Inversiones, en el historial del asesor.",
            }}
          >
            <Compared />
          </Chart>
          <Chart
            file="stacked-area"
            hub="money"
            question={{ en: "When will I be out of debt?", es: "¿Cuándo saldré de deudas?" }}
            read={{
              en: "The height is everything you owe. Each band is one debt. The day it touches the floor is the day you're free.",
              es: "La altura es todo lo que debes. Cada banda es una deuda. El día que toca el suelo es el día en que quedas libre.",
            }}
            where={{
              en: "Banks & cards, in the payoff plan.",
              es: "Bancos y tarjetas, en el plan de pago.",
            }}
          >
            <Debts />
          </Chart>
          <Chart
            file="fan-chart"
            hub="invest"
            question={{
              en: "What might this be worth in 20 years?",
              es: "¿Cuánto podría valer dentro de 20 años?",
            }}
            read={{
              en: "The line is the middle outcome. The bands are the likely range: 8 of every 10 imagined futures fall inside the wide one. It widens because the future does.",
              es: "La línea es el resultado central. Las bandas son lo probable: 8 de cada 10 futuros imaginados caen dentro de la ancha. Se abre porque el futuro también.",
            }}
            where={{ en: "Investments, under each plan.", es: "Inversiones, bajo cada plan." }}
          >
            <Projection />
          </Chart>
        </div>
      ),
    },
    {
      id: "target",
      title: { en: "Am I on track?", es: "¿Voy bien?" },
      lead: {
        en: "A value means little without what it was meant to be.",
        es: "Un valor dice poco sin saber cuál debía ser.",
      },
      body: () => (
        <div className="space-y-14">
          <Chart
            file="bullet"
            hub="plan"
            question={{
              en: "Will this budget last the month?",
              es: "¿Me llega este presupuesto a fin de mes?",
            }}
            read={{
              en: "The bar is what you've spent, the tall mark is the limit, the dashed mark is where an even pace would be today. Mint is fine, amber is too fast, coral is over.",
              es: "La barra es lo gastado, la marca alta es el límite y la discontinua, dónde estaría hoy un ritmo constante. Menta va bien, ámbar va deprisa, coral se ha pasado.",
            }}
            where={{
              en: "Budgets, Home, Goals and Investments.",
              es: "Presupuestos, Inicio, Metas e Inversiones.",
            }}
          >
            <Budgets />
          </Chart>
          <Chart
            file="liquid-gauge"
            hub="plan"
            question={{ en: "How full is it?", es: "¿Cómo de lleno está?" }}
            read={{
              en: "A vessel with water in it, the signature of the design. The surface moves a little, and lies flat when it's full, empty, or you've asked for less motion.",
              es: "Un recipiente con agua, la firma del diseño. La superficie se mueve un poco, y queda plana si está lleno, vacío o has pedido menos movimiento.",
            }}
            where={{
              en: "Goals, the budget summary and the emergency fund on Home.",
              es: "Metas, el resumen de presupuestos y el fondo de emergencia en Inicio.",
            }}
          >
            <Gauges />
          </Chart>
          <Chart
            file="progress-ring"
            hub="money"
            question={{ en: "How much is left?", es: "¿Cuánto queda?" }}
            read={{
              en: "The ring empties as time runs out. Small enough for a list.",
              es: "El anillo se vacía según se acaba el tiempo. Lo bastante pequeño para una lista.",
            }}
            where={{
              en: "Bank connections, and a few stories.",
              es: "Conexiones con bancos y algunas historias.",
            }}
          >
            <Rings />
          </Chart>
        </div>
      ),
    },
    {
      id: "parts",
      title: { en: "What is it made of?", es: "¿De qué se compone?" },
      lead: {
        en: "Parts of a whole, and the road from one total to another.",
        es: "Partes de un todo, y el camino de un total a otro.",
      },
      body: () => (
        <div className="space-y-14">
          <Chart
            file="waterfall"
            hub="home"
            question={{ en: "Where did my salary go?", es: "¿En qué se fue la nómina?" }}
            read={{
              en: "Start at the left with what came in. Each step down is something you paid. What reaches the right is yours.",
              es: "Empieza a la izquierda con lo que entró. Cada escalón hacia abajo es algo que pagaste. Lo que llega a la derecha es tuyo.",
            }}
            where={{
              en: "Home, Predictions, the recap, and how much to invest.",
              es: "Inicio, Previsiones, el resumen y cuánto invertir.",
            }}
          >
            <MonthWaterfall />
          </Chart>
          <Chart
            file="donut"
            hub="home"
            question={{ en: "What takes the largest share?", es: "¿Qué se lleva la mayor parte?" }}
            read={{
              en: "Six slices at most; the small ones join “Other”. The list beside it has the exact figures, because angles are hard to compare.",
              es: "Seis porciones como mucho; las pequeñas se juntan en «Otros». La lista de al lado da las cifras exactas, porque los ángulos se comparan mal.",
            }}
            where={{ en: "Home and Investments.", es: "Inicio e Inversiones." }}
          >
            <SpendingDonut />
          </Chart>
          <Chart
            file="treemap"
            hub="invest"
            question={{
              en: "Am I putting too much in one place?",
              es: "¿Tengo demasiado en un solo sitio?",
            }}
            read={{
              en: "Area is value. One tile covering the wall is a concentration you can see before you read a number.",
              es: "El área es el valor. Una pieza que ocupa toda la pared es una concentración que se ve antes de leer un número.",
            }}
            where={{ en: "Investments, Portfolio tab.", es: "Inversiones, pestaña Cartera." }}
          >
            <Holdings />
          </Chart>
          <Chart
            file="sankey"
            hub="money"
            question={{
              en: "How does money travel from here to there?",
              es: "¿Cómo viaja el dinero de aquí a allí?",
            }}
            read={{
              en: "The width of a ribbon is the amount. It takes the colour of where it came from.",
              es: "El ancho de una cinta es el importe. Lleva el color de su origen.",
            }}
            where={{
              en: "Only the component kit for now. No page of the app uses it yet.",
              es: "Por ahora, solo el catálogo de componentes. Aún no lo usa ninguna página.",
            }}
          >
            <Flow />
          </Chart>
        </div>
      ),
    },
    {
      id: "compare",
      title: { en: "Which is bigger?", es: "¿Cuál es mayor?" },
      lead: {
        en: "Bars from a shared baseline, the comparison people make most accurately.",
        es: "Barras desde la misma base, la comparación que mejor hacemos.",
      },
      body: () => (
        <div className="space-y-14">
          <Chart
            file="bars"
            hub="home"
            question={{
              en: "Which months did I spend more than I earned?",
              es: "¿Qué meses gasté más de lo que gané?",
            }}
            read={{
              en: "Income up, spending down, one pair per month. The current month stands out from the rest.",
              es: "Los ingresos hacia arriba, los gastos hacia abajo, una pareja por mes. El mes actual destaca sobre el resto.",
            }}
            where={{
              en: "Home, Budgets, Predictions, Investments and the coach.",
              es: "Inicio, Presupuestos, Previsiones, Inversiones y el coach.",
            }}
          >
            <MonthBars />
          </Chart>
          <Chart
            file="bar-list"
            hub="money"
            question={{ en: "Where do I spend the most?", es: "¿Dónde gasto más?" }}
            read={{
              en: "A ranking you can read as a list. The bar behind each name does the comparing.",
              es: "Una clasificación que se lee como una lista. La barra tras cada nombre hace la comparación.",
            }}
            where={{
              en: "Transactions, Travels, Opportunities, Predictions and the coach.",
              es: "Movimientos, Viajes, Oportunidades, Previsiones y el coach.",
            }}
          >
            <Merchants />
          </Chart>
        </div>
      ),
    },
    {
      id: "when",
      title: { en: "When, and where?", es: "¿Cuándo y dónde?" },
      lead: {
        en: "Time and place have shapes people already know.",
        es: "El tiempo y el lugar tienen formas que ya conocemos.",
      },
      body: () => (
        <div className="space-y-14">
          <Chart
            file="calendar-heatmap"
            hub="money"
            question={{ en: "Which days do I overspend?", es: "¿Qué días me paso?" }}
            read={{
              en: "One square a day, one column a week. Coral days cost you, mint days left you ahead, and stronger means more.",
              es: "Un cuadro por día, una columna por semana. Los días coral te costaron, los menta te dejaron por delante, y más intenso es más.",
            }}
            where={{ en: "Transactions.", es: "Movimientos." }}
          >
            <Heatmap />
          </Chart>
          <Chart
            file="timeline"
            hub="money"
            question={{
              en: "How were my trips spread over the year?",
              es: "¿Cómo se repartieron mis viajes en el año?",
            }}
            read={{
              en: "A bar from the first day to the last. The name sits wherever there's room, so a five-day trip is still readable.",
              es: "Una barra del primer día al último. El nombre va donde haya sitio, así un viaje de cinco días también se lee.",
            }}
            where={{
              en: "Travels, and the order in which debts end.",
              es: "Viajes, y el orden en que terminan las deudas.",
            }}
          >
            <Trips />
          </Chart>
          <Chart
            file="world-map"
            hub="money"
            question={{ en: "Where have I been?", es: "¿Dónde he estado?" }}
            read={{
              en: "Darker or brighter means more trips. Your home country is outlined.",
              es: "Más intenso significa más viajes. Tu país lleva un contorno.",
            }}
            where={{ en: "Travels.", es: "Viajes." }}
          >
            <Countries />
          </Chart>
        </div>
      ),
    },
    {
      id: "frame",
      title: { en: "What every chart comes with", es: "Lo que acompaña a cada gráfico" },
      lead: {
        en: "A drawing says nothing to someone who can't see it. So each one sits in a frame that says it in words too.",
        es: "Un dibujo no dice nada a quien no lo ve. Por eso cada uno va en un marco que lo cuenta también con palabras.",
      },
      body: () => (
        <>
          <div className="contents" data-chart="chart-frame">
            <Demo
              hub="plan"
              label={{
                en: "`chart-frame` around an `area-line`. Open the data underneath",
                es: "`chart-frame` alrededor de un `area-line`. Abre los datos de debajo",
              }}
            >
              <div data-chart="area-line">
                <Framed />
              </div>
            </Demo>
          </div>
          <Bullets
            items={[
              {
                en: "**A sentence** for screen readers, written by `series-summary`: where it started, where it ended, its highest and lowest.",
                es: "**Una frase** para lectores de pantalla, escrita por `series-summary`: dónde empezó, dónde acabó, su máximo y su mínimo.",
              },
              {
                en: "**The figures as a table,** for anyone who wants them. Useful with eyesight in perfect order, too.",
                es: "**Las cifras en una tabla,** para quien las quiera. También es útil con la vista perfecta.",
              },
              {
                en: "**An honest blank.** With too few points it says so instead of drawing a misleading line.",
                es: "**Un hueco honesto.** Con pocos puntos lo dice, en vez de dibujar una línea engañosa.",
              },
              {
                en: "**A legend** (`legend`) whenever colour carries a name.",
                es: "**Una leyenda** (`legend`) siempre que un color represente un nombre.",
              },
            ]}
          />
          <span hidden data-chart="series-summary" />
          <span hidden data-chart="legend" />
          <Note kind="why" title={{ en: "Why draw them by hand", es: "Por qué dibujarlos a mano" }}>
            {{
              en: "A charting library adds a lot of code to every page and brings its own look. These are plain SVG, drawn on the server, so they appear with the page and work without JavaScript. Only the line you can drag along needs any. The mathematics behind them is separate and has its own tests.",
              es: "Una librería de gráficos añade mucho código a cada página y trae su propio aspecto. Estos son SVG simple, dibujado en el servidor, así que aparecen con la página y funcionan sin JavaScript. Solo lo necesita la línea que se recorre con el dedo. Las matemáticas van aparte y tienen sus propias pruebas.",
            }}
          </Note>
          <P
            en="One detail worth copying: a line with thousands of days is reduced to about 120 points before it's drawn, by a method that keeps the peaks and dips. The eye sees the same line and the page stays light."
            es="Un detalle que merece copiarse: una línea con miles de días se reduce a unos 120 puntos antes de dibujarse, con un método que conserva los picos y los valles. El ojo ve la misma línea y la página pesa poco."
          />
          <Files
            paths={[
              "src/lib/charts/",
              "src/lib/charts/lttb.ts",
              "src/components/charts/chart-frame.tsx",
            ]}
          />
        </>
      ),
    },
  ],
};
