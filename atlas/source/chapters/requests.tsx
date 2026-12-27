import { Route } from "lucide-react";
import { Bullets, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { type Actor, Sequence } from "../lib/diagram";

const BROWSER: Actor = { id: "browser", name: { en: "Browser", es: "Navegador" }, tone: "you" };
const GATE: Actor = { id: "gate", name: "proxy.ts", tone: "server" };
const DB: Actor = { id: "db", name: { en: "Database", es: "Base de datos" }, tone: "data" };

export const requests: Chapter = {
  slug: "requests",
  part: "works",
  icon: Route,
  hub: "home",
  title: { en: "Life of a request", es: "La vida de una petición" },
  short: { en: "Life of a request", es: "La vida de una petición" },
  summary: {
    en: "Three journeys through the app: opening a page, changing something, and asking the coach. Almost everything it does is one of these.",
    es: "Tres viajes por la app: abrir una página, cambiar algo y preguntar al coach. Casi todo lo que hace es uno de estos.",
  },
  sections: [
    {
      id: "read",
      title: { en: "Opening a page", es: "Abrir una página" },
      lead: {
        en: "The page you receive is already finished. The browser never asks for the data separately.",
        es: "La página que recibes ya está terminada. El navegador nunca pide los datos aparte.",
      },
      body: () => (
        <>
          <Sequence
            id="read-flow"
            title={{ en: "Opening Home", es: "Abrir Inicio" }}
            desc={{
              en: "The gate checks for a session cookie, the page finds out who you are and runs its queries at the same time, and the browser gets HTML with the answers already in it.",
              es: "La puerta comprueba que haya cookie de sesión, la página averigua quién eres y lanza sus consultas a la vez, y el navegador recibe HTML con las respuestas ya dentro.",
            }}
            actors={[
              BROWSER,
              GATE,
              { id: "page", name: { en: "The page", es: "La página" }, tone: "server" },
              DB,
            ]}
            messages={[
              {
                from: "browser",
                to: "gate",
                text: { en: "I'd like to see /", es: "Quiero ver /" },
              },
              {
                on: "gate",
                text: {
                  en: "Session cookie? If not, off to /lock",
                  es: "¿Cookie de sesión? Si no, a /lock",
                },
              },
              {
                from: "gate",
                to: "page",
                text: {
                  en: "Go on, with a fresh script code",
                  es: "Adelante, con un código nuevo",
                },
              },
              {
                from: "page",
                to: "db",
                text: { en: "Who does this session belong to?", es: "¿De quién es esta sesión?" },
              },
              {
                from: "db",
                to: "page",
                back: true,
                text: { en: "User 1, and their key", es: "Usuario 1, y su clave" },
              },
              {
                from: "page",
                to: "db",
                text: {
                  en: "Balances, months, insights: all at once",
                  es: "Saldos, meses, avisos: todo a la vez",
                },
              },
              {
                from: "db",
                to: "page",
                back: true,
                text: { en: "Only user 1's rows", es: "Solo las filas del usuario 1" },
              },
              {
                from: "page",
                to: "browser",
                back: true,
                text: {
                  en: "Finished HTML, sent as it's ready",
                  es: "HTML terminado, según está listo",
                },
              },
            ]}
          />
          <Bullets
            items={[
              {
                en: "**Asked once.** Several parts of a page need to know who you are. The first one asks and React's `cache()` shares the answer.",
                es: "**Se pregunta una vez.** Varias partes de la página necesitan saber quién eres. La primera pregunta y `cache()` de React comparte la respuesta.",
              },
              {
                en: "**Shaped for one trip.** Six months of income and spending come from one query grouped by month, not from six.",
                es: "**Pensadas para un solo viaje.** Seis meses de ingresos y gastos salen de una consulta agrupada por mes, no de seis.",
              },
              {
                en: "**The frame stays.** Navigation and the top bar are drawn once and survive as you move between pages.",
                es: "**El marco se queda.** La navegación y la barra superior se dibujan una vez y siguen ahí mientras cambias de página.",
              },
            ]}
          />
          <Files paths={["src/proxy.ts", "src/app/(app)/page.tsx", "src/lib/auth/session.ts"]} />
        </>
      ),
    },
    {
      id: "write",
      title: { en: "Changing something", es: "Cambiar algo" },
      lead: {
        en: "The server trusts nothing it's told. It works out who you are again, checks what you sent, and only then writes.",
        es: "El servidor no se fía de lo que le dicen. Vuelve a averiguar quién eres, comprueba lo que envías y solo entonces escribe.",
      },
      body: () => (
        <>
          <Sequence
            id="write-flow"
            title={{
              en: "Moving a payment to another category",
              es: "Cambiar un pago de categoría",
            }}
            desc={{
              en: "A form calls a function on the server. The function repeats every check before it touches the database, then the page is drawn again with the new data.",
              es: "Un formulario llama a una función del servidor. La función repite todas las comprobaciones antes de tocar la base de datos, y la página se dibuja de nuevo con los datos nuevos.",
            }}
            actors={[
              BROWSER,
              GATE,
              { id: "action", name: { en: "Server Action", es: "Server Action" }, tone: "server" },
              DB,
            ]}
            messages={[
              {
                from: "browser",
                to: "gate",
                text: { en: "This payment is Groceries", es: "Este pago es Supermercado" },
              },
              {
                on: "gate",
                text: {
                  en: "Which person is this page for?",
                  es: "¿Para qué persona es esta página?",
                },
              },
              { from: "gate", to: "action", text: { en: "Pass it on", es: "Pasa" } },
              {
                on: "action",
                text: {
                  en: "Signed in? A guest? Is the input valid?",
                  es: "¿Hay sesión? ¿Es invitado? ¿Es válido?",
                },
              },
              {
                from: "action",
                to: "db",
                text: {
                  en: "Update it, if it belongs to user 1",
                  es: "Cámbialo, si es del usuario 1",
                },
              },
              { from: "db", to: "action", back: true, text: { en: "Done", es: "Hecho" } },
              {
                from: "action",
                to: "browser",
                back: true,
                text: { en: "The page again, up to date", es: "La página otra vez, al día" },
              },
            ]}
          />
          <Note
            kind="why"
            title={{
              en: "Why the gate asks which person",
              es: "Por qué la puerta pregunta qué persona",
            }}
          >
            {{
              en: "At home, several people can share a browser, and all its tabs share one cookie. If Ana's tab is still open when Luis signs in, her page must not write into his account. So every page names the person it was drawn for, and the server refuses a mismatch.",
              es: "En casa, varias personas pueden compartir navegador, y todas las pestañas comparten una cookie. Si la pestaña de Ana sigue abierta cuando entra Luis, su página no debe escribir en la cuenta de él. Por eso cada página dice para quién se dibujó, y el servidor rechaza lo que no coincide.",
            }}
          </Note>
          <P
            en="Writes that need several steps, such as undoing an import, go to the database as one batch: either all of it happens or none of it. And no network call is ever made in the middle of one, so a slow bank or model can't hold the database up."
            es="Las escrituras con varios pasos, como deshacer una importación, van a la base de datos en un solo lote: o pasa todo o no pasa nada. Y nunca se hace una llamada de red en medio, así que un banco o un modelo lentos no pueden bloquear la base de datos."
          />
          <Files paths={["src/lib/transactions/actions.ts", "src/lib/auth/person-guard.ts"]} />
        </>
      ),
    },
    {
      id: "ask",
      title: { en: "Asking the coach", es: "Preguntar al coach" },
      lead: {
        en: "Five checks come before the model hears a word, and what it hears is a summary, never your transactions.",
        es: "Hay cinco controles antes de que el modelo oiga una palabra, y lo que oye es un resumen, nunca tus movimientos.",
      },
      body: () => (
        <>
          <Sequence
            id="ask-flow"
            title={{
              en: "“Can I afford a week in Lisbon?”",
              es: "«¿Puedo permitirme una semana en Lisboa?»",
            }}
            desc={{
              en: "The route checks where the request came from, who you are, whether you agreed to this model and whether you're within the limit. It saves your question, builds a clean summary, and streams the answer back word by word.",
              es: "La ruta comprueba de dónde viene la petición, quién eres, si aceptaste este modelo y si estás dentro del límite. Guarda tu pregunta, prepara un resumen limpio y transmite la respuesta palabra a palabra.",
            }}
            actors={[
              BROWSER,
              { id: "route", name: { en: "Chat route", es: "Ruta del chat" }, tone: "server" },
              { id: "gateway", name: { en: "AI gateway", es: "Pasarela de IA" }, tone: "safe" },
              DB,
              { id: "model", name: { en: "The model", es: "El modelo" }, tone: "ai" },
            ]}
            messages={[
              { from: "browser", to: "route", text: { en: "The question", es: "La pregunta" } },
              {
                on: "route",
                text: {
                  en: "From our own page? Signed in? Not a guest?",
                  es: "¿Desde nuestra página? ¿Con sesión? ¿No invitado?",
                },
              },
              {
                from: "route",
                to: "gateway",
                text: { en: "May they chat?", es: "¿Puede chatear?" },
              },
              {
                on: "gateway",
                text: { en: "Consent, then 20 a minute", es: "Permiso, y 20 por minuto" },
              },
              {
                from: "gateway",
                to: "route",
                back: true,
                text: { en: "Yes, with this model", es: "Sí, con este modelo" },
              },
              {
                from: "route",
                to: "db",
                text: {
                  en: "Save the question, build the summary",
                  es: "Guarda la pregunta, haz el resumen",
                },
              },
              {
                from: "route",
                to: "model",
                text: {
                  en: "Rules + clean summary + last 20 messages",
                  es: "Reglas + resumen limpio + últimos 20 mensajes",
                },
              },
              {
                from: "model",
                to: "browser",
                back: true,
                text: { en: "The answer, word by word", es: "La respuesta, palabra a palabra" },
              },
              {
                from: "route",
                to: "db",
                text: { en: "Save the answer", es: "Guarda la respuesta" },
              },
            ]}
          />
          <Bullets
            items={[
              {
                en: "**Your question is saved first,** so nothing is lost if the connection drops halfway.",
                es: "**Primero se guarda tu pregunta,** así no se pierde nada si se corta la conexión a mitad.",
              },
              {
                en: "**Close the page and it stops.** The app cancels the model's work, and its cost.",
                es: "**Si cierras la página, para.** La app cancela el trabajo del modelo, y su coste.",
              },
              {
                en: "**Charts are drawn by the app.** The model may ask for one, up to two per answer. It learns only that it was shown, not what the figures were.",
                es: "**Los gráficos los dibuja la app.** El modelo puede pedir uno, hasta dos por respuesta. Solo sabe que se ha mostrado, no qué cifras tenía.",
              },
            ]}
          />
          <Files
            paths={[
              "src/app/api/advisor/chat/route.ts",
              "src/lib/advisor/context.ts",
              "src/lib/advisor/chart-tool.ts",
            ]}
          />
        </>
      ),
    },
  ],
};
