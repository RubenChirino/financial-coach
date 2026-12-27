import { Code2, Compass, Palette, ShieldCheck, Sprout } from "lucide-react";
import { Story, ToneLegend } from "../diagrams/story";
import { Bullets, Cards, DataTable, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";

export const start: Chapter = {
  slug: "index",
  part: "meet",
  icon: Compass,
  hub: "home",
  title: {
    en: "Understand your money, and the app that reads it",
    es: "Entiende tu dinero, y la app que lo lee",
  },
  short: { en: "Start here", es: "Empieza aquí" },
  summary: {
    en: "Financial Coach gathers your bank accounts in one place, explains where the money goes, and keeps the answers at home with you. This atlas shows how, from the first idea to the last line of code.",
    es: "Financial Coach reúne tus cuentas en un solo sitio, explica adónde va el dinero y guarda las respuestas en casa, contigo. Este atlas enseña cómo, desde la primera idea hasta la última línea de código.",
  },
  sections: [
    {
      id: "minute",
      title: { en: "The app in one minute", es: "La app en un minuto" },
      lead: {
        en: "It's a personal finance app that runs on your own computer. It reads, it explains, it suggests. It can't spend.",
        es: "Es una app de finanzas personales que funciona en tu propio ordenador. Lee, explica y sugiere. No puede gastar.",
      },
      body: () => (
        <>
          <Story />
          <P
            en="Most people's money is spread over two or three banks, a card, some cash and maybe a loan or a few funds. Each app shows its own piece. Financial Coach puts the pieces together, sorts every payment, notices what repeats, warns you when something is off, and lets you ask questions about it in normal language."
            es="El dinero de casi todos está repartido entre dos o tres bancos, una tarjeta, algo de efectivo y quizá un préstamo o unos fondos. Cada app enseña su trozo. Financial Coach junta los trozos, clasifica cada pago, detecta lo que se repite, te avisa cuando algo no cuadra y te deja preguntar en lenguaje normal."
          />
          <P
            en="It speaks Spanish and English, was designed for Spanish banks first, and installs on a phone like any other app. The code is open under the AGPL licence: you can read it, change it and run your own copy."
            es="Habla español e inglés, se pensó primero para bancos españoles y se instala en el móvil como cualquier otra app. El código es abierto, con licencia AGPL: puedes leerlo, cambiarlo y usar tu propia copia."
          />
        </>
      ),
    },
    {
      id: "not",
      title: { en: "What it isn't", es: "Lo que no es" },
      lead: {
        en: "Knowing the limits explains a good part of the design.",
        es: "Conocer los límites explica buena parte del diseño.",
      },
      body: () => (
        <Bullets
          items={[
            {
              en: "**It isn't a bank.** It asks banks for permission to read and never for permission to pay.",
              es: "**No es un banco.** Pide a los bancos permiso para leer y nunca para pagar.",
            },
            {
              en: "**It isn't a financial adviser.** The coach never tells you which product to buy. The Investments tool gives automated information, with a notice you must accept first.",
              es: "**No es un asesor financiero.** El coach nunca te dice qué producto comprar. La herramienta de Inversiones da información automática, con un aviso que debes aceptar antes.",
            },
            {
              en: "**It isn't watching you.** No analytics, no advertising, no tracking of any kind.",
              es: "**No te vigila.** Sin analíticas, sin publicidad, sin seguimiento de ningún tipo.",
            },
          ]}
        />
      ),
    },
    {
      id: "paths",
      title: { en: "Pick your path", es: "Elige tu camino" },
      lead: {
        en: "Sixteen chapters is a lot. Start with the ones that answer your question.",
        es: "Dieciséis capítulos son muchos. Empieza por los que responden a tu pregunta.",
      },
      body: () => (
        <Cards
          items={[
            {
              Icon: Sprout,
              title: { en: "I'm just curious", es: "Solo tengo curiosidad" },
              body: {
                en: "[What it does](features.html), then [From bank row to insight](insight.html). No programming needed.",
                es: "[Qué hace](features.html) y después [Del banco al aviso](insight.html). No hace falta saber programar.",
              },
            },
            {
              Icon: Palette,
              title: { en: "I design things", es: "Diseño cosas" },
              body: {
                en: "[Design system](design.html), [Components](components.html), [Charts](charts.html) and [UX patterns](ux.html).",
                es: "[Sistema de diseño](design.html), [Componentes](components.html), [Gráficos](charts.html) y [Patrones de UX](ux.html).",
              },
            },
            {
              Icon: Code2,
              title: { en: "I want to work on the code", es: "Quiero trabajar en el código" },
              body: {
                en: "[Architecture](architecture.html), [Life of a request](requests.html), [Data](data.html), then [How it's built](delivery.html).",
                es: "[Arquitectura](architecture.html), [La vida de una petición](requests.html), [Datos](data.html) y luego [Cómo se construye](delivery.html).",
              },
            },
            {
              Icon: ShieldCheck,
              title: { en: "I want to know if it's safe", es: "Quiero saber si es segura" },
              body: {
                en: "[Outside services](services.html) shows everything that can leave your computer. [Security](security.html) explains what protects the rest.",
                es: "[Servicios externos](services.html) enseña todo lo que puede salir de tu ordenador. [Seguridad](security.html) explica qué protege lo demás.",
              },
            },
          ]}
        />
      ),
    },
    {
      id: "reading",
      title: { en: "How to read the diagrams", es: "Cómo leer los diagramas" },
      lead: {
        en: "Colours mean the same thing in every diagram, and moving dots mark the path that matters most.",
        es: "Los colores significan lo mismo en todos los diagramas, y los puntos en movimiento marcan el camino más importante.",
      },
      body: () => (
        <>
          <ToneLegend />
          <DataTable
            caption={{ en: "Things to try in this atlas", es: "Cosas que probar en este atlas" }}
            head={[
              { en: "Try", es: "Prueba" },
              { en: "To", es: "Para" },
            ]}
            rows={[
              [
                { en: "`/` or ⌘K", es: "`/` o ⌘K" },
                { en: "Search every section", es: "Buscar en todas las secciones" },
              ],
              [
                { en: "The arrows on a diagram", es: "Las flechas de un diagrama" },
                { en: "See it at full size", es: "Verlo a tamaño completo" },
              ],
              [
                { en: "The moon or the sun", es: "La luna o el sol" },
                {
                  en: "Switch theme: everything here uses the app's real colours, so you see both designs",
                  es: "Cambiar de tema: todo usa los colores reales de la app, así que ves los dos diseños",
                },
              ],
              [
                { en: "A file name", es: "El nombre de un archivo" },
                {
                  en: "Open the code behind what you just read",
                  es: "Abrir el código de lo que acabas de leer",
                },
              ],
            ]}
          />
          <Note
            kind="tip"
            title={{ en: "This page is wearing the app", es: "Esta página lleva puesta la app" }}
          >
            {{
              en: "The background, type, cards and colours come from the project's own design system. Panels marked **Live** hold the app's real components, filled with invented figures.",
              es: "El fondo, la letra, las tarjetas y los colores son los del propio sistema de diseño. Los paneles marcados como **En vivo** contienen componentes reales de la app, con cifras inventadas.",
            }}
          </Note>
        </>
      ),
    },
  ],
};
