import { Brain } from "lucide-react";
import { CategoryLadder, GatewayGates, SnapshotFunnel } from "../diagrams/ai";
import { Bullets, Cards, DataTable, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { useWords } from "../lib/text";

/** The shape of `AdvisorContext`, shortened, with invented figures. */
const SNAPSHOT = `{
  "generatedAt": "2026-12-27",
  "currency": "EUR",
  "dataThrough": "2026-12",
  "accounts": {
    "totalBalance": 10641, "count": 3,
    "byPurpose": { "spending": 2841, "emergencyFund": 7800, "savings": 0 }
  },
  "months": [
    { "month": "2026-12", "income": 2850, "expense": 1547, "net": 1303,
      "categories": [{ "slug": "groceries", "spent": 243 }] }
  ],
  "topMerchants": [{ "name": "Mercado Central", "totalSpent": 214 }],
  "goals": [{ "title": "Lisbon", "target": 900, "saved": 610 }],
  "forecast": { "projectedMonthlyNet": 640 }
}`;

function Snapshot() {
  const w = useWords();
  return (
    <figure className="overflow-hidden rounded-card glass">
      <pre className="overflow-x-auto p-5 font-mono text-callout leading-relaxed text-ink-1">
        {SNAPSHOT}
      </pre>
      <figcaption className="border-t border-stroke px-5 py-3 text-callout text-ink-2">
        {w({
          en: "Shortened, with invented figures. The model gets this and your conversation, and nothing else.",
          es: "Abreviado y con cifras inventadas. El modelo recibe esto y vuestra conversación, y nada más.",
        })}
      </figcaption>
    </figure>
  );
}

export const ai: Chapter = {
  slug: "ai",
  part: "works",
  icon: Brain,
  hub: "coach",
  title: { en: "Where the AI is, and where it isn't", es: "Dónde está la IA, y dónde no" },
  short: { en: "AI", es: "IA" },
  summary: {
    en: "The model writes and guesses. Code counts, checks and decides. Keeping those jobs apart is the most important idea in the project.",
    es: "El modelo escribe y supone. El código cuenta, comprueba y decide. Separar esos trabajos es la idea más importante del proyecto.",
  },
  sections: [
    {
      id: "split",
      title: { en: "Who does what", es: "Quién hace qué" },
      lead: {
        en: "A language model is good with words and unreliable with sums. So it's never asked to do a sum.",
        es: "Un modelo de lenguaje es bueno con las palabras y poco fiable con las sumas. Así que nunca se le pide una suma.",
      },
      body: () => (
        <DataTable
          caption={{
            en: "Division of work between model and code",
            es: "Reparto de trabajo entre modelo y código",
          }}
          head={[
            { en: "Task", es: "Tarea" },
            { en: "The model", es: "El modelo" },
            { en: "The code", es: "El código" },
          ]}
          rows={[
            [
              { en: "Chat with you", es: "Hablar contigo" },
              { en: "Writes the answer", es: "Escribe la respuesta" },
              {
                en: "Works out every figure it may quote",
                es: "Calcula cada cifra que puede citar",
              },
            ],
            [
              { en: "Charts in the chat", es: "Gráficos en el chat" },
              { en: "Asks for one by name", es: "Pide uno por su nombre" },
              { en: "Draws it from your data", es: "Lo dibuja con tus datos" },
            ],
            [
              { en: "Sort payments", es: "Clasificar pagos" },
              {
                en: "Suggests a category for an unknown shop",
                es: "Sugiere categoría para un comercio desconocido",
              },
              {
                en: "Handles the rest with rules, and remembers",
                es: "Resuelve el resto con reglas, y recuerda",
              },
            ],
            [
              { en: "Read an unfamiliar bank file", es: "Leer un archivo de banco desconocido" },
              { en: "Says which column is which", es: "Dice qué es cada columna" },
              { en: "Reads the rows", es: "Lee las filas" },
            ],
            [
              { en: "Name a trip", es: "Poner nombre a un viaje" },
              { en: "Guesses the city", es: "Deduce la ciudad" },
              { en: "Finds the trip and adds it up", es: "Encuentra el viaje y lo suma" },
            ],
            [
              { en: "An investment plan", es: "Un plan de inversión" },
              { en: "Gives opinions and explains", es: "Opina y explica" },
              {
                en: "Sets every weight and checks every claim",
                es: "Fija cada peso y comprueba cada afirmación",
              },
            ],
            [
              {
                en: "Insights, forecast, subscriptions, budgets",
                es: "Avisos, previsión, suscripciones, presupuestos",
              },
              { en: "Nothing", es: "Nada" },
              { en: "All of it", es: "Todo" },
            ],
          ]}
        />
      ),
    },
    {
      id: "gateway",
      title: { en: "The only door", es: "La única puerta" },
      lead: {
        en: "One file may call a model. If any other tries, the project doesn't pass its own checks.",
        es: "Un solo archivo puede llamar a un modelo. Si otro lo intenta, el proyecto no pasa sus propias comprobaciones.",
      },
      body: () => (
        <>
          <GatewayGates />
          <Note
            kind="why"
            title={{ en: "Why consent names the model", es: "Por qué el permiso nombra el modelo" }}
          >
            {{
              en: "Agreeing to send a summary to one company isn't agreeing to send it to another. Change the provider or the model in Settings and the app asks again. For long jobs it checks before each new message, so taking your consent back works straight away.",
              es: "Aceptar enviar un resumen a una empresa no es aceptar enviarlo a otra. Si cambias el proveedor o el modelo en Ajustes, la app vuelve a preguntar. En trabajos largos lo comprueba antes de cada mensaje, así que retirar el permiso tiene efecto inmediato.",
            }}
          </Note>
          <DataTable
            caption={{ en: "Limits by use, per person", es: "Límites por uso y persona" }}
            head={[
              { en: "Use", es: "Uso" },
              { en: "Limit per person", es: "Límite por persona" },
            ]}
            rows={[
              [
                { en: "Coach", es: "Coach" },
                { en: "20 questions a minute", es: "20 preguntas por minuto" },
              ],
              [
                { en: "Categories", es: "Categorías" },
                {
                  en: "30 batches a minute, 100 payments each",
                  es: "30 lotes por minuto, de 100 pagos",
                },
              ],
              [
                { en: "File columns", es: "Columnas de archivos" },
                { en: "10 files in 5 minutes", es: "10 archivos en 5 minutos" },
              ],
              [
                { en: "Trip cities and places", es: "Ciudades y lugares de viajes" },
                { en: "30 a minute", es: "30 por minuto" },
              ],
              [
                { en: "Investment analysis", es: "Análisis de inversiones" },
                {
                  en: "About four full runs an hour",
                  es: "Unos cuatro análisis completos por hora",
                },
              ],
              [
                { en: "Review of what you hold", es: "Revisión de lo que tienes" },
                { en: "12 batches an hour", es: "12 lotes por hora" },
              ],
              [
                { en: "Trade confirmations", es: "Justificantes de compra" },
                { en: "10 in 10 minutes", es: "10 en 10 minutos" },
              ],
            ]}
          />
          <Files paths={["src/lib/llm/gateway.ts", "src/lib/llm/provider.ts", "biome.json"]} />
        </>
      ),
    },
    {
      id: "context",
      title: { en: "What the coach is told", es: "Qué se le cuenta al coach" },
      lead: {
        en: "A page of totals. No payments, no account numbers, no cents.",
        es: "Una página de totales. Sin pagos, sin números de cuenta, sin céntimos.",
      },
      body: () => (
        <>
          <SnapshotFunnel />
          <Snapshot />
          <Bullets
            items={[
              {
                en: "**Whole euros,** because an exact balance could identify you.",
                es: "**Euros enteros,** porque un saldo exacto podría identificarte.",
              },
              {
                en: "**Anchored to your latest month with data.** If your last import was in June, it talks about June instead of saying it knows nothing.",
                es: "**Anclado a tu último mes con datos.** Si tu última importación fue en junio, habla de junio en vez de decir que no sabe nada.",
              },
              {
                en: "**Your own words aren't masked.** Chat messages and the names of your goals are sent as you wrote them, so don't type an account number there.",
                es: "**Tus propias palabras no se ocultan.** Los mensajes del chat y los nombres de tus metas se envían tal cual, así que no escribas ahí un número de cuenta.",
              },
              {
                en: "**It says what's missing.** Amounts without an exchange rate are listed as left out, and the coach is told to mention it.",
                es: "**Dice lo que falta.** Los importes sin tipo de cambio aparecen como excluidos, y el coach tiene orden de mencionarlo.",
              },
            ]}
          />
          <Files paths={["src/lib/advisor/context.ts"]} />
        </>
      ),
    },
    {
      id: "rules",
      title: { en: "The coach's rules", es: "Las reglas del coach" },
      lead: {
        en: "Written once and sent with every question, before your summary.",
        es: "Se escribieron una vez y van con cada pregunta, antes de tu resumen.",
      },
      body: () => (
        <>
          <Cards
            items={[
              {
                title: { en: "Only your real figures", es: "Solo tus cifras reales" },
                body: {
                  en: "If the summary doesn't have the answer, it must say what's missing instead of inventing it.",
                  es: "Si el resumen no tiene la respuesta, debe decir qué falta en vez de inventarla.",
                },
              },
              {
                title: { en: "Never a product to buy", es: "Nunca un producto que comprar" },
                body: {
                  en: "No funds, shares, coins or brokers by name. The one exception is what you already hold or already have in your plan.",
                  es: "Ni fondos, ni acciones, ni criptomonedas, ni brókeres por su nombre. La única excepción es lo que ya tienes o ya está en tu plan.",
                },
              },
              {
                title: { en: "Expensive debt first", es: "Primero, la deuda cara" },
                body: {
                  en: "With a debt at 6% a year or more, it points to paying it before investing anything new.",
                  es: "Con una deuda al 6 % anual o más, recomienda pagarla antes de invertir dinero nuevo.",
                },
              },
              {
                title: { en: "Your language, briefly", es: "Tu idioma, y breve" },
                body: {
                  en: "It answers in the language of your last message, in two to six sentences unless you ask for more.",
                  es: "Responde en el idioma de tu último mensaje, en dos a seis frases salvo que pidas más.",
                },
              },
            ]}
          />
          <P
            en="Rules in a prompt are requests, not locks. A model can still break one. That's why the things that must never happen, such as changing your data or moving money, are prevented by code instead."
            es="Las reglas de una instrucción son peticiones, no cerrojos. Un modelo puede saltárselas. Por eso, lo que no debe pasar nunca, como cambiar tus datos o mover dinero, lo impide el código."
          />
          <Files paths={["src/lib/advisor/prompt.ts"]} />
        </>
      ),
    },
    {
      id: "categories",
      title: {
        en: "Sorting payments: AI as a last resort",
        es: "Clasificar pagos: la IA como último recurso",
      },
      lead: {
        en: "Asking a model what “MERCADONA” is would be slow, cost money and be less reliable than a list. So the list goes first.",
        es: "Preguntar a un modelo qué es «MERCADONA» sería lento, costaría dinero y fallaría más que una lista. Así que la lista va primero.",
      },
      body: () => (
        <>
          <CategoryLadder />
          <Bullets
            items={[
              {
                en: "**It asks about shops, not payments.** Forty coffees at the same place are one question.",
                es: "**Pregunta por comercios, no por pagos.** Cuarenta cafés en el mismo sitio son una sola pregunta.",
              },
              {
                en: "**What it sends.** The shop, the cleaned description and the amount of one payment per shop. The only other place where a model sees descriptions is an unfamiliar bank file: its first 25 lines, cleaned.",
                es: "**Qué envía.** El comercio, la descripción limpia y el importe de un pago por comercio. El otro único sitio donde un modelo ve descripciones es un archivo de banco desconocido: sus 25 primeras líneas, limpias.",
              },
              {
                en: "**Your choice is final.** Nothing automatic ever changes a category you picked.",
                es: "**Tu elección es definitiva.** Nada automático cambia una categoría que elegiste tú.",
              },
              {
                en: "**If the model is down, nothing breaks.** The first failed call ends that step; those payments simply wait.",
                es: "**Si el modelo no responde, no se rompe nada.** El primer fallo termina ese paso; esos pagos solo esperan.",
              },
            ]}
          />
          <Files
            paths={[
              "src/lib/categorize/index.ts",
              "src/lib/categorize/llm.ts",
              "src/lib/categorize/rules.ts",
            ]}
          />
        </>
      ),
    },
  ],
};
