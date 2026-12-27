import { Cable } from "lucide-react";
import { BankLink, EgressMap } from "../diagrams/egress";
import { Bullets, DataTable, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";

export const services: Chapter = {
  slug: "services",
  part: "works",
  icon: Cable,
  hub: "money",
  title: { en: "The services it talks to", es: "Los servicios con los que habla" },
  short: { en: "Outside services", es: "Servicios externos" },
  summary: {
    en: "Every outside company the app can contact, why it would, exactly what that company receives, and how to do without it.",
    es: "Todas las empresas externas con las que la app puede hablar, para qué, qué recibe exactamente cada una y cómo prescindir de ella.",
  },
  sections: [
    {
      id: "map",
      title: { en: "The whole map", es: "El mapa completo" },
      lead: {
        en: "Everything here is optional except one: the app asks the European Central Bank for its public exchange rates. If it can't reach it, it uses the last ones it saved.",
        es: "Todo esto es opcional salvo una cosa: la app pide al Banco Central Europeo sus tipos de cambio públicos. Si no puede, usa los últimos que guardó.",
      },
      body: () => (
        <>
          <EgressMap />
          <Note kind="tip">
            {{
              en: "Imagine asking a pharmacist about a medicine without giving your name. That's the idea: each service gets the question it needs to answer and nothing about who is asking.",
              es: "Imagina preguntar a un farmacéutico por un medicamento sin dar tu nombre. Esa es la idea: cada servicio recibe la pregunta que necesita y nada sobre quién la hace.",
            }}
          </Note>
        </>
      ),
    },
    {
      id: "banks",
      title: { en: "Banks", es: "Bancos" },
      lead: {
        en: "The app doesn't connect to banks itself. Two licensed companies do, under European rules that let you share read access to your accounts.",
        es: "La app no se conecta a los bancos por sí misma. Lo hacen dos empresas con licencia, bajo normas europeas que te permiten compartir la lectura de tus cuentas.",
      },
      body: () => (
        <>
          <BankLink />
          <Bullets
            items={[
              {
                en: "**GoCardless Bank Account Data** is the main one, with wide European coverage. **TrueLayer** is the alternative when it covers your bank better.",
                es: "**GoCardless Bank Account Data** es el principal, con amplia cobertura europea. **TrueLayer** es la alternativa cuando cubre mejor tu banco.",
              },
              {
                en: "**Only settled payments are fetched.** Pending ones can still change or vanish.",
                es: "**Solo se traen pagos asentados.** Los pendientes aún pueden cambiar o desaparecer.",
              },
              {
                en: "**The first sync goes back 90 days.** Later ones overlap the last by 10 days, so a failed run leaves no gap.",
                es: "**La primera sincronización trae 90 días.** Las siguientes se solapan 10 días con la anterior, así un fallo no deja huecos.",
              },
              {
                en: "**When permission expires,** you connect again and the app recognises the same account, keeping its history. If it isn't sure, it asks you.",
                es: "**Cuando caduca el permiso,** conectas otra vez y la app reconoce la misma cuenta y conserva su historial. Si no está segura, te pregunta.",
              },
            ]}
          />
          <Files
            paths={[
              "src/lib/gocardless/",
              "src/lib/truelayer/",
              "src/lib/accounts/link.ts",
              "docs/bank-setup.md",
            ]}
          />
        </>
      ),
    },
    {
      id: "each",
      title: { en: "Each service, in detail", es: "Cada servicio, en detalle" },
      lead: {
        en: "“Switch” is the setting that turns it on. Without it, the app never contacts that service.",
        es: "«Interruptor» es el ajuste que lo activa. Sin él, la app nunca contacta con ese servicio.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "Outside services in detail", es: "Servicios externos en detalle" }}
            head={[
              { en: "Service", es: "Servicio" },
              { en: "What for", es: "Para qué" },
              { en: "What it receives", es: "Qué recibe" },
              { en: "Switch", es: "Interruptor" },
            ]}
            rows={[
              [
                "GoCardless",
                { en: "Bank balances and payments", es: "Saldos y pagos bancarios" },
                { en: "Your permission to read them", es: "Tu permiso para leerlos" },
                "`GOCARDLESS_SECRET_ID` + `_KEY`",
              ],
              [
                "TrueLayer",
                { en: "The same, for other banks", es: "Lo mismo, para otros bancos" },
                { en: "Your permission to read them", es: "Tu permiso para leerlos" },
                {
                  en: "Keys typed in the app (stored encrypted) or in the environment",
                  es: "Claves escritas en la app (se guardan cifradas) o en el entorno",
                },
              ],
              [
                "Ollama",
                { en: "AI on your own computer", es: "IA en tu propio ordenador" },
                {
                  en: "The same as a cloud model, but it stays home",
                  es: "Lo mismo que uno en la nube, pero no sale de casa",
                },
                { en: "The default in local mode", es: "Lo normal en modo local" },
              ],
              [
                "Anthropic, OpenAI, Google",
                { en: "AI in the cloud", es: "IA en la nube" },
                {
                  en: "Your chat messages, and rounded totals for the coach. Cleaned descriptions and amounts of payments it has to sort, and the first 25 lines of an unfamiliar bank file. A trade confirmation, only if you upload one: masked if it's text, as it is if it's a photo or scan",
                  es: "Tus mensajes del chat y totales redondeados para el coach. Descripciones limpias e importes de los pagos que debe clasificar, y las 25 primeras líneas de un archivo de banco desconocido. Un justificante de compra, solo si lo subes: con datos ocultos si es texto, tal cual si es una foto o un escaneo",
                },
                { en: "An API key **and** your consent", es: "Una clave de API **y** tu permiso" },
              ],
              [
                "EODHD",
                { en: "Prices, splits and dividends", es: "Precios, splits y dividendos" },
                {
                  en: "Ticker symbols you hold or search for. Never amounts, but it does learn what you hold",
                  es: "Símbolos que tienes o buscas. Nunca importes, pero sí sabe qué tienes",
                },
                "`EODHD_API_KEY`",
              ],
              [
                { en: "European Central Bank", es: "Banco Central Europeo" },
                {
                  en: "Exchange rates, euro interest rates, press releases",
                  es: "Tipos de cambio, tipos del euro, notas de prensa",
                },
                {
                  en: "Currency codes and fixed series names",
                  es: "Códigos de moneda y series fijas",
                },
                { en: "Always on; it's public", es: "Siempre activo; es público" },
              ],
              [
                "FRED",
                {
                  en: "US rates, inflation, credit spreads",
                  es: "Tipos, inflación y crédito de EE. UU.",
                },
                { en: "Fixed series names", es: "Series fijas" },
                "`FRED_API_KEY`",
              ],
              [
                "SEC EDGAR",
                { en: "US companies' accounts", es: "Cuentas de empresas de EE. UU." },
                {
                  en: "The same list of companies for everyone, and the contact name you chose to give",
                  es: "La misma lista de empresas para todos, y el nombre de contacto que tú decidas dar",
                },
                "`SEC_USER_AGENT`",
              ],
              [
                "Google News",
                { en: "Headlines", es: "Titulares" },
                {
                  en: "Fixed searches, never what you hold",
                  es: "Búsquedas fijas, nunca lo que tienes",
                },
                { en: "Investments in use", es: "Usar Inversiones" },
              ],
              [
                "Resend",
                { en: "The email digest", es: "El resumen por correo" },
                {
                  en: "Your name, address and insights, never holdings",
                  es: "Tu nombre, dirección y avisos, nunca posiciones",
                },
                {
                  en: "`RESEND_API_KEY` **and** your opt-in",
                  es: "`RESEND_API_KEY` **y** tu permiso",
                },
              ],
              [
                { en: "Google, Microsoft, GitHub", es: "Google, Microsoft, GitHub" },
                { en: "Signing in, in hosted mode", es: "Entrar, en modo alojado" },
                { en: "That you signed in", es: "Que has entrado" },
                "`AUTH_MODE=oauth`",
              ],
              [
                "Turso, Vercel",
                {
                  en: "The database and the server, in hosted mode",
                  es: "La base de datos y el servidor, en modo alojado",
                },
                {
                  en: "They hold the hosted copy. Its secrets are encrypted; amounts and descriptions aren't",
                  es: "Guardan la copia alojada. Sus secretos van cifrados; importes y descripciones, no",
                },
                { en: "Choosing hosted mode", es: "Elegir el modo alojado" },
              ],
            ]}
          />
          <P
            en="The full list of settings, with a comment on each, is in [[src/lib/env.ts]]. The app checks them when it starts and refuses to run with a broken set, instead of failing later in the middle of something."
            es="La lista completa de ajustes, con un comentario en cada uno, está en [[src/lib/env.ts]]. La app los comprueba al arrancar y se niega a funcionar si están mal, en lugar de fallar más tarde a mitad de algo."
          />
        </>
      ),
    },
    {
      id: "fence",
      title: { en: "The fence around market data", es: "La valla de los datos de mercado" },
      lead: {
        en: "Investments makes the most outside calls, so all of them go through one guarded function.",
        es: "Inversiones es quien más llama fuera, así que todo pasa por una única función vigilada.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**A short guest list.** Seven addresses, over HTTPS only. A redirect is checked against the list again, three times at most.",
                es: "**Una lista de invitados corta.** Siete direcciones, solo por HTTPS. Una redirección se comprueba otra vez con la lista, tres veces como mucho.",
              },
              {
                en: "**No endless answers.** Replies over 5 MB or slower than the time limit are cut off.",
                es: "**Sin respuestas infinitas.** Se cortan las respuestas de más de 5 MB o más lentas que el límite.",
              },
              {
                en: "**No names.** It introduces itself with a generic name, and keys are scrubbed from every error message.",
                es: "**Sin nombres.** Se presenta con un nombre genérico, y las claves se borran de cualquier mensaje de error.",
              },
              {
                en: "**A daily budget** of calls, so background work can't use up a free plan.",
                es: "**Un presupuesto diario** de llamadas, para que el trabajo de fondo no agote un plan gratuito.",
              },
            ]}
          />
          <Files
            paths={[
              "src/lib/investments/providers/http.ts",
              "src/lib/investments/providers/budget.ts",
            ]}
          />
        </>
      ),
    },
  ],
};
