import { CandlestickChart } from "lucide-react";
import { AnalysisPipeline, FifoLots, MonitorLoop, TierBars } from "../diagrams/invest";
import { Bullets, Cards, DataTable, Files, H, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";

export const investments: Chapter = {
  slug: "investments",
  part: "works",
  icon: CandlestickChart,
  hub: "invest",
  title: { en: "Inside the Investments tool", es: "La herramienta de Inversiones por dentro" },
  short: { en: "Investments", es: "Inversiones" },
  summary: {
    en: "The largest part of the project: a ledger that knows your real gain, a planner that shows its working, and a monitor that watches while you don't.",
    es: "La parte más grande del proyecto: un libro que conoce tu ganancia real, un planificador que enseña sus cuentas y un vigilante que mira cuando tú no miras.",
  },
  sections: [
    {
      id: "notice",
      title: { en: "Before anything else", es: "Antes de nada" },
      lead: {
        en: "This is automated software, not a licensed adviser. It can be wrong and you can lose money.",
        es: "Esto es software automático, no un asesor con licencia. Puede equivocarse y puedes perder dinero.",
      },
      body: () => (
        <P
          en="The app shows the same notice and asks you to acknowledge it before you record anything. The tool is on in local mode and off in hosted mode unless whoever runs the server turns it on."
          es="La app muestra el mismo aviso y pide que lo aceptes antes de registrar nada. La herramienta está activada en modo local y desactivada en modo alojado, salvo que la active quien lleva el servidor."
        />
      ),
    },
    {
      id: "ledger",
      title: { en: "A ledger, not a balance", es: "Un libro, no un saldo" },
      lead: {
        en: "The app never stores “you have 5 units”. It stores what you did and works out the rest.",
        es: "La app nunca guarda «tienes 5 participaciones». Guarda lo que hiciste y calcula el resto.",
      },
      body: () => (
        <>
          <FifoLots />
          <Bullets
            items={[
              {
                en: "**First in, first out** is Spain's rule for identical securities, counted across all your brokers together.",
                es: "**Primero en entrar, primero en salir** es la regla española para valores idénticos, contando todos tus brókeres juntos.",
              },
              {
                en: "**The gain is split in two:** how much came from the price, and how much from the exchange rate.",
                es: "**La ganancia se divide en dos:** cuánto viene del precio y cuánto del cambio de moneda.",
              },
              {
                en: "**Impossible entries are refused.** You can't sell more than you held that day, even when editing the past.",
                es: "**Lo imposible se rechaza.** No puedes vender más de lo que tenías ese día, ni siquiera al corregir el pasado.",
              },
            ]}
          />
          <Files
            paths={[
              "src/lib/investments/lots.ts",
              "src/lib/investments/ledger.ts",
              "src/lib/investments/portfolio.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "tiers",
      title: { en: "Three levels of risk", es: "Tres niveles de riesgo" },
      lead: {
        en: "Each level is a recipe with fixed proportions. Your answers about age, horizon and nerves suggest one; you can pick another.",
        es: "Cada nivel es una receta con proporciones fijas. Tus respuestas sobre edad, plazo y nervios sugieren una; puedes elegir otra.",
      },
      body: () => (
        <>
          <TierBars />
          <P
            en="These bars are drawn from the numbers in the code, so they can't drift from it. Each part may move a few points around its target. Themes and single shares are optional extras, and the rules-only plan doesn't use them."
            es="Estas barras se dibujan con los números del código, así que no pueden desviarse de él. Cada parte puede moverse unos puntos alrededor de su objetivo. Los temas y las acciones sueltas son extras opcionales, y el plan hecho solo con reglas no los usa."
          />
          <Files paths={["src/lib/investments/tiers.ts"]} />
        </>
      ),
    },
    {
      id: "howmuch",
      title: { en: "How much to invest", es: "Cuánto invertir" },
      lead: {
        en: "The first question isn't what to buy. It's whether any money is free to invest at all.",
        es: "La primera pregunta no es qué comprar. Es si hay dinero libre para invertir.",
      },
      body: () => (
        <>
          <DataTable
            caption={{
              en: "How the investable amount is worked out",
              es: "Cómo se calcula lo invertible",
            }}
            head={[
              { en: "Step", es: "Paso" },
              { en: "What happens", es: "Qué pasa" },
            ]}
            rows={[
              [
                { en: "Start with", es: "Empieza con" },
                { en: "Money in bank and cash accounts", es: "El dinero en cuentas y efectivo" },
              ],
              [
                { en: "Set aside", es: "Aparta" },
                {
                  en: "An emergency fund of 3 to 6 months: more with dependants, a varying income or a cautious profile",
                  es: "Un fondo de emergencia de 3 a 6 meses: más si hay personas a cargo, ingresos variables o un perfil prudente",
                },
              ],
              [
                { en: "Set aside", es: "Aparta" },
                { en: "One month of spending", es: "Un mes de gastos" },
              ],
              [
                { en: "Set aside", es: "Aparta" },
                { en: "Goals due within two years", es: "Las metas a menos de dos años" },
              ],
              [
                { en: "What's left", es: "Lo que queda" },
                { en: "Can be invested, if you want", es: "Se puede invertir, si quieres" },
              ],
            ]}
          />
          <Note
            kind="watch"
            title={{
              en: "When the answer is “not yet”",
              es: "Cuando la respuesta es «todavía no»",
            }}
          >
            {{
              en: "New money is held back while you have debt at 6% a year or more, too little history, a horizon under three years, or no emergency fund. Expensive debt is checked first: paying it off beats what investing is likely to earn.",
              es: "No se propone dinero nuevo mientras tengas deuda al 6 % anual o más, poco historial, un plazo menor de tres años o ningún fondo de emergencia. La deuda cara se mira primero: pagarla rinde más que lo que probablemente ganarías invirtiendo.",
            }}
          </Note>
          <Files paths={["src/lib/investments/sizing.ts", "src/lib/debts/payoff.ts"]} />
        </>
      ),
    },
    {
      id: "analysis",
      title: { en: "How a plan is made", es: "Cómo se hace un plan" },
      lead: {
        en: "Rules make a sensible plan first. Everything after that has to earn the right to change it.",
        es: "Primero, las reglas hacen un plan sensato. Todo lo que viene después tiene que ganarse el derecho a cambiarlo.",
      },
      body: () => (
        <>
          <AnalysisPipeline />
          <H en="What the model may do in step 5" es="Qué puede hacer el modelo en el paso 5" />
          <Cards
            items={[
              {
                title: { en: "Brief", es: "Panorama" },
                body: {
                  en: "Describes the market from public figures and headlines. Asked three times.",
                  es: "Describe el mercado con cifras públicas y titulares. Se le pregunta tres veces.",
                },
              },
              {
                title: { en: "Research", es: "Investigación" },
                body: {
                  en: "Scores each candidate from −2 to +2. The middle of three answers counts, less so when they disagree, and it only nudges the optimizer.",
                  es: "Puntúa cada candidato de −2 a +2. Cuenta la respuesta central de tres, menos si no coinciden, y solo empuja un poco al optimizador.",
                },
              },
              {
                title: { en: "Explanation", es: "Explicación" },
                body: {
                  en: "Says in plain words why the plan looks this way. A sentence with a number must cite a fact the app holds.",
                  es: "Cuenta con palabras sencillas por qué el plan es así. Una frase con un número debe citar un dato que la app tenga.",
                },
              },
              {
                title: { en: "Check", es: "Comprobación" },
                body: {
                  en: "A separate call compares each sentence with the facts it cites. What fails is rewritten once, or removed.",
                  es: "Otra llamada independiente compara cada frase con los datos que cita. Lo que falla se reescribe una vez, o se quita.",
                },
              },
            ]}
          />
          <P
            en="That's the full version, with a cloud model. A model on your own computer only writes the explanation. With no model at all, you still get the plan and its numbers, without the prose."
            es="Esa es la versión completa, con un modelo en la nube. Un modelo en tu ordenador solo escribe la explicación. Sin ningún modelo, sigues teniendo el plan y sus números, sin el texto."
          />
          <Note
            kind="why"
            title={{
              en: "Why it often changes nothing",
              es: "Por qué muchas veces no cambia nada",
            }}
          >
            {{
              en: "A plan that changes every night costs fees and taxes. As a rule, a new one replaces the old only if something moves by 3 points or more **and** the expected benefit is greater than the cost of switching. Otherwise the app notes that it looked and found no reason to change.",
              es: "Un plan que cambia cada noche cuesta comisiones e impuestos. Por norma, uno nuevo sustituye al anterior solo si algo se mueve 3 puntos o más **y** el beneficio esperado supera el coste del cambio. Si no, la app anota que lo miró y no encontró motivo.",
            }}
          </Note>
          <Files
            paths={[
              "src/lib/investments/analysis/run.ts",
              "src/lib/investments/analysis/quant.ts",
              "src/lib/investments/analysis/stages.ts",
              "src/lib/investments/analysis/stability.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "monitor",
      title: { en: "Watching what you hold", es: "Vigilar lo que tienes" },
      lead: {
        en: "A clock inside the server checks prices and news, and raises an alert only when there's something to say.",
        es: "Un reloj dentro del servidor mira precios y noticias, y avisa solo cuando hay algo que decir.",
      },
      body: () => (
        <>
          <MonitorLoop />
          <DataTable
            caption={{ en: "What triggers an alert", es: "Qué provoca una alerta" }}
            head={[
              { en: "Signal", es: "Señal" },
              { en: "It means", es: "Significa" },
            ]}
            rows={[
              [
                { en: "Fall from your price", es: "Caída desde tu precio" },
                {
                  en: "8%, 12% or 20% below what you paid, by risk level",
                  es: "Un 8 %, 12 % o 20 % bajo lo que pagaste, según el nivel",
                },
              ],
              [
                { en: "Fall from its peak", es: "Caída desde su máximo" },
                {
                  en: "10%, 15% or 25% below its best close since you bought",
                  es: "Un 10 %, 15 % o 25 % bajo su mejor cierre desde que compraste",
                },
              ],
              [
                { en: "Broken trend", es: "Tendencia rota" },
                {
                  en: "Two closes under the 200-day average after weeks above it",
                  es: "Dos cierres bajo la media de 200 días tras semanas por encima",
                },
              ],
              [
                { en: "Nervous market", es: "Mercado nervioso" },
                {
                  en: "A month moving 1.8 times as much as its usual year",
                  es: "Un mes que se mueve 1,8 veces más que su año habitual",
                },
              ],
              [
                { en: "Sudden shock", es: "Golpe repentino" },
                {
                  en: "A one-day fall three times its normal swing, confirmed the next day",
                  es: "Una caída en un día tres veces mayor de lo normal, confirmada al siguiente",
                },
              ],
              [
                { en: "Bad news", es: "Malas noticias" },
                {
                  en: "Two worrying headlines within a day",
                  es: "Dos titulares preocupantes en un día",
                },
              ],
            ]}
          />
          <Note
            kind="why"
            title={{
              en: "Your core funds never get a “sell”",
              es: "Tus fondos principales nunca reciben un «vende»",
            }}
          >
            {{
              en: "Selling a world fund after a fall is the classic mistake. For broad funds, bonds and cash, the app puts the fall in context and suggests rebalancing at most. Only the riskier extras, metals and foreign currency can get a sell call, always with the numbers and what followed similar signals in the past.",
              es: "Vender un fondo mundial tras una caída es el error clásico. Con fondos amplios, bonos y efectivo, la app pone la caída en contexto y como mucho sugiere reequilibrar. Solo los extras con más riesgo, los metales y la moneda extranjera pueden recibir un aviso de venta, siempre con los números y con lo que pasó tras señales parecidas.",
            }}
          </Note>
          <Files
            paths={[
              "src/lib/investments/review/triggers.ts",
              "src/lib/investments/scheduler/jobs.ts",
              "src/lib/investments/alerts.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "memory",
      title: { en: "Learning from itself", es: "Aprender de sí misma" },
      lead: {
        en: "It keeps a diary of what it said and what you did, and it grades its own advice.",
        es: "Lleva un diario de lo que dijo y lo que hiciste, y pone nota a sus propios consejos.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**Memory.** The next analysis sees your recent decisions as short fixed phrases. Notes you type yourself are never sent.",
                es: "**Memoria.** El siguiente análisis ve tus decisiones recientes como frases cortas y fijas. Las notas que escribes nunca se envían.",
              },
              {
                en: "**An honest score.** Each plan is judged from the day **after** it was made, so it can't claim a rise it had already seen.",
                es: "**Una nota honesta.** Cada plan se juzga desde el día **siguiente** a hacerse, así que no puede apuntarse una subida que ya había visto.",
              },
              {
                en: "**The model has to earn its weight.** Once enough of its opinions are old enough to judge, a poor record makes them count for less.",
                es: "**El modelo tiene que ganarse su peso.** Cuando hay bastantes opiniones suyas que ya se pueden juzgar, un mal historial hace que cuenten menos.",
              },
            ]}
          />
          <Files
            paths={[
              "src/lib/investments/memory.ts",
              "src/lib/investments/track-record.ts",
              "src/lib/investments/analysis/calibration.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "tax",
      title: { en: "Tax, for Spain", es: "Impuestos, para España" },
      lead: {
        en: "An estimate of each year's savings tax, including the rules people forget.",
        es: "Una estimación del impuesto del ahorro de cada año, incluidas las reglas que se olvidan.",
      },
      body: () => (
        <>
          <P
            en="It handles gains, losses and dividends, the two-month rule (sell at a loss, buy back too soon, and the loss has to wait), the offset of up to 25% against dividends, and losses carried forward four years. It's an estimate; your tax return is yours."
            es="Tiene en cuenta ganancias, pérdidas y dividendos, la regla de los dos meses (si vendes con pérdida y recompras demasiado pronto, la pérdida tiene que esperar), la compensación de hasta el 25 % con dividendos y las pérdidas de los cuatro años anteriores. Es una estimación; tu declaración es cosa tuya."
          />
          <Files paths={["src/lib/investments/tax/es.ts"]} />
        </>
      ),
    },
  ],
};
