import { Lightbulb } from "lucide-react";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Waterfall } from "@/components/charts/waterfall";
import { Money } from "@/components/money/money";
import { GlassCard } from "@/components/ui/glass-card";
import { Derived, ImportPipeline, RecurringTest, TransferPair } from "../diagrams/insight";
import { Bullets, DataTable, Demo, Files, H, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { useMoney } from "../lib/sample";
import { useWords } from "../lib/text";

function ForecastSteps() {
  const w = useWords();
  const money = useMoney();
  const m = (cents: number) => <Money cents={cents} {...money} round />;
  const steps = [
    { key: "in", label: w({ en: "Salary", es: "Nómina" }), value: 285_000 },
    { key: "fixed", label: w({ en: "Fixed", es: "Fijo" }), value: -118_000 },
    { key: "habit", label: w({ en: "Habitual", es: "Habitual" }), value: -56_000 },
    { key: "rest", label: w({ en: "Typical rest", es: "Resto típico" }), value: -47_000 },
    { key: "left", label: w({ en: "Left", es: "Queda" }), value: 0, total: true },
  ];
  const title = w({ en: "Next month, step by step", es: "El mes que viene, paso a paso" });
  return (
    <GlassCard className="space-y-3">
      <h4 className="text-headline">{title}</h4>
      <ChartFrame
        title={title}
        table={{
          columns: [w({ en: "Step", es: "Paso" }), w({ en: "Amount", es: "Importe" })],
          rows: steps.map((s) => ({ key: s.key, cells: [s.label, m(s.total ? 64_000 : s.value)] })),
        }}
      >
        <Waterfall steps={steps.map((s) => ({ ...s, display: m(s.total ? 64_000 : s.value) }))} />
      </ChartFrame>
    </GlassCard>
  );
}

export const insight: Chapter = {
  slug: "insight",
  part: "works",
  icon: Lightbulb,
  hub: "money",
  title: { en: "From bank row to insight", es: "Del banco al aviso" },
  short: { en: "From bank row to insight", es: "Del banco al aviso" },
  summary: {
    en: "How a line like “COMPRA TARJ 4821 MERCADONA” becomes “you've spent less on groceries than last month”, with rules you could check by hand.",
    es: "Cómo una línea como «COMPRA TARJ 4821 MERCADONA» se convierte en «has gastado menos en el súper que el mes pasado», con reglas que podrías comprobar a mano.",
  },
  sections: [
    {
      id: "in",
      title: { en: "Getting in", es: "Entrar" },
      lead: {
        en: "Only one piece of code may add payments, so there's only one place where duplicates have to be stopped.",
        es: "Solo una pieza de código puede añadir pagos, así que los duplicados solo hay que pararlos en un sitio.",
      },
      body: () => (
        <>
          <ImportPipeline />
          <Bullets
            items={[
              {
                en: "**Bank payments have an id.** Same account, same id: it's already here.",
                es: "**Los pagos del banco tienen un id.** Misma cuenta, mismo id: ya está aquí.",
              },
              {
                en: "**Files don't.** The app makes one from the payment's contents. Two identical coffees on one day are told apart by counting them.",
                es: "**Los de archivos no.** La app crea uno con el contenido del pago. Dos cafés idénticos el mismo día se distinguen contándolos.",
              },
              {
                en: "**A file and a bank can overlap.** When both bring the same payment, they're matched by day and amount, and only one stays.",
                es: "**Un archivo y un banco pueden coincidir.** Si ambos traen el mismo pago, se emparejan por día e importe, y solo queda uno.",
              },
            ]}
          />
          <Files
            paths={["src/lib/ingest/pipeline.ts", "src/lib/ingest/identity.ts", "src/lib/import/"]}
          />
        </>
      ),
    },
    {
      id: "derived",
      title: { en: "Reading between the lines", es: "Leer entre líneas" },
      lead: {
        en: "No trained model here, only arithmetic. A few months of one person's payments aren't enough to train anything, and you need to be able to trust the result.",
        es: "Aquí no hay ningún modelo entrenado, solo aritmética. Unos meses de pagos de una persona no bastan para entrenar nada, y tienes que poder fiarte del resultado.",
      },
      body: () => <Derived />,
    },
    {
      id: "recurring",
      title: { en: "Finding subscriptions", es: "Encontrar suscripciones" },
      lead: {
        en: "Something is recurring when it comes back at a steady rhythm for a steady amount.",
        es: "Algo es recurrente cuando vuelve a un ritmo estable por un importe estable.",
      },
      body: () => (
        <>
          <RecurringTest />
          <P
            en="Income is held to a tighter standard than spending. A salary hardly moves, while money from friends does, and calling that “income” would spoil the forecast. If you pause a subscription yourself, no later run changes your mind for you."
            es="A los ingresos se les exige más que a los gastos. Una nómina casi no varía, y el dinero de los amigos sí; llamarlo «ingreso» estropearía la previsión. Si pausas una suscripción, ninguna pasada posterior cambia tu decisión."
          />
          <Files paths={["src/lib/recurring/detect.ts", "src/lib/recurring/price-increase.ts"]} />
        </>
      ),
    },
    {
      id: "transfers",
      title: { en: "Ignoring your own transfers", es: "Ignorar tus propias transferencias" },
      lead: {
        en: "Without this step, every move to savings would look like a big expense and a big income.",
        es: "Sin este paso, cada traspaso a ahorro parecería un gran gasto y un gran ingreso.",
      },
      body: () => (
        <>
          <TransferPair />
          <Files paths={["src/lib/transfers/detect.ts"]} />
        </>
      ),
    },
    {
      id: "forecast",
      title: { en: "Looking ahead", es: "Mirar adelante" },
      lead: {
        en: "Next month is what's fixed, plus what you always do, plus a typical amount of everything else.",
        es: "El mes que viene es lo fijo, más lo que siempre haces, más una cantidad típica de todo lo demás.",
      },
      body: () => (
        <>
          <Demo
            still
            hub="plan"
            label={{
              en: "The same waterfall chart Predictions uses",
              es: "La misma cascada que usa Previsiones",
            }}
          >
            <ForecastSteps />
          </Demo>
          <Note kind="why" title={{ en: "Median, not average", es: "La mediana, no la media" }}>
            {{
              en: "Say the unpredictable part of five months was €400, €450, €420, €2,600 and €430. The €2,600 was a holiday. The average is €860, a month that never happened. The median is €430, a normal month. One holiday shouldn't make every future month look expensive.",
              es: "Supón que lo imprevisible de cinco meses fue 400 €, 450 €, 420 €, 2.600 € y 430 €. Los 2.600 € fueron unas vacaciones. La media es 860 €, un mes que nunca existió. La mediana es 430 €, un mes normal. Unas vacaciones no deben encarecer todos los meses futuros.",
            }}
          </Note>
          <Files paths={["src/lib/predictions/forecast.ts"]} />
        </>
      ),
    },
    {
      id: "warnings",
      title: { en: "Deciding what to tell you", es: "Decidir qué contarte" },
      lead: {
        en: "Insights are worked out each time you look, never stored. Fix the cause and the warning is gone.",
        es: "Los avisos se calculan cada vez que miras y nunca se guardan. Si arreglas la causa, el aviso desaparece.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "Insight rules", es: "Reglas de los avisos" }}
            head={[
              { en: "You see", es: "Ves" },
              { en: "When", es: "Cuando" },
            ]}
            rows={[
              [
                { en: "Needs review", es: "Por revisar" },
                {
                  en: "Some payments have an uncertain category",
                  es: "Hay pagos con categoría dudosa",
                },
              ],
              [
                { en: "Over budget", es: "Te has pasado" },
                {
                  en: "A category went over its limit this month",
                  es: "Una categoría ha superado su límite este mes",
                },
              ],
              [
                { en: "On track", es: "Vas bien" },
                { en: "You're saving this month", es: "Este mes estás ahorrando" },
              ],
              [
                { en: "Low balance", es: "Saldo bajo" },
                {
                  en: "A linked account is under 100 of your currency",
                  es: "Una cuenta vinculada baja de 100 de tu moneda",
                },
              ],
              [
                { en: "Almost there", es: "Casi lo tienes" },
                { en: "A goal is 80% to 99% full", es: "Una meta está entre el 80 % y el 99 %" },
              ],
              [
                { en: "Price rise", es: "Subida de precio" },
                {
                  en: "A subscription charged 15% or more above its average",
                  es: "Una suscripción cobró un 15 % o más sobre su media",
                },
              ],
              [
                { en: "Investment alert", es: "Alerta de inversión" },
                {
                  en: "Something you hold needs attention, or the monitor has stopped working",
                  es: "Algo que tienes necesita atención, o el vigilante ha dejado de funcionar",
                },
              ],
            ]}
          />
          <P
            en="Each warning has a name that says exactly what it's about, such as “over budget, category 7, December 2026”. Dismiss it and that name stays quiet for 30 days. January's overspend has another name, so it speaks up."
            es="Cada aviso tiene un nombre que dice exactamente de qué va, como «te has pasado, categoría 7, diciembre de 2026». Si lo descartas, ese nombre calla 30 días. El exceso de enero tiene otro nombre, así que sí avisa."
          />
          <Files paths={["src/lib/insights/engine.ts"]} />
        </>
      ),
    },
    {
      id: "trips",
      title: { en: "Spotting a trip", es: "Detectar un viaje" },
      lead: {
        en: "Payments in another country or region, with less than two weeks between them, are one trip.",
        es: "Los pagos en otro país o región, con menos de dos semanas entre ellos, son un viaje.",
      },
      body: () => (
        <>
          <H en="What's stored is the expensive part" es="Se guarda la parte cara" />
          <P
            en="Finding trips is quick, so they're found again every time. Knowing that “Roma” is in Italy may take a question to the AI, so that answer is saved, even when the answer is “that isn't a place”. A good habit in general: before you save a result, ask which part was hard to get."
            es="Encontrar viajes es rápido, así que se vuelven a buscar cada vez. Saber que «Roma» está en Italia puede requerir una pregunta a la IA, así que esa respuesta se guarda, incluso cuando es «eso no es un lugar». Una buena costumbre en general: antes de guardar un resultado, pregúntate qué parte costó conseguir."
          />
          <Files paths={["src/lib/travels/detect.ts", "src/lib/travels/locations.ts"]} />
        </>
      ),
    },
  ],
};
